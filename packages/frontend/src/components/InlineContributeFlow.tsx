"use client"

import { useEffect, useRef, useState } from "react"
import type { User } from "firebase/auth"
import { signInWithGitHub, logout, onAuthChange } from "../lib/auth"
import { startContribution, retryContributionAfterTimeout, retryStaleChainContribution, type ContributionStateUpdate } from "../lib/contribute"
import { openAttestationTweet } from "../lib/share"

type StepStatus = "pending" | "active" | "completed" | "error"

interface Step {
    id: string
    label: string
    status: StepStatus
    detail?: string
}

const INITIAL_STEPS: Step[] = [
    { id: "queue", label: "Joining the queue", status: "pending" },
    { id: "downloading", label: "Downloading latest contribution", status: "pending" },
    { id: "computing", label: "Computing your contribution", status: "pending" },
    { id: "uploading", label: "Uploading contribution", status: "pending" },
    { id: "verifying", label: "Verifying on server", status: "pending" },
    { id: "done", label: "Publishing attestation", status: "pending" },
]

const friendlyAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code ?? ""
    if (code === "auth/popup-closed-by-user") return "Sign-in was cancelled. Please try again."
    if (code === "auth/cancelled-popup-request") return ""
    if (code === "auth/popup-blocked") return "Popup blocked. Allow popups and try again."
    if (code === "auth/network-request-failed") return "Network error. Check your connection."
    if (code === "auth/account-exists-with-different-credential")
        return "This GitHub account is linked to a different sign-in method."
    return err instanceof Error ? err.message : String(err)
}

const CONTRIBUTION_STEPS = ["DOWNLOADING", "COMPUTING", "UPLOADING", "VERIFYING"] as const

function deriveSteps(state: ContributionStateUpdate): Step[] {
    const base: Step[] = INITIAL_STEPS.map((s) => ({ ...s, status: "pending" as StepStatus }))

    const isComplete =
        !!state.gistUrl ||
        state.status === "DONE" ||
        (!!state.message && state.message.includes("Contribution complete"))

    if (isComplete) {
        return base.map((s) => ({
            ...s,
            status: "completed" as StepStatus,
            detail:
                s.id === "done"
                    ? state.gistUrl
                        ? "Attestation published!"
                        : state.message
                    : undefined,
        }))
    }

    if (state.message?.includes("Publishing your attestation")) {
        return base.map((s, i) => ({
            ...s,
            status: (i < 5 ? "completed" : "active") as StepStatus,
            detail: i === 5 ? state.message : undefined,
        }))
    }

    // Pre-ceremony setup (account / participant check)
    if (!state.status && !state.step && state.message) {
        base[0] = { ...base[0], status: "active", detail: state.message }
        return base
    }

    if (state.status === "WAITING") {
        base[0] = {
            ...base[0],
            status: "active",
            detail: state.queueMessage ?? state.message ?? "Waiting in queue…",
        }
        return base
    }

    base[0] = { ...base[0], status: "completed" }

    if (state.status === "TIMEDOUT") {
        if (state.step && CONTRIBUTION_STEPS.includes(state.step as (typeof CONTRIBUTION_STEPS)[number])) {
            const activeIdx = CONTRIBUTION_STEPS.indexOf(state.step as (typeof CONTRIBUTION_STEPS)[number]) + 1
            for (let i = 1; i < base.length; i++) {
                if (i < activeIdx) {
                    base[i] = { ...base[i], status: "completed" }
                } else if (i === activeIdx) {
                    base[i] = { ...base[i], status: "error", detail: "Timed out during this step" }
                } else {
                    base[i] = { ...base[i], status: "pending" }
                }
            }
        }
        return base
    }

    if (state.status === "CONTRIBUTED") {
        for (let i = 1; i <= 4; i++) base[i] = { ...base[i], status: "completed" }
        return base
    }

    if (state.step && CONTRIBUTION_STEPS.includes(state.step as (typeof CONTRIBUTION_STEPS)[number])) {
        const activeIdx = CONTRIBUTION_STEPS.indexOf(state.step as (typeof CONTRIBUTION_STEPS)[number]) + 1
        for (let i = 1; i < base.length; i++) {
            if (i < activeIdx) {
                base[i] = { ...base[i], status: "completed" }
            } else if (i === activeIdx) {
                let detail = state.message
                if (state.step === "UPLOADING" && typeof state.uploadPercent === "number") {
                    detail = `Uploading… ${state.uploadPercent}%`
                }
                base[i] = { ...base[i], status: "active", detail }
            } else {
                base[i] = { ...base[i], status: "pending" }
            }
        }
        return base
    }

    return base
}

