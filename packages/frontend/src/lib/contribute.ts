import { doc, onSnapshot, getDoc, getDocFromServer, collection, getDocs } from "firebase/firestore"
import type { Functions } from "firebase/functions"
import {
    checkParticipantForCeremony,
    progressToNextContributionStep,
    progressToNextCircuitForContribution,
    resumeContributionAfterTimeoutExpiration,
    permanentlyStoreCurrentContributionTimeAndHash,
    verifyContribution,
    downloadCeremonyArtifactToBytes,
    multiPartUploadFromData,
    getBucketName,
    getZkeyStorageFilePath
} from "@p0tion/actions/browser"
import { db, functions } from "./firebase"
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
const CHUNK_SIZE_MB = Number(process.env.NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB ?? "50")
// Direct URL of the verifycontribution V2 Cloud Function (the CLI reads FIREBASE_CF_URL_VERIFY_CONTRIBUTION).
const VERIFY_CF_URL = process.env.NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION ?? ""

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

const loadCircuits = async (ceremonyId: string): Promise<Circuit[]> => {
    const snap = await getDocs(collection(db, `ceremonies/${ceremonyId}/circuits`))
    return snap.docs
        .map((d) => {
            const data = d.data() as { prefix: string; sequencePosition: number; waitingQueue?: { completedContributions?: number } }
            return {
                id: d.id,
                prefix: data.prefix,
                sequencePosition: data.sequencePosition,
                completedContributions: data.waitingQueue?.completedContributions ?? 0
            }
        })
        .sort((a, b) => a.sequencePosition - b.sequencePosition)
}

// Only ONE contribution runner (participant onSnapshot subscription) may be active at a time. A second
// concurrent runner (e.g. a leftover subscription after a dev hot-reload, or a double-click) drives a
// duplicate state machine and causes spurious step failures (e.g. temporaryStore 400 when the participant
// has already advanced). Starting a new run tears down the previous one.
let activeUnsub: (() => void) | null = null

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

    // Tear down any previous runner so only one participant subscription is ever active.
    if (activeUnsub) {
        clog("startContribution: tearing down a previous runner")
        activeUnsub()
        activeUnsub = null
    }

    // Register / validate the participant (anti-sybil reputation check runs server-side on first sign-up).
    clog("checkParticipantForCeremony: calling")
    await checkParticipantForCeremony(cf, ceremonyId)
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

    const participantRef = doc(db, `ceremonies/${ceremonyId}/participants`, userId)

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

        const circuits = await loadCircuits(ceremonyId)
        const circuit = circuits.find((c) => c.sequencePosition === p.contributionProgress)
        if (!circuit) return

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
                    onState({ step: "DOWNLOADING", message: "Downloading the latest contribution…" })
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
                    if (!downloadedZkey) {
                        // Resumed mid-cycle without the in-memory bytes (e.g. reload) — re-download.
                        clog("COMPUTING: no in-memory zkey (resumed) — re-downloading", lastZkeyPath)
                        const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                        clog("COMPUTING: re-download done", `${bytes.byteLength} bytes`)
                        downloadedZkey = (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
                    }
                    onState({ step: "COMPUTING", message: "Computing your contribution (this can take a while)…" })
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
                    // Prefer resuming the server-side partial multipart upload (tempContributionData).
                    let resumeData = p.tempContributionData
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
                    onState({ step: "UPLOADING", message: "Uploading your contribution…", uploadPercent: 0 })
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
                            onState({ step: "UPLOADING", uploadPercent: Math.round((completed / total) * 100) })
                        }
                    )
                    contributedZkey = null
                    await progressToNextContributionStep(cf, ceremonyId)
                    clog("UPLOADING: done, progressed to next step")
                    break
                }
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
                    onState({ step: "VERIFYING", message: "Verifying your contribution on the server (this can take a while)…" })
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
            clog("STEP FAILED", { step: p.contributionStep, error: err instanceof Error ? err.message : String(err), stack: err instanceof Error ? err.stack : undefined })
            onState({ error: err instanceof Error ? err.message : String(err) })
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
        onState({ status: p.status, step: p.contributionStep, circuitProgress: p.contributionProgress })

        const publishOnce = async () => {
            if (attested) return
            attested = true
            onState({ status: p.status, step: p.contributionStep, message: "Contribution verified! Publishing your attestation…", uploadPercent: undefined })
            try {
                const gistUrl = await publishAttestation(ceremonyId)
                onState({ message: "Contribution complete — thank you for contributing! 🎉", gistUrl })
            } catch (err) {
                // The contribution is complete and verified regardless; attestation publishing is optional.
                onState({ message: "Contribution complete and verified. (Attestation publishing is unavailable.)", error: err instanceof Error ? err.message : String(err) })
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
                const circuits = await loadCircuits(ceremonyId)
                if ((p.contributionProgress ?? 0) < circuits.length) {
                    clog("CONTRIBUTED: advancing to next circuit")
                    await progressToNextCircuitForContribution(cf, ceremonyId)
                } else {
                    clog("CONTRIBUTED: all circuits done")
                    await publishOnce()
                }
            } catch (err) {
                onState({ error: err instanceof Error ? err.message : String(err) })
            } finally {
                entering = false
            }
            return
        }

        // Resume after a timeout: EXHUMED -> resumeContributionAfterTimeoutExpiration -> READY, then the
        // backend's coordinateCeremonyParticipant moves READY -> CONTRIBUTING and the normal flow resumes.
        if (p.status === "EXHUMED" && !resuming) {
            resuming = true
            clog("EXHUMED: resuming contribution after timeout expiration")
            try {
                await resumeContributionAfterTimeoutExpiration(cf, ceremonyId)
                clog("EXHUMED: resume requested — waiting for READY -> CONTRIBUTING")
            } catch (err) {
                clog("EXHUMED resume failed", err instanceof Error ? err.message : String(err))
                onState({ error: err instanceof Error ? err.message : String(err) })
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
                onState({ error: err instanceof Error ? err.message : String(err) })
            } finally {
                entering = false
            }
            return
        }

        await handle(p as HandleData)
    })

    const stop = () => {
        unsub()
        if (activeUnsub === stop) activeUnsub = null
    }
    activeUnsub = stop
    return stop
}

// Re-export to advance circuits where the UI needs it (used when a circuit completes and more remain).
export { progressToNextCircuitForContribution }

// Reference the imports so unused-symbol lints don't trip on helpers reserved for the resume path.
export const _internal = { getDoc, formatZkeyIndex }
