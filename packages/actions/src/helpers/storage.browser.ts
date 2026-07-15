import { Functions } from "firebase/functions"
import { ETagWithPartNumber, TemporaryParticipantContributionData } from "../types/index"
import {
    completeMultiPartUpload,
    generateGetObjectPreSignedUrl,
    generatePreSignedUrlsParts,
    openMultiPartUpload,
    temporaryStoreCurrentContributionMultiPartUploadId,
    temporaryStoreCurrentContributionUploadedChunkData
} from "./functions"

// Browser-safe storage I/O for the in-browser contributor.
// Uses ONLY native fetch + Blob — no fs, os, path, https, mime-types, node-fetch, Buffer, or streams.
// The Cloud Function callables (./functions) and the presigned URLs are reused unchanged.
// No artifact bytes are ever written to disk / localStorage / IndexedDB — everything stays in memory.

export type BlobChunkWithUrl = { partNumber: number; chunk: Blob; preSignedUrl: string }

/**
 * Minimal retry wrapper around native fetch (replaces @adobe/node-fetch-retry).
 * Retries ONLY transient network errors and transient HTTP statuses (429/5xx). Any other non-ok
 * status is returned to the caller unchanged (so they can decide), and a persistent network error is
 * rethrown after the final attempt — it is never swallowed into a silent success.
 */
// Verbose diagnostics for the storage transport (steps/status/errors only — no secrets).
// eslint-disable-next-line no-console
const slog = (stage: string, detail?: unknown) => console.log(detail === undefined ? `[storage] ${stage}` : `[storage] ${stage}:`, detail)
const urlHost = (u: string) => {
    try {
        const p = new URL(u)
        return `${p.host}${p.pathname}`
    } catch {
        return "(unparseable url)"
    }
}

const fetchWithRetry = async (
    url: string,
    init: RequestInit,
    { retries = 5, baseDelayMs = 500, maxDelayMs = 60000 }: { retries?: number; baseDelayMs?: number; maxDelayMs?: number } = {}
): Promise<Response> => {
    let attempt = 0
    // eslint-disable-next-line no-constant-condition
    for (;;) {
        try {
            slog(`fetch ${init.method || "GET"} attempt ${attempt}`, urlHost(url))
            const res = await fetch(url, init)
            slog(`fetch returned`, `status=${res.status} ok=${res.ok} type=${res.type}`)
            // Success, or a non-retryable status -> hand the Response back to the caller as-is.
            if (res.ok || ![429, 500, 502, 503, 504].includes(res.status) || attempt >= retries) return res
        } catch (err) {
            // Transport-level failure (this is where a COEP/CORS block on a cross-origin S3 request shows up).
            slog(`fetch THREW (attempt ${attempt})`, err instanceof Error ? err.message : String(err))
            if (attempt >= retries) throw err
        }
        await new Promise((resolve) => {
            setTimeout(resolve, Math.min(maxDelayMs, baseDelayMs * 2 ** attempt))
        })
        attempt += 1
    }
}

// Max byte-range GETs in flight when downloading an artifact. Like the upload pool, this turns a single
// serial GET into a parallel, bandwidth-bound transfer.
export const DOWNLOAD_RANGE_CONCURRENCY = 6
// Size of each parallel download range (MB). Sized so typical ceremony zkeys (tens of MB, up to ~100MB)
// split into several ranges instead of one serial GET: at 20MB a ~44MB zkey is 3 ranges, a 100MB zkey ~5.
// The final range is just the remainder (the loop clamps it). A larger value (e.g. 32-50) would leave a
// ~44MB file as 1-2 ranges = effectively serial.
export const DOWNLOAD_RANGE_SIZE_MB = 20

/**
 * Download a ceremony artifact fully into memory via the presigned GET URL (no disk), fetching byte-ranges
 * in parallel and reassembling them at their absolute offsets.
 * @dev Accuracy is guarded at three points: (1) the total size is read from the first range's Content-Range
 * header; (2) every range response is verified to be EXACTLY the requested byte length; (3) the reassembled
 * total is verified to equal the declared size. Ranges write into disjoint slices of one preallocated
 * buffer, so parallel completion order is irrelevant. If the server/CORS doesn't support ranged GETs (no
 * 206 status, or Content-Range not exposed), it transparently falls back to a single full GET — the result
 * is byte-identical, just not parallel.
 * @returns <Promise<Uint8Array>> - the artifact bytes, held in memory only.
 */
