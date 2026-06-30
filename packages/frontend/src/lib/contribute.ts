import { doc, onSnapshot, getDoc, collection, getDocs } from "firebase/firestore"
import type { Functions } from "firebase/functions"
import {
    checkParticipantForCeremony,
    progressToNextContributionStep,
    progressToNextCircuitForContribution,
    permanentlyStoreCurrentContributionTimeAndHash,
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

// Run the entropy + compute step in the worker. Returns the PUBLIC output bytes + the contribution hash.
// Entropy is generated and destroyed inside the worker; it never crosses back here.
const computeInWorker = (lastZkeyBytes: ArrayBuffer, contributorId: string) =>
    new Promise<{ nextZkeyBytes: ArrayBuffer; contributionHash: string; computeTimeMs: number }>((resolve, reject) => {
        const worker = new Worker("/workers/contribute.worker.js") // classic worker, self-hosted snarkjs
        worker.onmessage = (e) => {
            worker.terminate()
            if (e.data?.ok) resolve(e.data)
            else reject(new Error(e.data?.error || "Contribution computation failed."))
        }
        worker.onerror = (err) => {
            worker.terminate()
            reject(new Error(err.message || "Worker error."))
        }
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
    // Register / validate the participant (anti-sybil reputation check runs server-side on first sign-up).
    await checkParticipantForCeremony(cf, ceremonyId)

    // In-memory only — never persisted. Holds the PUBLIC zKey bytes across the per-step snapshot events.
    let downloadedZkey: ArrayBuffer | null = null
    let contributedZkey: ArrayBuffer | null = null
    let inFlight = false // guard against re-entrant snapshot handling of the same step

    const participantRef = doc(db, `ceremonies/${ceremonyId}/participants`, userId)

    const handle = async (p: {
        status?: string
        contributionStep?: string
        contributionProgress?: number
        tempContributionData?: unknown
    }) => {
        if (inFlight) return
        if (p.status !== "CONTRIBUTING") return

        const circuits = await loadCircuits(ceremonyId)
        const circuit = circuits.find((c) => c.sequencePosition === p.contributionProgress)
        if (!circuit) return

        const lastIndex = formatZkeyIndex(circuit.completedContributions)
        const nextIndex = formatZkeyIndex(circuit.completedContributions + 1)
        const lastZkeyPath = getZkeyStorageFilePath(circuit.prefix, `${circuit.prefix}_${lastIndex}.zkey`)
        const nextZkeyPath = getZkeyStorageFilePath(circuit.prefix, `${circuit.prefix}_${nextIndex}.zkey`)
        const bucketName = getBucketName(ceremonyPrefix, BUCKET_POSTFIX)

        inFlight = true
        try {
            switch (p.contributionStep) {
                case "DOWNLOADING": {
                    onState({ step: "DOWNLOADING", message: "Downloading the latest contribution…" })
                    const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                    downloadedZkey = (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
                    await progressToNextContributionStep(cf, ceremonyId)
                    break
                }
                case "COMPUTING": {
                    if (!downloadedZkey) {
                        // Resumed mid-cycle without the in-memory bytes (e.g. reload) — re-download.
                        const bytes = await downloadCeremonyArtifactToBytes(cf, bucketName, lastZkeyPath)
                        downloadedZkey = (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
                    }
                    onState({ step: "COMPUTING", message: "Computing your contribution (this can take a while)…" })
                    const result = await computeInWorker(downloadedZkey!, contributorId)
                    downloadedZkey = null // input consumed/transferred
                    contributedZkey = result.nextZkeyBytes
                    await permanentlyStoreCurrentContributionTimeAndHash(
                        cf,
                        ceremonyId,
                        result.computeTimeMs,
                        result.contributionHash
                    )
                    await progressToNextContributionStep(cf, ceremonyId)
                    break
                }
                case "UPLOADING": {
                    if (!contributedZkey) throw new Error("No computed contribution to upload (session was interrupted).")
                    onState({ step: "UPLOADING", message: "Uploading your contribution…", uploadPercent: 0 })
                    await multiPartUploadFromData(
                        cf,
                        bucketName,
                        nextZkeyPath,
                        new Uint8Array(contributedZkey),
                        CHUNK_SIZE_MB,
                        ceremonyId,
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        (p as any).tempContributionData,
                        (completed, total) => onState({ step: "UPLOADING", uploadPercent: Math.round((completed / total) * 100) })
                    )
                    contributedZkey = null
                    await progressToNextContributionStep(cf, ceremonyId)
                    break
                }
                case "VERIFYING": {
                    // Server-side verification — nothing to do client-side; the snapshot will reflect the result.
                    onState({ step: "VERIFYING", message: "Your contribution is being verified by the coordinator…" })
                    break
                }
                default:
                    break
            }
        } catch (err) {
            onState({ error: err instanceof Error ? err.message : String(err) })
        } finally {
            inFlight = false
        }
    }

    const unsub = onSnapshot(participantRef, async (snap) => {
        const p = (snap.data() as ContributionStateUpdate & { contributionStep?: string; contributionProgress?: number }) || {}
        onState({ status: p.status, step: p.contributionStep, circuitProgress: p.contributionProgress })

        // When the participant has finished all circuits, publish the attestation server-side.
        if (p.status === "DONE" || p.status === "CONTRIBUTED") {
            try {
                const gistUrl = await publishAttestation(ceremonyId)
                onState({ status: p.status, gistUrl })
            } catch (err) {
                onState({ error: err instanceof Error ? err.message : String(err) })
            }
            return
        }
        await handle(p as { status?: string; contributionStep?: string; contributionProgress?: number })
    })

    return unsub
}

// Re-export to advance circuits where the UI needs it (used when a circuit completes and more remain).
export { progressToNextCircuitForContribution }

// Reference the imports so unused-symbol lints don't trip on helpers reserved for the resume path.
export const _internal = { getDoc, formatZkeyIndex }
