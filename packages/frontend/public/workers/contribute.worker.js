/*
 * Phase 2 contribution worker — the highest-stakes artifact in the browser flow.
 *
 * It is a CLASSIC worker served as a static asset (instantiated with new Worker("/workers/contribute.worker.js")).
 * Classic + importScripts is the path proven to work in the Phase 1 benchmark; ESM module-workers failed there.
 *
 * SECURITY — entropy boundary (must hold by construction):
 *  - The toxic-waste entropy is generated HERE with the platform CSPRNG (identical to the Phase 0
 *    autoGenerateEntropy fix), used exactly once as the zKey.contribute seed, then dropped (= null).
 *  - Entropy is NEVER posted out: no postMessage payload (success or error), no progress event, nothing
 *    carries it. snarkjs hashes it (Blake2b -> ChaCha seed in getRandomRng) and never interpolates it
 *    into a thrown Error (verified against snarkjs 0.7.3 source). As defense-in-depth the error path
 *    still posts a FIXED string to the page and keeps raw detail worker-side only.
 *  - The zKey (input and output) is a PUBLIC artifact (it is uploaded publicly and server-verified);
 *    it may cross the worker boundary freely. Security comes from destroying the entropy, not the zKey.
 *
 * snarkjs is loaded ONLY from the self-hosted, pinned bundle below (no CDN).
 */
// Pinned SHA-384 (base64) of the vendored snarkjs 0.7.3 bundle. Re-derived from the on-disk file at
// apply-time and cross-checked against openssl, Node digest("base64"), and this btoa convention.
// importScripts cannot apply SRI, so we fetch the bytes, verify their hash against this constant, and
// only then execute them via a same-origin blob URL. This closes the one real supply-chain seam AT
// RUNTIME on the contributor's machine — a swapped bundle on the hosting fails this check before snarkjs
// ever runs. (A CI build-time check is a complementary second layer, not the primary control.)
const SNARKJS_SHA384 = "HLrBpnE0aMqTKCyu06aW2jOHQ9l7ie7Yr4H8RguQHHFDThjEGIlfcVLN+Vd9D4ag"
let snarkjsReady = null
function ensureSnarkjs() {
    if (!snarkjsReady) {
        snarkjsReady = (async () => {
            const res = await fetch("/vendor/snarkjs-0.7.3.min.js")
            if (!res.ok) throw new Error("Unable to load the contribution engine.")
            const buf = await res.arrayBuffer()
            const digest = await crypto.subtle.digest("SHA-384", buf)
            const bytes = new Uint8Array(digest)
            let bin = ""
            for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
            if (btoa(bin) !== SNARKJS_SHA384) throw new Error("Contribution engine integrity check failed.")
            // Execute the VERIFIED bytes (no second network fetch); declares global `snarkjs`.
            const url = URL.createObjectURL(new Blob([buf], { type: "text/javascript" }))
            try {
                importScripts(url)
            } finally {
                URL.revokeObjectURL(url)
            }
        })()
    }
    return snarkjsReady
}

// CSPRNG entropy — identical construction to @p0tion/actions autoGenerateEntropy (Phase 0).
function generateEntropy() {
    return crypto.getRandomValues(new Uint8Array(256)).toString()
}

self.onmessage = async (e) => {
    const { lastZkeyBytes, contributorId, hashRegexSource, hashRegexFlags } = e.data

    // Verify + load snarkjs BEFORE any contribution work (and before any entropy is generated).
    try {
        await ensureSnarkjs()
    } catch (loadErr) {
        self.postMessage({ ok: false, error: loadErr && loadErr.message ? loadErr.message : "Engine load failed." })
        return
    }

    // SECRET — scoped to this handler, passed once to contribute(), then nulled. Never leaves the worker.
    let entropy = generateEntropy()

    try {
        const input = { type: "mem", data: new Uint8Array(lastZkeyBytes) } // Phase 1 in-memory seam
        const out = { type: "mem" }

        // In-memory transcript capture (same shape as actions createInMemoryTranscriptLogger). snarkjs
        // never logs the entropy; the transcript carries only public progress + the contribution hash.
        const lines = []
        const push = (m) => lines.push(typeof m === "string" ? m : String(m))
        const logger = { info: push, debug: push, warn: push, error: push }

        const t0 = performance.now()
        await snarkjs.zKey.contribute(input, out, contributorId, entropy, logger)
        const computeTimeMs = performance.now() - t0

        entropy = null // drop the only reference to the toxic waste as early as possible

        // Parse the contribution hash from the in-memory transcript using the canonical regex passed
        // from the main thread (source of truth: @p0tion/actions contribHashRegex).
        const match = lines.join("\n").match(new RegExp(hashRegexSource, hashRegexFlags || ""))
        const contributionHash = (match && match[0] ? match[0] : "").replace("\n\t\t", "")

        // ONLY public data leaves the worker. The output bytes are TRANSFERRED (not copied); after this
        // postMessage the worker's `out.data.buffer` is detached — do not read it again below.
        self.postMessage(
            { ok: true, nextZkeyBytes: out.data.buffer, contributionHash, computeTimeMs },
            [out.data.buffer]
        )
    } catch (err) {
        entropy = null // ensure the secret is dropped even on failure
        // Keep raw detail worker-side only (entropy provably can't appear here, but stay conservative);
        // the page receives a FIXED string with no snarkjs/runtime text.
        // eslint-disable-next-line no-console
        console.error("[contribute.worker] computation failed:", err && err.message ? err.message : err)
        self.postMessage({ ok: false, error: "Contribution computation failed." })
    }
}