export const downloadCeremonyArtifactToBytes = async (
    cloudFunctions: Functions,
    bucketName: string,
    storagePath: string,
    rangeSizeMB: number = DOWNLOAD_RANGE_SIZE_MB,
    maxConcurrency: number = DOWNLOAD_RANGE_CONCURRENCY,
    onProgress?: (downloaded: number, total: number) => void
): Promise<Uint8Array> => {
    slog("download: requesting presigned GET url", `${bucketName}/${storagePath}`)
    const url = await generateGetObjectPreSignedUrl(cloudFunctions, bucketName, storagePath)
    slog("download: got presigned url", urlHost(url))

    const rangeSize = Math.max(1, Math.floor(rangeSizeMB)) * 1024 * 1024

    const fullDownload = async (): Promise<Uint8Array> => {
        const response = await fetchWithRetry(url, { method: "GET" })
        if (!response.ok)
            throw new Error(`Unable to download ${storagePath} from ${bucketName} (status ${response.status}).`)
        const bytes = new Uint8Array(await response.arrayBuffer())
        slog("download: complete (single GET)", `${bytes.byteLength} bytes`)
        return bytes
    }

    // Probe the first range: this both returns the first chunk and tells us the total size + whether the
    // server honours Range requests.
    const firstResponse = await fetchWithRetry(url, {
        method: "GET",
        headers: { Range: `bytes=0-${rangeSize - 1}` }
    })
    if (!firstResponse.ok && firstResponse.status !== 206)
        throw new Error(`Unable to download ${storagePath} from ${bucketName} (status ${firstResponse.status}).`)

    // Server ignored the Range header (returned the whole object) — no parallelism possible; use it as-is.
    if (firstResponse.status !== 206) {
        const bytes = new Uint8Array(await firstResponse.arrayBuffer())
        slog("download: server ignored Range — single GET", `${bytes.byteLength} bytes`)
        return bytes
    }

    // Parse "Content-Range: bytes <start>-<end>/<total>". If it's absent (CORS not exposing it) or the total
    // is unknown, fall back to a single full GET so accuracy is never at risk.
    const contentRange = firstResponse.headers.get("content-range")
    const totalMatch = contentRange ? /\/(\d+)\s*$/.exec(contentRange) : null
    if (!totalMatch) {
        slog("download: no Content-Range total (CORS?) — single GET fallback", contentRange ?? "(absent)")
        return fullDownload()
    }
    const total = Number(totalMatch[1])

    const out = new Uint8Array(total)
    const firstBytes = new Uint8Array(await firstResponse.arrayBuffer())
    const expectedFirst = Math.min(rangeSize, total)
    if (firstBytes.byteLength !== expectedFirst)
        throw new Error(`Download range 0 length mismatch: got ${firstBytes.byteLength}, expected ${expectedFirst}.`)
    out.set(firstBytes, 0)
    let downloaded = firstBytes.byteLength
    if (onProgress) onProgress(downloaded, total)

    // Remaining ranges after the first probe chunk.
    const ranges: Array<[number, number]> = []
    for (let start = rangeSize; start < total; start += rangeSize)
        ranges.push([start, Math.min(start + rangeSize, total) - 1])

    // Bounded pool of ranged GETs. Each worker writes into its own disjoint slice of `out`, so there is no
    // shared-write hazard regardless of completion order. Every range length is verified for accuracy.
    let cursor = 0
    const worker = async (): Promise<void> => {
        for (;;) {
            const index = cursor
            cursor += 1
            if (index >= ranges.length) return
            const [start, end] = ranges[index]
            const resp = await fetchWithRetry(url, { method: "GET", headers: { Range: `bytes=${start}-${end}` } })
            if (!resp.ok && resp.status !== 206)
                throw new Error(`Unable to download range ${start}-${end} of ${storagePath} (status ${resp.status}).`)
            const buf = new Uint8Array(await resp.arrayBuffer())
            const expected = end - start + 1
            if (buf.byteLength !== expected)
                throw new Error(
                    `Download range ${start}-${end} length mismatch: got ${buf.byteLength}, expected ${expected}.`
                )
            out.set(buf, start)
            downloaded += buf.byteLength
            if (onProgress) onProgress(downloaded, total)
        }
    }

    if (ranges.length > 0) {
        const workerCount = Math.max(1, Math.min(maxConcurrency, ranges.length))
        await Promise.all(Array.from({ length: workerCount }, () => worker()))
    }

    if (downloaded !== total)
        throw new Error(`Download incomplete: reassembled ${downloaded} of ${total} bytes for ${storagePath}.`)

    slog("download: complete (parallel ranges)", `${total} bytes in ${ranges.length + 1} range(s)`)
    return out
}

/**
 * Slice an in-memory Blob into chunks and request a presigned PUT url for each part.
 * Browser equivalent of getChunksAndPreSignedUrls (which reads from disk via fs.createReadStream).
 */
