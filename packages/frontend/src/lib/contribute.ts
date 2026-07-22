import { getAuth } from "firebase/auth"
import { doc, onSnapshot, getDoc, getDocFromServer, collection, getDocs, query, where } from "firebase/firestore"
import type { Functions } from "firebase/functions"
import {
    checkParticipantForCeremony,
    progressToNextContributionStep,
    progressToNextCircuitForContribution,
    resumeContributionAfterTimeoutExpiration,
    restartCurrentCircuitContribution,
    heartbeatCurrentContributor,
    permanentlyStoreCurrentContributionTimeAndHash,
    verifyContribution,
    downloadCeremonyArtifactToBytes,
    multiPartUploadFromData,
    getBucketName,
    getZkeyStorageFilePath
} from "@p0tion/actions/browser"
import { app, db, functions } from "./firebase"
import { prepareUserForContribution } from "./auth"
import { publishAttestation } from "./attestation"

// Browser orchestrator for the contribution cycle. Mirrors the CLI handleStartOrResumeContribution
// state machine, but built from the browser-safe primitives:
//   download (Phase 2) -> Web Worker compute (Phase 1 in-memory seam, entropy isolated) -> upload (Phase 2)
//   -> server verification (unchanged) -> server-side attestation (Phase 3).
//
// SECURITY: entropy never touches this module. The worker generates it, uses it, and drops it; this
// module only ever sees the PUBLIC zKey bytes (download input, compute output). No contribution state
// is persisted to any browser storage — resume relies solely on server-side tempContributionData, and
// under inMemoryPersistence a reload restarts the turn (accepted trade).

// @p0tion/actions typings reference firebase v9's Functions; the frontend runs firebase v12. The shapes
// are compatible at runtime (httpsCallable wrappers); this cast bridges the version-skew in the types.
const cf = functions as unknown as Functions

// Ceremony deploy config that the CLI reads from process.env — surfaced to the browser via NEXT_PUBLIC.
const BUCKET_POSTFIX = process.env.NEXT_PUBLIC_CEREMONY_BUCKET_POSTFIX ?? ""
// Multipart upload chunk size (MB). 20MB splits a ~44MB zkey into 3 parts (last = remainder) so the
// upload pool actually parallelises; at 50MB such a file is a single PUT. NB: the deployed env var
// NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB overrides this default — set it to 20 too, or unset it to inherit.
const CHUNK_SIZE_MB = Number(process.env.NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB ?? "20")
// Liveness heartbeat interval. Must stay well below the backend LIVENESS_THRESHOLD_MS (90s) so a couple of
// missed pings don't trip the liveness timeout. Fired from the main thread, so it keeps beating during the
// long in-worker COMPUTING step.
const HEARTBEAT_INTERVAL_MS = 15000
// Contribution step ordering, for the no-going-backward guard (a stale/reordered snapshot reporting an
// earlier step must not re-run it and over-advance the machine).
const STEP_ORDER: Record<string, number> = {
    DOWNLOADING: 1,
    COMPUTING: 2,
    UPLOADING: 3,
    VERIFYING: 4,
    COMPLETED: 5
}
// Direct URL of the verifycontribution V2 Cloud Function (the CLI reads FIREBASE_CF_URL_VERIFY_CONTRIBUTION).
const VERIFY_CF_URL = process.env.NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION ?? ""
// Direct URL of the releaseContributorOnLeave HTTP function — target of the tab-close leave beacon.
// Optional: if unset, graceful release is disabled and the liveness heartbeat window is the only backstop.
const RELEASE_URL = process.env.NEXT_PUBLIC_FIREBASE_CF_URL_RELEASE_CONTRIBUTOR ?? ""

// Verbose diagnostics — logs only NON-SECRET facts (steps, sizes, timings, URLs, errors). No entropy
// ever reaches this module, so nothing here can leak it.
const clog = (stage: string, detail?: unknown) => {
    // eslint-disable-next-line no-console
    if (detail === undefined) console.log(`[contribute] ${stage}`)
    // eslint-disable-next-line no-console
    else console.log(`[contribute] ${stage}:`, detail)
}

// Canonical contribution-hash regex (source of truth: @p0tion/actions contribHashRegex). Held here and
// passed to the worker by source so the worker stays a self-contained classic worker.
const CONTRIB_HASH_REGEX = /Contribution.+Hash.+\s+.+\s+.+\s+.+\s+.+\s*/

// formatZkeyIndex inlined from @p0tion/actions (pads to the genesis zkey index width, "00000").
const ZKEY_INDEX_WIDTH = 5
const formatZkeyIndex = (progress: number): string => String(progress).padStart(ZKEY_INDEX_WIDTH, "0")

export type ContributionStateUpdate = {
    status?: string
    step?: string
    circuitProgress?: number
    circuitDisplayIndex?: number
    circuitName?: string
    totalCircuits?: number
    queueSize?: number
    queuePosition?: number | null
    peopleAhead?: number
    isCurrentContributor?: boolean
    queueMessage?: string
    timedOut?: boolean
    timeoutEndsAt?: number | null
    timeoutExpired?: boolean
    uploadPercent?: number
    message?: string
    gistUrl?: string
    error?: string
}

type Circuit = { id: string; prefix: string; sequencePosition: number; completedContributions: number }
type HandleData = { status?: string; contributionStep?: string; contributionProgress?: number; tempContributionData?: unknown }

