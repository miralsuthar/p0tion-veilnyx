"use client"

import { useEffect, useRef, useState } from "react"
import type { User } from "firebase/auth"
import { signInWithGitHub, logout } from "../lib/auth"
import { startContribution, type ContributionStateUpdate } from "../lib/contribute"

// In-browser contribution UI. No terminal, no install: sign in with GitHub, join the queue, and the
// browser runs the download -> compute -> upload -> attestation cycle. The entropy and the
// zKey.contribute computation run entirely inside a Web Worker (see lib/contribute.ts + the worker).

type Props = { ceremonyId: string; ceremonyPrefix: string }

export default function ContributeFlow({ ceremonyId, ceremonyPrefix }: Props) {
    const [user, setUser] = useState<User | null>(null)
    const [state, setState] = useState<ContributionStateUpdate>({})
    const [running, setRunning] = useState(false)
    const unsubRef = useRef<(() => void) | null>(null)

    useEffect(() => () => unsubRef.current?.(), [])

    const onSignIn = async () => {
        try {
            const u = await signInWithGitHub() // identity only; no gist scope; inMemoryPersistence
            setUser(u)
        } catch (err) {
            setState({ error: err instanceof Error ? err.message : String(err) })
        }
    }

    const onStart = async () => {
        if (!user) return
        setRunning(true)
        try {
            const contributorId = `${user.displayName ?? "anonymous"}-${user.providerData[0]?.uid ?? user.uid}`
            unsubRef.current = await startContribution(
                ceremonyId,
                ceremonyPrefix,
                contributorId,
                user.uid,
                (u) => setState((prev) => ({ ...prev, ...u }))
            )
        } catch (err) {
            setState({ error: err instanceof Error ? err.message : String(err) })
            setRunning(false)
        }
    }

    const onSignOut = async () => {
        unsubRef.current?.()
        unsubRef.current = null
        await logout()
        setUser(null)
        setRunning(false)
        setState({})
    }

    return (
        <div className="rounded-lg border border-dark-border p-6">
            <h2 className="text-xl font-bold text-white">Contribute in your browser</h2>
            <p className="mt-1 text-sm text-dark-text-secondary">
                No CLI, no install. Sign in with GitHub and your browser does the rest.
            </p>

            {!user ? (
                <button
                    onClick={onSignIn}
                    className="mt-4 rounded bg-white px-4 py-2 font-medium text-black hover:bg-gray-200"
                >
                    Sign in with GitHub
                </button>
            ) : (
                <div className="mt-4 space-y-3">
                    <div className="text-sm text-dark-text-secondary">
                        Signed in as <span className="text-white">{user.displayName ?? user.uid}</span>
                        <button onClick={onSignOut} className="ml-3 underline hover:text-white">
                            sign out
                        </button>
                    </div>

                    {!running ? (
                        <button
                            onClick={onStart}
                            className="rounded bg-green-500 px-4 py-2 font-medium text-black hover:bg-green-400"
                        >
                            Join the queue and contribute
                        </button>
                    ) : (
                        <div className="space-y-2 text-sm">
                            <div className="text-white">
                                Status: {state.status ?? "…"} {state.step ? `· ${state.step}` : ""}
                                {typeof state.circuitProgress === "number" ? ` · circuit #${state.circuitProgress}` : ""}
                            </div>
                            {typeof state.uploadPercent === "number" && (
                                <div className="text-dark-text-secondary">Upload: {state.uploadPercent}%</div>
                            )}
                            {state.message && <div className="text-dark-text-secondary">{state.message}</div>}
                            {state.gistUrl && (
                                <div className="text-green-400">
                                    Attestation published:{" "}
                                    <a className="underline" href={state.gistUrl} target="_blank" rel="noreferrer">
                                        {state.gistUrl}
                                    </a>
                                </div>
                            )}
                        </div>
                    )}

                    {state.error && <div className="text-sm text-red-400">Error: {state.error}</div>}
                </div>
            )}
        </div>
    )
}