export const getChunksAndPreSignedUrlsFromBlob = async (
    cloudFunctions: Functions,
    bucketName: string,
    objectKey: string,
    data: Blob,
    uploadId: string,
    configStreamChunkSizeMB: number,
    ceremonyId?: string
): Promise<BlobChunkWithUrl[]> => {
    const chunkSize = configStreamChunkSizeMB * 1024 * 1024 // convert to MB.

    // Split into chunks via Blob.slice (no bytes copied until the slice is read by fetch).
    const chunks: Blob[] = []
    for (let start = 0; start < data.size; start += chunkSize)
        chunks.push(data.slice(start, Math.min(start + chunkSize, data.size)))

    if (!chunks.length) throw new Error("Unable to split an empty file into chunks.")

    const preSignedUrls: string[] = await generatePreSignedUrlsParts(
        cloudFunctions,
        bucketName,
        objectKey,
        uploadId,
        chunks.length,
        ceremonyId
    )

    return chunks.map((chunk, index) => ({ partNumber: index + 1, chunk, preSignedUrl: preSignedUrls[index] }))
}

// Max number of chunk PUTs in flight at once. Multipart parts upload independently, so a bounded pool
// turns a serial, latency-bound upload into a bandwidth-bound one — the single biggest transfer win for
// large zkeys. Kept modest so a contributor on a constrained uplink doesn't saturate every connection or
// trip provider rate limits. Tunable via the `maxConcurrency` argument.
export const UPLOAD_PART_CONCURRENCY = 6

/**
 * PUT each chunk to its presigned url with native fetch, running up to `maxConcurrency` parts in
 * parallel. The ETag is read back from the response (the bucket CORS exposes ETag), enabling multi-part
 * completion and resumable uploads.
 * @dev Three invariants make the parallelism safe:
 *  - Resume skips parts by PartNumber membership (not array length): parallel PUTs can finish out of
 *    order, so a length-based skip would re-upload/duplicate the wrong parts.
 *  - The per-chunk resume-data write (temporaryStoreCurrentContributionUploadedChunkData) is a
 *    read-modify-write on the participant doc and is NOT concurrency-safe, so those calls are serialized
 *    on a single chain while the PUTs themselves run in parallel.
 *  - Returned parts are sorted ascending by PartNumber, which S3 CompleteMultipartUpload requires (the
 *    backend passes the array through unchanged).
 */
export const uploadPartsBrowser = async (
    chunksWithUrls: BlobChunkWithUrl[],
    cloudFunctions?: Functions,
    ceremonyId?: string,
    alreadyUploadedChunks?: ETagWithPartNumber[],
    onProgress?: (completed: number, total: number) => void,
    maxConcurrency: number = UPLOAD_PART_CONCURRENCY
): Promise<ETagWithPartNumber[]> => {
    const uploadedChunks: ETagWithPartNumber[] = alreadyUploadedChunks ? [...alreadyUploadedChunks] : []

    // Skip parts already uploaded in a prior session (resume) by PartNumber, not by count — parallel
    // uploads can complete out of order, so a length-based skip would re-upload/duplicate the wrong parts.
    const donePartNumbers = new Set(uploadedChunks.map((c) => c.PartNumber))
    const pending = chunksWithUrls.filter((c) => !donePartNumbers.has(c.partNumber))

    const total = chunksWithUrls.length
    let completed = uploadedChunks.length

    // Serialize the (non-concurrency-safe) resume-data writes without blocking the parallel PUTs. Each
    // call waits for the previous to settle; a failure rejects only that call (so its worker aborts,
    // matching the original fail-fast), while the chain still advances for the next scheduled write.
    let resumeTail: Promise<unknown> = Promise.resolve()
    const storeResumeChunkSerial = (etagChunk: ETagWithPartNumber): Promise<void> => {
        const run = resumeTail
            .catch(() => undefined)
            .then(() => temporaryStoreCurrentContributionUploadedChunkData(cloudFunctions!, ceremonyId!, etagChunk))
        resumeTail = run
        return run
    }

    const uploadOne = async ({ preSignedUrl, chunk, partNumber }: BlobChunkWithUrl): Promise<void> => {
        // The browser sets Content-Length itself (and forbids overriding it); we send no Content-Type
        // so it cannot conflict with the presigned PUT signature. No https.Agent — the browser manages
        // its own connection pool.
        const response = await fetchWithRetry(preSignedUrl, { method: "PUT", body: chunk })

        if (!response.ok)
            throw new Error(
                `Unable to upload part number ${partNumber}. Please, terminate the current session and retry to resume from the latest uploaded chunk.`
            )

        const etag = response.headers.get("etag") || undefined
        // If ETag is undefined here, the bucket CORS is not exposing the ETag header — multipart
        // completion will then fail server-side (500). This log surfaces that precisely.
        slog(`upload part ${partNumber} done`, `ETag=${etag ?? "MISSING (CORS not exposing ETag!)"}`)
        const etagChunk = { ETag: etag, PartNumber: partNumber }
        uploadedChunks.push(etagChunk)

        // Temporary store uploaded chunk data to enable later resumable contribution (contribution only).
        // De-blocked: fire on the serial chain WITHOUT awaiting, so the Firestore round-trip never gates the
        // next PUT. Best-effort — resume metadata is an optimization, so a failed write is logged, not fatal.
        // The chain is drained before this function returns (see below), so no late write can land after the
        // upload completes and clears tempContributionData.
        if (!!ceremonyId && !!cloudFunctions)
            void storeResumeChunkSerial(etagChunk).catch((err) =>
                slog("resume-store failed (best-effort)", err instanceof Error ? err.message : String(err))
            )

        completed += 1
        if (onProgress) onProgress(completed, total)
    }

    // Bounded worker pool: `workerCount` workers pull from a shared cursor until the queue drains. The
    // cursor read+increment is synchronous (no await between), so it needs no lock in the single-threaded
    // event loop. The first rejected part aborts the batch (Promise.all), matching fail-fast behaviour.
    let cursor = 0
    const worker = async (): Promise<void> => {
        for (;;) {
            const index = cursor
            cursor += 1
            if (index >= pending.length) return
            await uploadOne(pending[index])
        }
    }

    const workerCount = Math.max(1, Math.min(maxConcurrency, pending.length))
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    // Drain any in-flight (de-blocked) resume-data writes so none lands after the upload completes and
    // clears tempContributionData. Errors were already handled per-write; ignore here.
    await resumeTail.catch(() => undefined)

    // S3 CompleteMultipartUpload requires ascending PartNumber order; the backend passes the array
    // through unchanged, and parallel completion leaves uploadedChunks in finish order — so sort.
    uploadedChunks.sort((a, b) => a.PartNumber - b.PartNumber)
    return uploadedChunks
}