type Props = { ceremonyId: string; ceremonyPrefix: string }

export default function InlineContributeFlow({ ceremonyId, ceremonyPrefix }: Props) {
    const [user, setUser] = useState<User | null>(null)
    const [steps, setSteps] = useState<Step[]>(INITIAL_STEPS)
    const [running, setRunning] = useState(false)
    const [signingIn, setSigningIn] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [gistUrl, setGistUrl] = useState<string | null>(null)
    const [circuitInfo, setCircuitInfo] = useState<{ index: number; total: number; name: string } | null>(null)
    const [queueInfo, setQueueInfo] = useState<{
        size: number
        position: number | null
        peopleAhead: number
        message: string
    } | null>(null)
    const [timeoutInfo, setTimeoutInfo] = useState<{
        endsAt: number | null
        expired: boolean
        message: string
    } | null>(null)
    const [countdown, setCountdown] = useState<string | null>(null)
    const [retryingTimeout, setRetryingTimeout] = useState(false)
    const [retryingStaleChain, setRetryingStaleChain] = useState(false)
    const unsubRef = useRef<(() => void) | null>(null)
    const tweetOpenedRef = useRef(false)

    useEffect(() => {
        if (!gistUrl || tweetOpenedRef.current) return
        tweetOpenedRef.current = true
        openAttestationTweet(ceremonyId, gistUrl)
    }, [gistUrl, ceremonyId])

    useEffect(() => {
        if (!timeoutInfo?.endsAt || timeoutInfo.expired) {
            setCountdown(null)
            return
        }
        const tick = () => {
            const remaining = timeoutInfo.endsAt! - Date.now()
            if (remaining <= 0) {
                setCountdown(null)
                setTimeoutInfo((prev) => (prev ? { ...prev, expired: true } : null))
                return
            }
            const totalSec = Math.floor(remaining / 1000)
            const h = Math.floor(totalSec / 3600)
            const m = Math.floor((totalSec % 3600) / 60)
            const s = totalSec % 60
            setCountdown(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`)
        }
        tick()
        const id = setInterval(tick, 1000)
        return () => clearInterval(id)
    }, [timeoutInfo])

    useEffect(() => {
        const unsubAuth = onAuthChange((u) => {
            setUser(u)
            if (!u) {
                unsubRef.current?.()
                unsubRef.current = null
                setRunning(false)
                setSteps(INITIAL_STEPS)
                setError(null)
                setGistUrl(null)
                setCircuitInfo(null)
                setQueueInfo(null)
                setTimeoutInfo(null)
                tweetOpenedRef.current = false
            }
        })
        return () => {
            unsubAuth()
            unsubRef.current?.()
        }
    }, [])

    const onSignIn = async () => {
        setError(null)
        setSigningIn(true)
        try {
            await signInWithGitHub()
        } catch (err) {
            const msg = friendlyAuthError(err)
            if (msg) setError(msg)
        } finally {
            setSigningIn(false)
        }
    }

    const onStart = async () => {
        if (!user) return
        setRunning(true)
        setError(null)
        setSteps(INITIAL_STEPS)
        setGistUrl(null)
        setCircuitInfo(null)
        setQueueInfo(null)
        setTimeoutInfo(null)
        tweetOpenedRef.current = false
        try {
            const contributorId = `${user.displayName ?? "anonymous"}-${user.providerData[0]?.uid ?? user.uid}`
            unsubRef.current = await startContribution(
                ceremonyId,
                ceremonyPrefix,
                contributorId,
                user.uid,
                (u) => {
                    if (u.gistUrl) setGistUrl(u.gistUrl)

                    if (u.timedOut || u.status === "TIMEDOUT") {
                        setTimeoutInfo({
                            endsAt: u.timeoutEndsAt ?? null,
                            expired: u.timeoutExpired ?? !u.timeoutEndsAt,
                            message: u.message ?? "You were timed out while contributing.",
                        })
                        setRunning(true)
                    } else if (u.status && u.status !== "TIMEDOUT") {
                        setTimeoutInfo(null)
                    }

                    if (u.error) {
                        setError(u.error)
                    } else if (u.step || u.status || u.gistUrl || u.uploadPercent !== undefined) {
                        setError(null)
                    }

                    if (u.totalCircuits && u.circuitName !== undefined && u.circuitDisplayIndex !== undefined) {
                        setCircuitInfo({
                            index: u.circuitDisplayIndex,
                            total: u.totalCircuits,
                            name: u.circuitName,
                        })
                    }

                    if (u.status === "WAITING" && (u.queueMessage !== undefined || u.queueSize !== undefined)) {
                        setQueueInfo({
                            size: u.queueSize ?? 0,
                            position: u.queuePosition ?? null,
                            peopleAhead: u.peopleAhead ?? 0,
                            message: u.queueMessage ?? "",
                        })
                    } else if (u.status && u.status !== "WAITING") {
                        setQueueInfo(null)
                    }

                    setSteps(deriveSteps(u))

                    if (u.gistUrl || u.status === "DONE") {
                        setRunning(false)
                    }
                }
            )
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
            setRunning(false)
        }
    }

    const onSignOut = async () => {
        unsubRef.current?.()
        unsubRef.current = null
        setRunning(false)
        setSteps(INITIAL_STEPS)
        setError(null)
        setGistUrl(null)
        setCircuitInfo(null)
        setQueueInfo(null)
        setTimeoutInfo(null)
        await logout()
    }

    const onRetryAfterTimeout = async () => {
        setRetryingTimeout(true)
        setError(null)
        try {
            const result = await retryContributionAfterTimeout(ceremonyId)
            if (!result.ok) {
                setError(result.message)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setRetryingTimeout(false)
        }
    }

    const onRetryStaleChain = async () => {
        setRetryingStaleChain(true)
        setError(null)
        try {
            const result = await retryStaleChainContribution(ceremonyId)
            if (!result.ok) {
                setError(result.message)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err))
        } finally {
            setRetryingStaleChain(false)
        }
    }

    const showStaleChainRetry =
        !!error &&
        (error.includes("latest ceremony chain") ||
            error.includes("latest zkey") ||
            error.includes("Retry from latest zkey"))

    const allDone = steps.every((s) => s.status === "completed")

    return (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-6">
            {/* <h3 className="mb-1 text-[14.5px] font-bold text-white">Contribute in your browser</h3> */}
            {/* <p className="mb-5 text-[12px] text-white/65"> */}
            {/*     No CLI needed. Sign in with GitHub and your browser handles the rest. */}
            {/* </p> */}

            {!user ? (
                <button
                    onClick={onSignIn}
                    disabled={signingIn}
                    className="inline-flex items-center gap-2.5 rounded-xl bg-white px-5 py-3 text-[13px] font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
                    </svg>
                    {signingIn ? "Signing in…" : "Sign in with GitHub"}
                </button>
            ) : (
                <div>
                    <div className="mb-4 flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2563EB]/20 text-[11px] font-bold text-[#5B9BFF]">
                            {(user.displayName ?? user.uid).slice(0, 2).toUpperCase()}
                        </div>
                        <div className="flex-1">
                            <p className="text-[13px] font-semibold text-white">{user.displayName ?? user.uid}</p>
                            <p className="text-[11px] text-white/60">Authenticated via GitHub</p>
                        </div>
                        <button
                            onClick={onSignOut}
                            className="rounded-lg border border-white/[0.08] px-3 py-1.5 text-[11px] font-medium text-white/70 transition-colors hover:border-white/20 hover:text-white/70"
                        >
                            Sign out
                        </button>
                    </div>

                    {!running && !allDone && (
                        <button
                            onClick={onStart}
                            className="mb-5 inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-5 py-3 text-[13px] font-bold text-white shadow-[0_8px_24px_rgba(37,99,235,0.3)] transition-opacity hover:opacity-90"
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                <path d="M12 2 L20 6 V12 C20 17 16.5 20 12 21 C7.5 20 4 17 4 12 V6 Z" />
                            </svg>
                            Start contribution
                        </button>
                    )}

                    {running && !allDone && (
                        <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-2.5">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" strokeWidth="2">
                                <path d="M12 9v4M12 17h.01M4.93 4.93l14.14 14.14M12 2a10 10 0 100 20 10 10 0 000-20z" />
                            </svg>
                            <p className="text-[11.5px] font-medium text-amber-200/90">
                                Keep this tab open — closing it will interrupt your contribution.
                            </p>
                        </div>
                    )}

                    {running && queueInfo && (
                        <div className="mb-4 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
                            <div className="flex items-center justify-between gap-3">
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-400/90">
                                    Circuit queue
                                </p>
                                <p className="text-[13px] font-bold text-white">
                                    {queueInfo.size} {queueInfo.size === 1 ? "person" : "people"} waiting
                                </p>
                            </div>
                            {queueInfo.position !== null && (
                                <p className="mt-1 text-[12px] text-white/75">
                                    {queueInfo.peopleAhead > 0
                                        ? `${queueInfo.peopleAhead} ${queueInfo.peopleAhead === 1 ? "person" : "people"} ahead of you · #${queueInfo.position} in line`
                                        : "You're next in line"}
                                </p>
                            )}
                        </div>
                    )}

                    {running && circuitInfo && (
                        <div className="mb-4 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/10 px-4 py-3">
                            {circuitInfo.total > 1 && (
                                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B9BFF]">
                                    Circuit {circuitInfo.index} of {circuitInfo.total}
                                </p>
                            )}
                            <p className={`text-[13px] font-medium text-white ${circuitInfo.total > 1 ? "mt-0.5" : ""}`}>
                                {circuitInfo.name.toLocaleUpperCase()}
                            </p>
                        </div>
                    )}

                    {/* Steps */}
                    <div className="space-y-0">
                        {steps.map((step, i) => (
                            <div key={step.id} className="flex items-start gap-3">
                                {/* Vertical connector line + status icon */}
                                <div className="flex flex-col items-center">
                                    <StepIcon status={step.status} />
                                    {i < steps.length - 1 && (
                                        <div
                                            className={`w-px flex-1 min-h-[24px] ${step.status === "completed" ? "bg-[#4ADE80]/30" : "bg-white/[0.08]"
                                                }`}
                                        />
                                    )}
                                </div>
                                {/* Step content */}
                                <div className="pb-4 pt-0.5 text-left">
                                    <p
                                        className={`text-[13px] font-medium ${step.status === "completed"
                                            ? "text-[#4ADE80]"
                                            : step.status === "active"
                                                ? "text-white"
                                                : step.status === "error"
                                                    ? "text-red-400"
                                                    : "text-white/55"
                                            }`}
                                    >
                                        {step.label}
                                    </p>
                                    {step.detail && (step.status === "active" || step.status === "completed" || step.status === "error") && (
                                        <p className="mt-0.5 text-[11px] text-white/65">{step.detail}</p>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>

                    {(allDone || gistUrl) && gistUrl && (
                        <div className="mt-4 rounded-2xl border border-[#4ADE80]/30 bg-gradient-to-b from-[#4ADE80]/10 to-[#4ADE80]/[0.03] px-5 py-5 text-center">
                            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#4ADE80]/20">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M20 6L9 17l-5-5" />
                                </svg>
                            </div>
                            <p className="text-[15px] font-bold text-[#4ADE80]">
                                Contribution complete!
                            </p>
                            <p className="mt-1 text-[12px] text-white/65">
                                Share your attestation and help spread the word.
                            </p>
                            <div className="mt-5 flex flex-col items-center justify-center gap-2.5 sm:flex-row sm:gap-3">
                                <button
                                    type="button"
                                    onClick={() => openAttestationTweet(ceremonyId, gistUrl)}
                                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[13px] font-bold text-black shadow-[0_4px_20px_rgba(255,255,255,0.12)] transition-all hover:bg-white/90 hover:shadow-[0_6px_24px_rgba(255,255,255,0.18)] sm:w-auto"
                                >
                                    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                                        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
                                    </svg>
                                    Share on X
                                </button>
                                <a
                                    href={gistUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#2563EB]/40 bg-[#2563EB]/15 px-5 py-2.5 text-[13px] font-bold text-[#5B9BFF] transition-all hover:border-[#2563EB]/60 hover:bg-[#2563EB]/25 sm:w-auto"
                                >
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6" />
                                        <polyline points="15 3 21 3 21 9" />
                                        <line x1="10" y1="14" x2="21" y2="3" />
                                    </svg>
                                    View attestation
                                </a>
                            </div>
                        </div>
                    )}

                    {(allDone || gistUrl) && !gistUrl && (
                        <div className="mt-4 rounded-2xl border border-[#4ADE80]/30 bg-gradient-to-b from-[#4ADE80]/10 to-[#4ADE80]/[0.03] px-5 py-5 text-center">
                            <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#4ADE80]/20">
                                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M20 6L9 17l-5-5" />
                                </svg>
                            </div>
                            <p className="text-[15px] font-bold text-[#4ADE80]">
                                Contribution complete!
                            </p>
                            <p className="mt-1 text-[12px] text-white/65">
                                Thank you for contributing.
                            </p>
                        </div>
                    )}

                    {timeoutInfo && (
                        <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
                            <p className="text-[12px] text-amber-200">{timeoutInfo.message}</p>
                            {countdown && (
                                <p className="mt-1 font-mono text-[11px] text-amber-400/90">
                                    Penalty ends in {countdown}
                                </p>
                            )}
                            <button
                                type="button"
                                onClick={onRetryAfterTimeout}
                                disabled={retryingTimeout}
                                className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-[12px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                                {retryingTimeout ? "Checking…" : "Check & resume"}
                            </button>
                        </div>
                    )}

                    {error && !timeoutInfo && (
                        <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-3">
                            <p className="text-[12px] text-red-400">{error}</p>
                            {showStaleChainRetry && (
                                <button
                                    type="button"
                                    onClick={onRetryStaleChain}
                                    disabled={retryingStaleChain}
                                    className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-[12px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                                >
                                    {retryingStaleChain ? "Restarting…" : "Retry from latest zkey"}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}

            {error && !user && (
                <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-3">
                    <p className="text-[12px] text-red-400">{error}</p>
                </div>
            )}
        </div>
    )
}

function StepIcon({ status }: { status: StepStatus }) {
    if (status === "completed") {
        return (
            <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[#4ADE80]">
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                    <path d="M2 6.5L4.5 9L10 3" stroke="black" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </div>
        )
    }
    if (status === "active") {
        return (
            <div className="relative flex h-5 w-5 items-center justify-center">
                <div className="absolute h-5 w-5 animate-spin rounded-full border-2 border-[#2563EB] border-t-transparent" />
                <div className="h-2 w-2 rounded-full bg-[#2563EB]" />
            </div>
        )
    }
    if (status === "error") {
        return (
            <div className="flex h-5 w-5 items-center justify-center rounded-full bg-red-500">
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                    <path d="M3 3L9 9M9 3L3 9" stroke="white" strokeWidth="2" strokeLinecap="round" />
                </svg>
            </div>
        )
    }
    return (
        <div className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-white/[0.12] bg-transparent">
            <div className="h-1.5 w-1.5 rounded-full bg-white/[0.12]" />
        </div>
    )
}