// Run the entropy + compute step in the worker. Returns the PUBLIC output bytes + the contribution hash.
// Entropy is generated and destroyed inside the worker; it never crosses back here.
const computeInWorker = (lastZkeyBytes: ArrayBuffer, contributorId: string) =>
    new Promise<{ nextZkeyBytes: ArrayBuffer; contributionHash: string; computeTimeMs: number }>((resolve, reject) => {
        clog("worker: creating /workers/contribute.worker.js")
        const worker = new Worker("/workers/contribute.worker.js") // classic worker, self-hosted snarkjs
        worker.onmessage = (e) => {
            const d = e.data || {}
            // Diagnostic log line from the worker — forward to console and keep waiting.
            if (d.log !== undefined) {
                clog(`worker → ${d.log}`)
                return
            }
            worker.terminate()
            if (d.ok) resolve(d)
            else reject(new Error(d.error || "Contribution computation failed."))
        }
        worker.onerror = (err) => {
            worker.terminate()
            clog("worker onerror", err && err.message ? err.message : err)
            reject(new Error(err.message || "Worker error."))
        }
        clog("worker: posting input", `${lastZkeyBytes.byteLength} bytes`)
        // Transfer the input buffer (not copied). The page's reference is detached after this call.
        worker.postMessage(
            {
                lastZkeyBytes,
                contributorId,
                hashRegexSource: CONTRIB_HASH_REGEX.source,
                hashRegexFlags: CONTRIB_HASH_REGEX.flags
            },
            [lastZkeyBytes]
        )
    })

type CircuitWaitingQueue = {
    contributors?: string[]
    currentContributor?: string
    completedContributions?: number
}

const parseCircuitDoc = (id: string, data: Record<string, unknown>): Circuit => ({
    id,
    prefix: data.prefix as string,
    sequencePosition: data.sequencePosition as number,
    completedContributions: (data.waitingQueue as CircuitWaitingQueue | undefined)?.completedContributions ?? 0
})

const loadCircuits = async (ceremonyId: string): Promise<Circuit[]> => {
    const snap = await getDocs(collection(db, `ceremonies/${ceremonyId}/circuits`))
    return snap.docs
        .map((d) => parseCircuitDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sequencePosition - b.sequencePosition)
}

const computeQueueInfo = (
    waitingQueue: CircuitWaitingQueue | undefined,
    userId: string
): Pick<
    ContributionStateUpdate,
    "queueSize" | "queuePosition" | "peopleAhead" | "isCurrentContributor" | "queueMessage"
> => {
    const contributors = waitingQueue?.contributors ?? []
    const currentContributor = waitingQueue?.currentContributor ?? ""
    const queueSize = contributors.length
    const index = contributors.indexOf(userId)

    if (index === -1) {
        return {
            queueSize,
            queuePosition: null,
            peopleAhead: 0,
            isCurrentContributor: false,
            queueMessage:
                queueSize > 0
                    ? `${queueSize} ${queueSize === 1 ? "person" : "people"} in queue — joining…`
                    : "Joining the queue…"
        }
    }

    const queuePosition = index + 1
    const isCurrentContributor = currentContributor === userId
    const peopleAhead = isCurrentContributor ? 0 : index

    let queueMessage: string
    if (isCurrentContributor) {
        queueMessage = "You're up! Starting your contribution…"
    } else if (peopleAhead === 0) {
        queueMessage = `${queueSize} ${queueSize === 1 ? "person" : "people"} in queue — you're next`
    } else {
        const aheadLabel = `${peopleAhead} ${peopleAhead === 1 ? "person" : "people"} ahead`
        queueMessage = `${queueSize} in queue · ${aheadLabel} · you're #${queuePosition}`
    }

    return { queueSize, queuePosition, peopleAhead, isCurrentContributor, queueMessage }
}

const loadActiveTimeoutEnd = async (ceremonyId: string, userId: string): Promise<number | null> => {
    const timeoutsRef = collection(db, `ceremonies/${ceremonyId}/participants/${userId}/timeouts`)
    const snap = await getDocs(query(timeoutsRef, where("endDate", ">=", Date.now())))
    if (snap.empty) return null
    const endDate = snap.docs[0].data().endDate
    return typeof endDate === "number" ? endDate : null
}

/**
 * Re-run the participant check after a timeout. If the penalty period has ended, the backend
 * transitions TIMEDOUT → EXHUMED; the active contribution listener then resumes automatically.
 */
export const retryContributionAfterTimeout = async (
    ceremonyId: string
): Promise<{ ok: boolean; message: string }> => {
    try {
        const cloudFunctions = functions as unknown as Functions
        const canContribute = await checkParticipantForCeremony(cloudFunctions, ceremonyId)
        if (!canContribute) {
            return {
                ok: false,
                message: "The timeout penalty is still active. Please wait until it expires and try again."
            }
        }

        // checkParticipantForCeremony transitions TIMEDOUT -> EXHUMED (DOWNLOADING). The snapshot
        // listener normally calls resumeContributionAfterTimeoutExpiration next, but if that was missed
        // (reload, sign-out, race) we must drive EXHUMED -> READY here as well.
        try {
            await resumeContributionAfterTimeoutExpiration(cloudFunctions, ceremonyId)
        } catch (resumeErr) {
            const resumeMessage = resumeErr instanceof Error ? resumeErr.message : String(resumeErr)
            if (!resumeMessage.includes("Unable to progress to next circuit")) {
                throw resumeErr
            }
        }

        return { ok: true, message: "Timeout cleared — resuming from the latest contribution…" }
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
}

/**
 * Restart the current circuit from DOWNLOADING after the ceremony chain moved ahead (e.g. another
 * contributor finished while this user was timed out or verifying a stale upload).
 */
export const retryStaleChainContribution = async (
    ceremonyId: string
): Promise<{ ok: boolean; message: string }> => {
    try {
        const cloudFunctions = functions as unknown as Functions
        await restartCurrentCircuitContribution(cloudFunctions, ceremonyId)
        return {
            ok: true,
            message: "Restarting from the latest contribution — downloading the newest zkey…"
        }
    } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) }
    }
}