/**
 * Multi-part upload an in-memory artifact (Blob or Uint8Array). Implements the identical protocol and
 * uses the identical presigned PUT urls as the Node multiPartUpload; only the chunk source (Blob.slice)
 * and transport (native fetch) differ. Backend is untouched.
 */
export const multiPartUploadFromData = async (
    cloudFunctions: Functions,
    bucketName: string,
    objectKey: string,
    data: Blob | Uint8Array,
    configStreamChunkSizeMB: number,
    ceremonyId?: string,
    temporaryDataToResumeMultiPartUpload?: TemporaryParticipantContributionData,
    onProgress?: (completed: number, total: number) => void,
    maxConcurrency: number = UPLOAD_PART_CONCURRENCY
) => {
    // `data as BlobPart`: a Uint8Array is a valid BlobPart at runtime; the cast only satisfies the
    // DOM lib's over-strict ArrayBuffer vs ArrayBufferLike (SharedArrayBuffer) typing.
    const blob = data instanceof Blob ? data : new Blob([data as BlobPart])

    let multiPartUploadId = ""
    let alreadyUploadedChunks: ETagWithPartNumber[] = []

    // Step (0): resume an existing multi-part upload, or open a new one.
    if (temporaryDataToResumeMultiPartUpload && !!temporaryDataToResumeMultiPartUpload.uploadId) {
        multiPartUploadId = temporaryDataToResumeMultiPartUpload.uploadId
        alreadyUploadedChunks = temporaryDataToResumeMultiPartUpload.chunks
    } else {
        multiPartUploadId = await openMultiPartUpload(cloudFunctions, bucketName, objectKey, ceremonyId)
        if (ceremonyId)
            await temporaryStoreCurrentContributionMultiPartUploadId(cloudFunctions, ceremonyId, multiPartUploadId)
    }

    // Step (1): presigned url per chunk.
    const chunksWithUrls = await getChunksAndPreSignedUrlsFromBlob(
        cloudFunctions,
        bucketName,
        objectKey,
        blob,
        multiPartUploadId,
        configStreamChunkSizeMB,
        ceremonyId
    )

    // Step (2): upload the chunks.
    const partNumbersAndETags = await uploadPartsBrowser(
        chunksWithUrls,
        cloudFunctions,
        ceremonyId,
        alreadyUploadedChunks,
        onProgress,
        maxConcurrency
    )

    // Step (3): complete the multi-part upload.
    await completeMultiPartUpload(
        cloudFunctions,
        bucketName,
        objectKey,
        multiPartUploadId,
        partNumbersAndETags,
        ceremonyId
    )
}
