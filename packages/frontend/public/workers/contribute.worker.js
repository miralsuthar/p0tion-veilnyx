/*
 * Phase 2 contribution worker — the highest-stakes artifact in the browser flow.
 *
 * It is a CLASSIC worker served as a static asset (instantiated with new Worker("/workers/contribute.worker.js")).
 * Classic + importScripts is the path proven to work in the Phase 1 benchmark; ESM module-workers failed there.
 *
 * SECURITY — entropy boundary (must hold by construction):
 *  - The toxic-waste entropy is generated HERE with the platform CSPRNG (identical to the Phase 0
 *    autoGenerateEntropy fix), used exactly once as the zKey.contribute seed, then dropped (= null).
 *  - Entropy is NEVER logged and NEVER posted out. The verbose diagnostics below log only NON-SECRET
 *    facts: stage names, byte sizes, timings, thread count, URLs, and error text. The entropy value is
 *    never passed to emit()/console.
 *  - The zKey (input and output) is a PUBLIC artifact (uploaded publicly and server-verified); it may
 *    cross the worker boundary freely. Security comes from destroying the entropy, not the zKey.
 *
 * snarkjs is loaded ONLY from the self-hosted, pinned bundle below (no CDN).
 */

// Diagnostic logging: mirror to the page (so it shows in the main DevTools console via the orchestrator)
// AND to the worker's own console. NEVER pass entropy here.
function emit(stage, detail) {
    const msg = detail === undefined ? `[worker] ${stage}` : `[worker] ${stage}: ${detail}`
    // eslint-disable-next-line no-console
    console.log(msg)
    self.postMessage({ log: msg })
}

// Pinned SHA-384 (base64) of the vendored snarkjs 0.7.3 bundle. importScripts cannot apply SRI, so we
// fetch the bytes, verify their hash, and only then execute them via a same-origin blob URL.
const SNARKJS_SHA384 = "HLrBpnE0aMqTKCyu06aW2jOHQ9l7ie7Yr4H8RguQHHFDThjEGIlfcVLN+Vd9D4ag"
let snarkjsReady = null
function ensureSnarkjs() {
    if (!snarkjsReady) {
        snarkjsReady = (async () => {
            emit("engine: fetching /vendor/snarkjs-0.7.3.min.js")
            const res = await fetch("/vendor/snarkjs-0.7.3.min.js")
            emit("engine: fetch returned", `status=${res.status} ok=${res.ok} type=${res.type}`)
            if (!res.ok) throw new Error(`Unable to load the contribution engine (status ${res.status}).`)
            const buf = await res.arrayBuffer()
            emit("engine: fetched bytes", `${buf.byteLength}`)
            const digest = await crypto.subtle.digest("SHA-384", buf)
            const bytes = new Uint8Array(digest)
            let bin = ""
            for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i])
            const ok = btoa(bin) === SNARKJS_SHA384
            emit("engine: integrity check", ok ? "OK" : "FAILED")
            if (!ok) throw new Error("Contribution engine integrity check failed.")
            const url = URL.createObjectURL(new Blob([buf], { type: "text/javascript" }))
            try {
                importScripts(url) // declares global `snarkjs`
            } finally {
                URL.revokeObjectURL(url)
            }
            emit("engine: snarkjs loaded", `snarkjs present=${typeof snarkjs !== "undefined"}`)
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
    emit("message received", `input zkey=${lastZkeyBytes ? lastZkeyBytes.byteLength : 0} bytes, hardwareConcurrency=${self.navigator ? self.navigator.hardwareConcurrency : "?"}`)

    // Verify + load snarkjs BEFORE any contribution work (and before any entropy is generated).
    try {
        await ensureSnarkjs()
    } catch (loadErr) {
        emit("ENGINE LOAD FAILED", loadErr && loadErr.message ? loadErr.message : String(loadErr))
        self.postMessage({ ok: false, error: loadErr && loadErr.message ? loadErr.message : "Engine load failed." })
        return
    }

    // SECRET — scoped to this handler, passed once to contribute(), then nulled. Never leaves the worker.
    let entropy = generateEntropy()
    emit("seed generated", "256 CSPRNG bytes; value never logged")

    try {
        const input = { type: "mem", data: new Uint8Array(lastZkeyBytes) } // Phase 1 in-memory seam
        const out = { type: "mem" }

        // In-memory transcript capture. snarkjs never logs the entropy; the transcript carries only
        // public progress + the contribution hash.
        const lines = []
        const push = (m) => lines.push(typeof m === "string" ? m : String(m))
        const logger = { info: push, debug: push, warn: push, error: push }

        emit("contribute: starting")
        const t0 = performance.now()
        await snarkjs.zKey.contribute(input, out, contributorId, entropy, logger)
        const computeTimeMs = performance.now() - t0

        entropy = null // drop the only reference to the toxic waste as early as possible

        const tm = (self.curve_bn128 && self.curve_bn128.tm && self.curve_bn128.tm.concurrency) || "unknown"
        emit("contribute: done", `${(computeTimeMs / 1000).toFixed(1)}s, tm.concurrency=${tm}, out=${out.data.length} bytes`)

        const match = lines.join("\n").match(new RegExp(hashRegexSource, hashRegexFlags || ""))
        const contributionHash = (match && match[0] ? match[0] : "").replace("\n\t\t", "")
        emit("contribute: hash parsed", contributionHash ? "yes" : "NO MATCH (regex did not match transcript)")

        // ONLY public data leaves the worker. Output bytes are TRANSFERRED (detached after this call).
        self.postMessage(
            { ok: true, nextZkeyBytes: out.data.buffer, contributionHash, computeTimeMs },
            [out.data.buffer]
        )
    } catch (err) {
        entropy = null // ensure the secret is dropped even on failure
        // err.message from snarkjs cannot contain the entropy (verified against source). Log it worker-side
        // for diagnostics; the page still receives a FIXED string.
        emit("CONTRIBUTE FAILED", err && err.stack ? err.stack : (err && err.message) || String(err))
        self.postMessage({ ok: false, error: "Contribution computation failed." })
    }
}