/**
 * Start the in-browser contribution. Subscribes to the participant document and drives the
 * DOWNLOADING -> COMPUTING -> UPLOADING -> VERIFYING state machine per circuit, then publishes the
 * attestation server-side. Returns an unsubscribe function.
 */
export const startContribution = async (
    ceremonyId: string,
    ceremonyPrefix: string,
    contributorId: string,
    userId: string,
    onState: (u: ContributionStateUpdate) => void
): Promise<() => void> => {
    clog("startContribution", { ceremonyId, ceremonyPrefix, userId, contributorId, bucketPostfix: BUCKET_POSTFIX, chunkMB: CHUNK_SIZE_MB })

    const authUser = getAuth(app).currentUser
    if (!authUser) throw new Error("Not signed in.")

    onState({ message: "Setting up your account…" })

    // First-time users: wait for registerAuthUser + custom claims before the participant check.
    clog("prepareUserForContribution: waiting for backend onboarding")
    await prepareUserForContribution(authUser)
    clog("prepareUserForContribution: ready")

    const circuits = await loadCircuits(ceremonyId)
    const totalCircuits = circuits.length
    const circuitFor = (progress?: number) => circuits.find((c) => c.sequencePosition === progress)
    const circuitDisplayIndex = (progress?: number): number | undefined => {
        const idx = circuits.findIndex((c) => c.sequencePosition === progress)
        return idx >= 0 ? idx + 1 : undefined
    }
    const enrich = (update: ContributionStateUpdate, progress?: number): ContributionStateUpdate => {
        const circuit = circuitFor(progress ?? update.circuitProgress)
        const displayIndex = circuitDisplayIndex(progress ?? update.circuitProgress)
        return {
            ...update,
            totalCircuits,
            circuitName: circuit?.prefix,
            circuitProgress: progress ?? update.circuitProgress,
            circuitDisplayIndex: displayIndex
        }
    }

    // Register / validate the participant (anti-sybil reputation check runs server-side on first sign-up).
    onState({ message: "Verifying your participant status…" })
    clog("checkParticipantForCeremony: calling")
    const maxAttempts = 4
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            await checkParticipantForCeremony(cf, ceremonyId)
            break
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            const authNotReady =
                msg.includes("Unable to retrieve the authenticated user") ||
                msg.includes("FAILED_PRECONDITION")
            if (!authNotReady || attempt === maxAttempts) throw err
            clog("checkParticipantForCeremony: retrying", { attempt })
            await authUser.getIdToken(true)
            await new Promise((r) => setTimeout(r, 2000))
        }
    }
    clog("checkParticipantForCeremony: returned")

    // In-memory only — never persisted. Holds the PUBLIC zKey bytes across the per-step snapshot events.
    let downloadedZkey: ArrayBuffer | null = null
    let contributedZkey: ArrayBuffer | null = null
    let inFlight = false // a step is currently being processed
    let pendingRecheck = false // a snapshot arrived while busy; re-read the LATEST state when the step finishes
    let resuming = false // guard against double-calling the timeout-resume CF on repeated EXHUMED snapshots
    let verifyRequested = false // guard against double-calling verifyContribution while VERIFYING
    let entering = false // guard against double-calling progressToNextCircuitForContribution
    let attested = false // guard so the attestation is published only once
    let circuitQueueUnsub: (() => void) | null = null
    let watchedCircuitId: string | null = null
    let timeoutRetryTimer: ReturnType<typeof setTimeout> | null = null
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null
    let recoveringTimeout = false
    let lastDrivenKey: string | null = null // (status, step, progress) last used to DRIVE the state machine
    let attemptStartedAt: number | undefined // contributionStartedAt of the attempt the backward-guard tracks
    let highestStepRank = 0 // highest step rank driven for the current attempt (no-going-backward guard)
    let lastCompletedContributions: number | null = null
    let lastCircuitProgress: number | undefined
    let latestParticipantState: {
        status?: string
        step?: string
        contributionProgress?: number
    } = {}

    const participantRef = doc(db, `ceremonies/${ceremonyId}/participants`, userId)

    const emitState = (update: ContributionStateUpdate, progress?: number) => {
        onState(enrich(update, progress ?? update.circuitProgress))
    }

    // Cached ID token for the leave beacon: sendBeacon can't send an auth header, and getIdToken() is async
    // while `pagehide` needs the token synchronously — so keep a fresh copy, refreshed on each heartbeat.
    let cachedIdToken: string | null = null
    const refreshIdToken = async () => {
        try {
            cachedIdToken = await authUser.getIdToken()
        } catch (err) {
            clog("token refresh failed (keeping previous)", err instanceof Error ? err.message : String(err))
        }
    }
    void refreshIdToken() // prime before the first CONTRIBUTING snapshot

    // On tab close, sendBeacon a leave signal so the backend reclaims the slot after a short grace window
    // instead of waiting the full liveness/contribution window. The (cached) ID token goes in the text/plain
    // body (a CORS "simple request" — no preflight). Fires on `pagehide` ONLY — not visibilitychange, which
    // also fires on a harmless tab switch. A refresh also fires pagehide, but re-opening heartbeats and the
    // heartbeat clears the leave signal, so the slot is kept.
    const sendLeaveBeacon = () => {
        if (!RELEASE_URL || !cachedIdToken || typeof navigator === "undefined" || !navigator.sendBeacon) return
        try {
            const body = new Blob([JSON.stringify({ ceremonyId, idToken: cachedIdToken })], { type: "text/plain" })
            navigator.sendBeacon(RELEASE_URL, body)
        } catch {
            // best-effort — the liveness heartbeat window is the backstop
        }
    }
    // bfcache restore: fire a heartbeat at once to cancel any leave beacon sent on the preceding hide.
    const onPageShow = () => {
        if (heartbeatTimer) void heartbeatCurrentContributor(cf, ceremonyId).catch(() => undefined)
    }
    let beaconRegistered = false
    const registerBeacon = () => {
        if (beaconRegistered || typeof window === "undefined") return
        beaconRegistered = true
        window.addEventListener("pagehide", sendLeaveBeacon)
        window.addEventListener("pageshow", onPageShow)
    }
    const unregisterBeacon = () => {
        if (!beaconRegistered || typeof window === "undefined") return
        beaconRegistered = false
        window.removeEventListener("pagehide", sendLeaveBeacon)
        window.removeEventListener("pageshow", onPageShow)
    }

    // Liveness heartbeat: while CONTRIBUTING, ping the backend every HEARTBEAT_INTERVAL_MS from the MAIN
    // thread (it keeps firing during the long COMPUTING step, which runs in a Web Worker). This lets the
    // backend reclaim the slot within ~1-2 min if the tab is closed/crashes, instead of holding it for the
    // full contribution-time window. Best-effort — a failed ping is ignored and retried on the next tick.
    const startHeartbeat = () => {
        if (heartbeatTimer) return
        registerBeacon()
        const beat = () => {
            void refreshIdToken() // keep the token fresh for the leave beacon
            void heartbeatCurrentContributor(cf, ceremonyId).catch((err) => {
                clog("heartbeat failed (will retry next tick)", err instanceof Error ? err.message : String(err))
            })
        }
        beat() // fire immediately so lastSeenAt is fresh from the start of the turn
        heartbeatTimer = setInterval(beat, HEARTBEAT_INTERVAL_MS)
    }
    const stopHeartbeat = () => {
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer)
            heartbeatTimer = null
        }
        unregisterBeacon()
    }

    /** Re-read circuit queue state from the server before each step (critical after timeout resume). */
    const refreshCircuit = async (
        progress?: number
    ): Promise<{ circuit: Circuit; chainAdvanced: boolean } | undefined> => {
        const stub = circuitFor(progress)
        if (!stub) return undefined
        const circuitRef = doc(db, `ceremonies/${ceremonyId}/circuits`, stub.id)
        const snap = await getDocFromServer(circuitRef)
        if (!snap.exists()) return undefined
        const fresh = parseCircuitDoc(stub.id, snap.data() as Record<string, unknown>)
        const idx = circuits.findIndex((c) => c.id === stub.id)
        if (idx >= 0) circuits[idx] = fresh

        let chainAdvanced = false
        if (progress !== lastCircuitProgress) {
            lastCircuitProgress = progress
            lastCompletedContributions = fresh.completedContributions
        } else if (
            lastCompletedContributions !== null &&
            fresh.completedContributions !== lastCompletedContributions
        ) {
            clog("completedContributions advanced — discarding stale in-memory zkeys", {
                from: lastCompletedContributions,
                to: fresh.completedContributions,
                circuitId: fresh.id
            })
            downloadedZkey = null
            contributedZkey = null
            chainAdvanced = true
            lastCompletedContributions = fresh.completedContributions
        }

        return { circuit: fresh, chainAdvanced }
    }

    const watchCircuitQueue = (progress?: number) => {
        if (!progress) {
            circuitQueueUnsub?.()
            circuitQueueUnsub = null
            watchedCircuitId = null
            return
        }

        const circuit = circuitFor(progress)
        if (!circuit || watchedCircuitId === circuit.id) return

        circuitQueueUnsub?.()
        watchedCircuitId = circuit.id
        const circuitRef = doc(db, `ceremonies/${ceremonyId}/circuits`, circuit.id)
        circuitQueueUnsub = onSnapshot(circuitRef, (snap) => {
            const waitingQueue = snap.data()?.waitingQueue as CircuitWaitingQueue | undefined
            if (waitingQueue?.completedContributions !== undefined) {
                const idx = circuits.findIndex((c) => c.id === circuit.id)
                if (idx >= 0) {
                    circuits[idx] = { ...circuits[idx], completedContributions: waitingQueue.completedContributions }
                }
            }
            const queueInfo = computeQueueInfo(waitingQueue, userId)
            clog("circuit queue update", { circuitId: circuit.id, ...queueInfo })
            emitState(
                {
                    ...latestParticipantState,
                    ...queueInfo
                },
                progress
            )
        })
    }

    const attemptTimeoutRecovery = async (progress?: number) => {
        if (recoveringTimeout) return
        recoveringTimeout = true
        clog("timeout recovery: calling checkParticipantForCeremony")
        try {
            const canContribute = await checkParticipantForCeremony(cf, ceremonyId)
            clog("timeout recovery: checkParticipantForCeremony returned", { canContribute })
            if (!canContribute) {
                const endsAt = await loadActiveTimeoutEnd(ceremonyId, userId)
                emitState(
                    {
                        status: "TIMEDOUT",
                        timedOut: true,
                        timeoutEndsAt: endsAt,
                        timeoutExpired: !endsAt,
                        message: endsAt
                            ? "The timeout penalty is still active. Please wait or click “Check & resume” when it ends."
                            : "Timeout still active. Please try again shortly."
                    },
                    progress
                )
                if (endsAt && endsAt > Date.now()) scheduleTimeoutRetry(endsAt, progress)
                return
            }

            try {
                await resumeContributionAfterTimeoutExpiration(cf, ceremonyId)
            } catch (resumeErr) {
                const resumeMessage = resumeErr instanceof Error ? resumeErr.message : String(resumeErr)
                if (!resumeMessage.includes("Unable to progress to next circuit")) {
                    throw resumeErr
                }
            }

            const fresh = await getDocFromServer(participantRef)
            const fp = (fresh.data() as HandleData) || {}
            emitState(
                {
                    status: fp.status,
                    step: fp.contributionStep ?? "DOWNLOADING",
                    message: "Timeout cleared — downloading the latest contribution…",
                    timedOut: false,
                    timeoutEndsAt: null,
                    timeoutExpired: false,
                    error: undefined
                },
                progress ?? fp.contributionProgress
            )
            if (fp.status === "CONTRIBUTING") {
                void handle(fp)
            }
        } catch (err) {
            emitState(
                {
                    status: "TIMEDOUT",
                    timedOut: true,
                    error: err instanceof Error ? err.message : String(err)
                },
                progress
            )
        } finally {
            recoveringTimeout = false
        }
    }

    const scheduleTimeoutRetry = (endsAt: number, progress?: number) => {
        if (timeoutRetryTimer) clearTimeout(timeoutRetryTimer)
        const delay = Math.max(1000, endsAt - Date.now() + 1500)
        timeoutRetryTimer = setTimeout(() => {
            void attemptTimeoutRecovery(progress)
        }, delay)
    }

    const restartAfterStaleChain = async (progress?: number) => {
        clog("stale chain: restarting current circuit contribution from DOWNLOADING")
        downloadedZkey = null
        contributedZkey = null
        verifyRequested = false
        lastCompletedContributions = null
        lastCircuitProgress = undefined
        await restartCurrentCircuitContribution(cf, ceremonyId)
        emitState(
            {
                step: "DOWNLOADING",
                status: "CONTRIBUTING",
                message: "The ceremony chain moved ahead — downloading the latest contribution…",
                error: undefined
            },
            progress
        )
        const fresh = await getDocFromServer(participantRef)
        const fp = (fresh.data() as HandleData) || {}
        if (fp.status === "CONTRIBUTING" && fp.contributionStep === "DOWNLOADING") {
            void handle(fp)
        }
    }

    const handleTimedOut = async (p: HandleData) => {
        inFlight = false
        downloadedZkey = null
        contributedZkey = null
        lastCompletedContributions = null
        lastCircuitProgress = undefined
        const endsAt = await loadActiveTimeoutEnd(ceremonyId, userId)
        const expired = endsAt === null || endsAt <= Date.now()
        clog("participant TIMEDOUT", { endsAt, expired, step: p.contributionStep })
        emitState(
            {
                status: "TIMEDOUT",
                step: p.contributionStep,
                timedOut: true,
                timeoutEndsAt: endsAt,
                timeoutExpired: expired,
                message: expired
                    ? "Your timeout penalty has ended. Click “Check & resume” to rejoin the contribution queue."
                    : "You were timed out while contributing. Wait for the penalty period to end, then click “Check & resume”."
            },
            p.contributionProgress
        )
        if (expired) {
            void attemptTimeoutRecovery(p.contributionProgress)
        } else if (endsAt) {
            scheduleTimeoutRetry(endsAt, p.contributionProgress)
        }
    }

    const handle = async (p: HandleData) => {
        // If a step is already running, note that we must re-check state afterwards. Critical:
        // progressToNextContributionStep is called INSIDE a step and advances the participant doc, which
        // fires the next snapshot while we are still inFlight. We DON'T replay that snapshot's data (it may
        // be stale — an intermediate same-step write can arrive before the real next-step write, causing a
        // double compute/upload). Instead, when the step finishes we re-read the LATEST state and act on it.
        if (inFlight) {
            pendingRecheck = true
            clog("handle: busy — will re-check latest state when the current step finishes", { step: p.contributionStep })
            return
        }
        if (p.status !== "CONTRIBUTING") return

        const refreshed = await refreshCircuit(p.contributionProgress)
        if (!refreshed) return
        const { circuit, chainAdvanced } = refreshed

        if (
            chainAdvanced &&
            (p.contributionStep === "COMPUTING" ||
                p.contributionStep === "UPLOADING" ||
                p.contributionStep === "VERIFYING")
        ) {
            await restartAfterStaleChain(p.contributionProgress)
            return
        }

        const lastIndex = formatZkeyIndex(circuit.completedContributions)
        const nextIndex = formatZkeyIndex(circuit.completedContributions + 1)
        const lastZkeyPath = getZkeyStorageFilePath(circuit.prefix, `${circuit.prefix}_${lastIndex}.zkey`)
        const nextZkeyPath = getZkeyStorageFilePath(circuit.prefix, `${circuit.prefix}_${nextIndex}.zkey`)
        const bucketName = getBucketName(ceremonyPrefix, BUCKET_POSTFIX)
        clog("handle step", { step: p.contributionStep, circuitId: circuit.id, prefix: circuit.prefix, completedContributions: circuit.completedContributions, bucketName, lastZkeyPath, nextZkeyPath })
        if (p.contributionStep !== "VERIFYING") verifyRequested = false // reset per-circuit verify guard

        inFlight = true
        try {
            switch (p.contributionStep) {
                case "DOWNLOADING": {
                    onState(enrich({ step: "DOWNLOADING", message: "Downloading the latest contribution…" }, p.contributionProgress))
                    clog("DOWNLOADING: fetching", lastZkeyPath)
                    const t = performance.now()
                    const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                    clog("DOWNLOADING: done", `${bytes.byteLength} bytes in ${((performance.now() - t) / 1000).toFixed(1)}s`)
                    downloadedZkey = (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
                    await progressToNextContributionStep(cf, ceremonyId)
                    clog("DOWNLOADING: progressed to next step")
                    break
                }
                case "COMPUTING": {
                    // Resumed mid-cycle without the in-memory bytes (e.g. reload) — re-download.
                    clog("COMPUTING: no in-memory zkey (resumed) — re-downloading", lastZkeyPath)
                    const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                    clog("COMPUTING: re-download done", `${bytes.byteLength} bytes`)
                    downloadedZkey = (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
                    onState(enrich({ step: "COMPUTING", message: "Computing your contribution (this can take a while)…" }, p.contributionProgress))
                    clog("COMPUTING: handing off to worker")
                    const result = await computeInWorker(downloadedZkey!, contributorId)
                    clog("COMPUTING: worker returned", `compute=${(result.computeTimeMs / 1000).toFixed(1)}s, out=${result.nextZkeyBytes.byteLength} bytes, hash=${result.contributionHash ? "present" : "MISSING"}`)
                    downloadedZkey = null // input consumed/transferred
                    contributedZkey = result.nextZkeyBytes
                    clog("COMPUTING: storing hash + time")
                    await permanentlyStoreCurrentContributionTimeAndHash(
                        cf,
                        ceremonyId,
                        result.computeTimeMs,
                        result.contributionHash
                    )
                    await progressToNextContributionStep(cf, ceremonyId)
                    clog("COMPUTING: progressed to next step")
                    break
                }
                case "UPLOADING": {
                    // Never resume a partial multipart upload if the chain advanced while we were timed out.
                    let resumeData = chainAdvanced ? undefined : p.tempContributionData
                    if (!contributedZkey) {
                        // Resumed at UPLOADING without the in-memory bytes (reload/timeout). The computed
                        // zKey and its entropy are gone and cannot be recovered, so regenerate a fresh
                        // contribution and upload that. The partial multipart can't be reused (different
                        // bytes), so start a fresh one. The server recomputes the authoritative hash during
                        // verification, so the earlier stored hash being stale is only cosmetic.
                        clog("UPLOADING: no in-memory contribution (resumed) — re-downloading + re-computing fresh")
                        const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                        const result = await computeInWorker(
                            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
                            contributorId
                        )
                        contributedZkey = result.nextZkeyBytes
                        resumeData = undefined // fresh bytes -> fresh multipart upload
                    }
                    onState(enrich({ step: "UPLOADING", message: "Uploading your contribution…", uploadPercent: 0 }, p.contributionProgress))
                    clog("UPLOADING: starting", `${contributedZkey.byteLength} bytes -> ${nextZkeyPath}`)
                    await multiPartUploadFromData(
                        cf,
                        bucketName,
                        nextZkeyPath,
                        new Uint8Array(contributedZkey),
                        CHUNK_SIZE_MB,
                        ceremonyId,
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        resumeData as any,
                        (completed, total) => {
                            clog("UPLOADING: chunk", `${completed}/${total}`)
                            onState(enrich({ step: "UPLOADING", uploadPercent: Math.round((completed / total) * 100) }, p.contributionProgress))
                        }
                    )
                    contributedZkey = null
                    await progressToNextContributionStep(cf, ceremonyId)
                    clog("UPLOADING: done, progressed to next step")
                    break
                }
                case "COMPLETED":
                    // Recovery: handle() only runs while status is CONTRIBUTING (guard above), so a COMPLETED
                    // step here means the step over-advanced past VERIFYING — a duplicated
                    // progressToNextContributionStep (e.g. a stale/reordered UPLOADING snapshot re-running the
                    // upload case) while verification never finalized. The zKey was already uploaded, so
                    // finalize by verifying it, identical to the VERIFYING path below.
                    clog("COMPLETED while CONTRIBUTING — recovering by triggering verification")
                    // falls through
                case "VERIFYING": {
                    // The client must INVOKE the verifycontribution V2 Cloud Function (as the CLI does);
                    // it does not run on its own. It downloads the uploaded zKey and verifies it server-side.
                    if (verifyRequested) {
                        clog("VERIFYING: verification already requested — awaiting result")
                        break
                    }
                    if (!VERIFY_CF_URL) {
                        throw new Error(
                            "Missing NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION (the verifycontribution function URL)."
                        )
                    }
                    verifyRequested = true
                    onState(enrich({ step: "VERIFYING", message: "Verifying your contribution on the server (this can take a while)…" }, p.contributionProgress))
                    const circuitRef = doc(db, `ceremonies/${ceremonyId}/circuits`, circuit.id)
                    const circuitSnap = await getDoc(circuitRef)
                    // verifyContribution needs a FirebaseDocumentInfo ({ id, ref, data }); build it from the circuit doc.
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const circuitDocInfo = { id: circuit.id, ref: circuitRef, data: circuitSnap.data() } as any
                    clog("VERIFYING: calling verifycontribution", VERIFY_CF_URL)
                    await verifyContribution(cf, ceremonyId, circuitDocInfo, bucketName, contributorId, VERIFY_CF_URL)
                    clog("VERIFYING: verifycontribution returned")
                    break
                }
                default:
                    break
            }
        } catch (err) {
            const raw = err instanceof Error ? err.message : String(err)
            const isStaleChainVerificationError =
                p.contributionStep === "VERIFYING" && raw.includes("Unable to download the AWS S3 object")

            if (isStaleChainVerificationError) {
                try {
                    await restartAfterStaleChain(p.contributionProgress)
                    return
                } catch (restartErr) {
                    const restartMessage =
                        restartErr instanceof Error ? restartErr.message : String(restartErr)
                    clog("STEP FAILED: stale chain restart failed", { error: restartMessage })
                    emitState(
                        {
                            step: p.contributionStep,
                            status: "CONTRIBUTING",
                            error:
                                "Your contribution no longer matches the latest ceremony chain. " +
                                "Click “Retry from latest zkey” to download the newest contribution and try again."
                        },
                        p.contributionProgress
                    )
                    if (p.contributionStep === "VERIFYING") verifyRequested = false
                    return
                }
            }

            clog("STEP FAILED", { step: p.contributionStep, error: raw, stack: err instanceof Error ? err.stack : undefined })
            emitState({
                step: p.contributionStep,
                status: "CONTRIBUTING",
                error: raw
            }, p.contributionProgress)
            if (p.contributionStep === "VERIFYING") verifyRequested = false
        } finally {
            inFlight = false
            // Re-read the LATEST participant state (from the server, not the local cache which may lag) and
            // act on it. This advances the machine (e.g. COMPUTING -> UPLOADING) without replaying a stale
            // snapshot, so each step runs exactly once.
            if (pendingRecheck) {
                pendingRecheck = false
                try {
                    const fresh = await getDocFromServer(participantRef)
                    const fp = (fresh.data() as HandleData) || {}
                    clog("handle: re-checking latest state", { status: fp.status, step: fp.contributionStep })
                    void handle(fp)
                } catch (err) {
                    clog("handle: recheck failed", err instanceof Error ? err.message : String(err))
                }
            }
        }
    }

    const unsub = onSnapshot(participantRef, async (snap) => {
        const p = (snap.data() as ContributionStateUpdate & { contributionStep?: string; contributionProgress?: number }) || {}
        clog("participant snapshot", { status: p.status, step: p.contributionStep, circuitProgress: p.contributionProgress })

        latestParticipantState = {
            status: p.status,
            step: p.contributionStep,
            contributionProgress: p.contributionProgress
        }
        watchCircuitQueue(p.contributionProgress)
        emitState({ status: p.status, step: p.contributionStep }, p.contributionProgress)

        // Heartbeat only while actively contributing; any other state (queued, timed out, done) stops it.
        if (p.status === "CONTRIBUTING") startHeartbeat()
        else stopHeartbeat()

        // Only DRIVE the state machine on a real (status, step, progress) transition. Any snapshot that
        // leaves that triple unchanged — a liveness/lastUpdated write, or any other non-transition edit —
        // must NOT re-enter the status branches or handle(); re-driving an unchanged step is what caused
        // double-compute and the verify-retry storm. Legitimate progress always changes the triple; the
        // in-step continuation (COMPUTING->UPLOADING etc.) is driven by pendingRecheck, not by this listener.
        const drivingKey = `${p.status ?? ""}|${p.contributionStep ?? ""}|${p.contributionProgress ?? ""}`
        if (drivingKey === lastDrivenKey) {
            clog("snapshot: no meaningful state change — not re-driving", { drivingKey })
            return
        }

        // No-going-backward guard: within one contribution attempt (same contributionStartedAt), never
        // re-drive an EARLIER step than the highest already driven. A stale/reordered snapshot reporting an
        // older step (e.g. UPLOADING arriving after VERIFYING) would otherwise re-run that step and call
        // progressToNextContributionStep again, over-advancing to COMPLETED (the stuck CONTRIBUTING|COMPLETED
        // state). A genuine restart / timeout-resume / next circuit changes contributionStartedAt (or
        // progress), which resets the tracker. Guarded to a numeric contributionStartedAt, so older
        // participant docs without it are unaffected. Runs BEFORE lastDrivenKey is committed, so a blocked
        // stale snapshot never poisons the dedupe key.
        const startedAt = (p as { contributionStartedAt?: number }).contributionStartedAt
        const stepRank = STEP_ORDER[p.contributionStep ?? ""] ?? 0
        if (p.status === "CONTRIBUTING" && stepRank > 0 && typeof startedAt === "number") {
            if (startedAt !== attemptStartedAt) {
                attemptStartedAt = startedAt
                highestStepRank = stepRank
            } else if (stepRank < highestStepRank) {
                clog("snapshot: ignoring stale backward step (same attempt)", {
                    step: p.contributionStep,
                    highestStepRank
                })
                return
            } else {
                highestStepRank = stepRank
            }
        }

        lastDrivenKey = drivingKey

        const publishOnce = async () => {
            if (attested) return
            attested = true
            onState(enrich({ status: "DONE", step: p.contributionStep, message: "Contribution verified! Publishing your attestation…", uploadPercent: undefined }, p.contributionProgress))
            try {
                const gistUrl = await publishAttestation(ceremonyId)
                onState(enrich({ status: "DONE", message: "Contribution complete — thank you for contributing! 🎉", gistUrl }, p.contributionProgress))
            } catch (err) {
                // Contribution is verified; attestation publishing is optional — surface as info, not an error.
                clog("attestation publish failed", err instanceof Error ? err.message : String(err))
                onState(enrich({
                    status: "DONE",
                    message: "Contribution complete and verified. (Attestation publishing is unavailable.)"
                }, p.contributionProgress))
            }
        }

        // All circuits done -> publish the attestation server-side.
        if (p.status === "DONE") {
            await publishOnce()
            return
        }

        // Finished a circuit (CONTRIBUTED). If more circuits remain, advance to the next one; if it was
        // the last, publish the attestation (in case the backend doesn't also emit DONE).
        if (p.status === "CONTRIBUTED") {
            if (entering) return
            entering = true
            try {
                if ((p.contributionProgress ?? 0) < (circuits[circuits.length - 1]?.sequencePosition ?? totalCircuits)) {
                    clog("CONTRIBUTED: advancing to next circuit")
                    await progressToNextCircuitForContribution(cf, ceremonyId)
                } else {
                    clog("CONTRIBUTED: all circuits done")
                    await publishOnce()
                }
            } catch (err) {
                onState(enrich({ error: err instanceof Error ? err.message : String(err) }, p.contributionProgress))
            } finally {
                entering = false
            }
            return
        }

        if (p.status === "TIMEDOUT") {
            await handleTimedOut(p as HandleData)
            return
        }

        // Resume after a timeout: EXHUMED -> resumeContributionAfterTimeoutExpiration -> READY, then the
        // backend's coordinateCeremonyParticipant moves READY -> CONTRIBUTING and the normal flow resumes.
        if (p.status === "EXHUMED" && !resuming) {
            resuming = true
            downloadedZkey = null
            contributedZkey = null
            lastCompletedContributions = null
            lastCircuitProgress = undefined
            clog("EXHUMED: resuming contribution after timeout expiration")
            emitState(
                {
                    status: "EXHUMED",
                    step: "DOWNLOADING",
                    message: "Timeout cleared — preparing to download the latest contribution…",
                    timedOut: false,
                    error: undefined
                },
                p.contributionProgress
            )
            try {
                await resumeContributionAfterTimeoutExpiration(cf, ceremonyId)
                clog("EXHUMED: resume requested — waiting for READY -> CONTRIBUTING")
                const fresh = await getDocFromServer(participantRef)
                const fp = (fresh.data() as HandleData) || {}
                if (fp.status === "CONTRIBUTING" && fp.contributionStep === "DOWNLOADING") {
                    void handle(fp)
                }
            } catch (err) {
                clog("EXHUMED resume failed", err instanceof Error ? err.message : String(err))
                onState(enrich({ error: err instanceof Error ? err.message : String(err) }, p.contributionProgress))
            } finally {
                resuming = false
            }
            return
        }

        // Fresh contributor: WAITING with no contribution step and no circuit progress -> enter the first
        // circuit (as the CLI does). The backend then advances the participant to CONTRIBUTING.
        if (p.status === "WAITING" && !p.contributionStep && !p.contributionProgress && !entering) {
            entering = true
            clog("WAITING (fresh) -> entering first circuit via progressToNextCircuitForContribution")
            try {
                await progressToNextCircuitForContribution(cf, ceremonyId)
                clog("entered circuit — waiting for CONTRIBUTING")
            } catch (err) {
                clog("progressToNextCircuitForContribution failed", err instanceof Error ? err.message : String(err))
                onState(enrich({ error: err instanceof Error ? err.message : String(err) }, p.contributionProgress))
            } finally {
                entering = false
            }
            return
        }

        await handle(p as HandleData)
    })

    return () => {
        unsub()
        circuitQueueUnsub?.()
        if (timeoutRetryTimer) clearTimeout(timeoutRetryTimer)
        stopHeartbeat()
    }
}

// Re-export to advance circuits where the UI needs it (used when a circuit completes and more remain).
export { progressToNextCircuitForContribution }

// Reference the imports so unused-symbol lints don't trip on helpers reserved for the resume path.
export const _internal = { getDoc, formatZkeyIndex }
