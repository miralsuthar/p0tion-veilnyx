"use client"

import { useEffect, useRef, useState } from "react"
import type { User } from "firebase/auth"
import { signInWithGitHub, logout, onAuthChange } from "../lib/auth"
import { startContribution, type ContributionStateUpdate } from "../lib/contribute"

// Turn a Firebase auth error into a friendly, actionable message.
const friendlyAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code ?? ""
    if (code === "auth/popup-closed-by-user") return "Sign-in was cancelled (popup closed). Please try again."
    if (code === "auth/cancelled-popup-request") return "" // harmless: another popup superseded this one
    if (code === "auth/popup-blocked") return "Your browser blocked the sign-in popup. Allow popups for this site and try again."
    if (code === "auth/network-request-failed") return "Network error during sign-in. Check your connection and try again."
    if (code === "auth/account-exists-with-different-credential")
        return "This GitHub account is linked to a different sign-in method."
    return err instanceof Error ? err.message : String(err)
}

// In-browser contribution UI. No terminal, no install: sign in with GitHub, join the queue, and the
// browser runs the download -> compute -> upload -> attestation cycle. The entropy and the
// zKey.contribute computation run entirely inside a Web Worker (see lib/contribute.ts + the worker).

type Props = { ceremonyId: string; ceremonyPrefix: string }

export default function ContributeFlow({ ceremonyId, ceremonyPrefix }: Props) {
    const [user, setUser] = useState<User | null>(null)
    const [state, setState] = useState<ContributionStateUpdate>({})
    const [running, setRunning] = useState(false)
    const [signingIn, setSigningIn] = useState(false)
    const unsubRef = useRef<(() => void) | null>(null)

    // Drive the UI from Firebase's real auth state so it can never get out of sync with the session.
    useEffect(() => {
        const unsubAuth = onAuthChange((u) => {
            setUser(u)
            if (!u) {
                // Signed out (locally or by session loss): stop any running contribution and reset.
                unsubRef.current?.()
                unsubRef.current = null
                setRunning(false)
            }
        })
        return () => {
            unsubAuth()
            unsubRef.current?.()
        }
    }, [])

    const onSignIn = async () => {
        setState({})
        setSigningIn(true)
        try {
            await signInWithGitHub() // identity only; no gist scope; inMemoryPersistence. onAuthChange sets user.
        } catch (err) {
            const msg = friendlyAuthError(err)
            if (msg) setState({ error: msg })
        } finally {
            setSigningIn(false)
        }
    }

    const onStart = async () => {
        if (!user || running) return // don't start a second concurrent runner
        // Tear down any previous runner first (defends against duplicate subscriptions after a hot-reload).
        unsubRef.current?.()
        unsubRef.current = null
        setRunning(true)
        setState({})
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
        setRunning(false)
        setState({})
        await logout() // onAuthChange will set user -> null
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
                    disabled={signingIn}
                    className="mt-4 rounded bg-white px-4 py-2 font-medium text-black hover:bg-gray-200 disabled:opacity-60"
                >
                    {signingIn ? "Signing in…" : "Sign in with GitHub"}
                </button>
            ) : (
                <div className="mt-4 space-y-3">
                    <div className="text-sm text-dark-text-secondary">
                        Signed in as <span className="text-white">{user.displayName ?? user.uid}</span>
                        <button
                            onClick={onSignOut}
                            className="ml-3 rounded border border-dark-border px-2 py-0.5 text-white hover:bg-dark-border"
                        >
                            Sign out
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
