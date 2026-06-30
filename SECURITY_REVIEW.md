# Security Review — Browser-Based Phase 2 Contributor (VeilNyx)

**Branch:** `feat/browser-ceremony` · **Status:** complete on the verified surface, **final judgment HELD**
**Reviewed:** Phases 0–4 (entropy fix, browser-safe `@p0tion/actions`, browser GitHub auth + server-side
attestation, the in-browser contributor flow).

---

## 1. Method & what this review can / cannot certify

This reviews the code and artifacts produced in Phases 0–4. It **certifies the static + empirically-verified
surface**: entropy lifecycle, token handling, supply-chain pinning, COOP/COEP design, and the
server-side-verification boundary. It **does not** yet certify the top-line "safe to run browser-only" claim,
because the upload and attestation legs have **never executed** and no end-to-end test-ceremony run exists.
Those are §10's held conditions.

## 2. Entropy lifecycle — REVIEWED, sound by construction

- **Generation:** `crypto.getRandomValues(new Uint8Array(256))` — platform CSPRNG, 256 bytes, no bias;
  identical to the Phase 0 `autoGenerateEntropy` fix. Generated **inside the Web Worker**
  (`packages/frontend/public/workers/contribute.worker.js`).
- **Single use:** passed exactly once to `snarkjs.zKey.contribute(...)` as the seed. snarkjs Blake2b-hashes it
  into a ChaCha seed (`getRandomRng`, verified in snarkjs 0.7.3 source) and never stores or echoes it.
- **Double-drop:** `entropy = null` on the success path (immediately after `contribute`) and the catch path.
- **Boundary, grep-proven:** `entropy` never appears in any `postMessage` (success payload is
  `{nextZkeyBytes, contributionHash, computeTimeMs}`; error payload is the **fixed** string
  `"Contribution computation failed."`) or any `throw`. The page has no channel to receive it.
- **Defense in depth on errors:** source inspection proved snarkjs cannot put entropy in an exception; the error
  path still forwards **no** raw text to the page (raw detail stays worker-side `console.error`).
- **Residual (inherent, accepted):** a JS string cannot be explicitly zeroed; secrecy rests on **minimal
  lifetime + worker isolation + no persistence** — the same posture as the CLI. No stronger remedy exists in JS.

## 3. Token handling — REVIEWED

- **Browser holds no GitHub token (Option A).** `auth.ts` requests **identity only** — no `addScope("gist")`,
  no `credentialFromResult` capture, no token variable exists. Token-gate grep clean (only `gistUrl`, the public
  attestation URL, appears).
- **Bot token confined to the CF.** `publishAttestation` reads `GIST_BOT_TOKEN` from Secret Manager
  (`runWith({secrets})`), uses it only as the `authorization` header, and **never** logs / returns / throws it —
  CF token-gate clean; only `{gistUrl}` leaves. Failure modes are distinguished in server logs (token omitted).
- **Firebase session:** `inMemoryPersistence` — no session in IndexedDB; reload logs out.
- **CLI (separate surface, unchanged):** still uses device flow + plaintext `conf` token + client-side
  `publishGist`. Out of scope for the browser threat model; intentionally untouched.

## 4. Supply chain — REVIEWED

- **snarkjs 0.7.3 pinned & verified:** tarball **sha512 matched the npm registry integrity**; `snarkjs.min.js`
  extracted (ffjavascript 0.2.63 bundled in) and self-hosted at `packages/frontend/public/vendor/`. Pinned hash
  `sha384-HLrBpnE0aMqTKCyu06aW2jOHQ9l7ie7Yr4H8RguQHHFDThjEGIlfcVLN+Vd9D4ag`.
- **No CDN:** the worker `importScripts` only `/vendor/snarkjs-0.7.3.min.js` (same-origin).
- **ptau:** pot18 **blake2b matched the published hermez hash** (benchmark only; not shipped in the app).
- **Upstream-unmaintained posture:** versions lock-pinned; this fork owns its dependency hygiene.
- **Residual — the one real supply-chain seam (see §8.2):** `importScripts` cannot apply SRI, so the vendored
  bundle's **runtime** integrity currently rests entirely on same-origin hosting. Anyone who can write to the
  hosting could swap the snarkjs that computes **every** contributor's contribution — a meaningful target for a
  trusted-setup ceremony. Closing this requires a runtime hash check at the point of use (§8.2).

## 5. COOP/COEP — REVIEWED — **LAUNCH-BLOCKING CORRECTNESS BUG, not just hardening**

- The Phase 1 benchmark server set `COOP: same-origin` + `COEP: require-corp`, giving
  `crossOriginIsolated === true` (required for SharedArrayBuffer → ffjavascript threading, and a Spectre-hardening
  posture). The headless run confirmed isolation.
- **The production frontend (static export on Firebase Hosting) does NOT yet send these headers.** Without
  `crossOriginIsolated === true`, ffjavascript loses its SharedArrayBuffer **threaded path**. On the 143k circuit
  this is the difference between a contribution that **completes** and one that **fails or degrades badly** —
  worst on exactly the contributors with the least memory/CPU headroom. **This is launch-blocking: the flow does
  not reliably work until the headers land** (proposed diff: §8.1 / `firebase.json`).
- **Consequence for testing:** the **test-ceremony pass (§10.3) MUST run against a COOP/COEP-isolated deploy, or
  it does not count.** An end-to-end run without isolation headers exercises a *degraded* path and tells you
  nothing about the real one.
- **`require-corp` caveat — validate, don't assume:** the strict variant can break cross-origin subresource
  loads and, historically, **OAuth popups**. The GitHub `signInWithPopup` flow opens a cross-origin window and is
  a specific first-live-run validation item. **Documented fallback (do not pre-decide):** if `require-corp`
  breaks the popup, **`COEP: credentialless`** is the looser variant that usually preserves both isolation and
  popup auth. Try `require-corp` first; fall back to `credentialless` only if the popup breaks.

## 6. Verification stays server-side & authoritative — REVIEWED, unchanged

- `verifycontribution` (Cloud Function or EC2) re-downloads the artifacts and re-derives the verdict via snarkjs
  independently of the client; it recomputes the canonical `lastZkeyBlake2bHash` / `transcriptBlake2bHash`.
  **Untouched by Phases 0–4.**
- The browser sends `contributionHash` / `computationTime`, which the backend only existence/`>0`-checks — **not**
  trusted for the soundness decision. The **attestation now publishes the server-authoritative
  `lastZkeyBlake2bHash`** (Phase 3 Option A), closing the divergent-hash issue rather than carrying the client
  value into a public record.

## 7. Client/server compute boundary — REVIEWED

Entropy generation and `zKey.contribute` run **100% client-side in the worker**. **No server-side or CLI compute
path was introduced** anywhere in Phases 0–4. The forbidden shortcut (offloading compute to dodge the memory
ceiling) does not exist in the codebase. Server work is confined to verification and presigned-URL / attestation
issuance.

## 8. Residual risks & recommended mitigations (ranked)

1. **Production COOP/COEP missing — LAUNCH-BLOCKING** (§5) → add headers to `firebase.json`; gate deploy and the
   test-ceremony pass on `crossOriginIsolated === true`. **Proposed diff drafted (§8.1).**
2. **Vendored snarkjs lacks runtime SRI — the real supply-chain seam** (§4) → the worker fetches the bundle,
   verifies SHA-384 against a hardcoded constant, and only then executes it (runtime control at the point of use
   on the contributor's machine). A CI hash-check is **complementary belt-and-suspenders**, not the main control
   (a post-build hosting compromise would slip past CI). **Proposed diff drafted (§8.2).**
3. **`transact84/82/42` unmeasured** (scope) → they do not compile; the browser-only conclusion covers only the
   **buildable subset**. Tracked blocker — see §11.
4. **JS-string entropy can't be zeroed** (inherent) → minimal lifetime + isolation + no persistence already
   applied. Accepted.
5. **firebase v9↔v12 `Functions` cast** (correctness) → runtime-compatible but unproven; validate at first live
   run (§9).

> The two proposed hardening diffs (§8.1 `firebase.json` COOP/COEP, §8.2 worker fetch-and-hash-check) are tracked
> in the project history as propose-only pending review. §8.1 must land **before** the test-ceremony pass is
> meaningful; §8.2 should land before any public deploy that contributors use.

## 9. Integration assumptions — VALIDATE AT FIRST LIVE RUN (explicit, not buried)

These compile clean and will only surface on first contact with a live ceremony:

- `NEXT_PUBLIC_CEREMONY_BUCKET_POSTFIX` and `NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB` set correctly (the CLI reads
  `process.env` forms; the browser needs the `NEXT_PUBLIC_` forms).
- The firebase **v9↔v12 `Functions` cast** behaves at runtime when passed to the actions CF callables and
  `multiPartUploadFromData`.
- Participant doc path `ceremonies/{id}/participants/{uid}` and fields (`status`, `contributionStep`,
  `contributionProgress`, `tempContributionData`) match the live shape.
- Circuit `waitingQueue.completedContributions` present for zkey-index computation.
- The **`onSnapshot`-per-step** state machine reproduces the CLI's transitions (no double-advance, correct circuit
  iteration, correct resume) — behavioral equivalence is unverified.
- **Presigned GET download** against a real bucket — **exercise it in the same session as the live-PUT** (shared
  presigned-URL plumbing + CORS posture; cheap to close both seams together).
- **`signInWithPopup` under cross-origin isolation** (§5) — confirm the GitHub popup completes with the chosen
  COEP value; fall back to `credentialless` if `require-corp` breaks it.

## 10. Runtime closures gating the final judgment

The top-line go/no-go is **HELD** until all three close:

1. **Live-PUT PASS** (`scratchpad/presign-check/live-put.mjs`) — converts the upload leg from wired to verified;
   exercise the **GET** alongside it.
2. **Attestation CF against real GitHub** — set `GIST_BOT_TOKEN` (bot account, `gist`-only), run
   `publishAttestation`, confirm it publishes and returns only `{gistUrl}`.
3. **Full test-ceremony end-to-end pass** — a real browser contribution exercising the whole state machine
   (queue → download → compute → upload → verify → attestation), validating §9. **Must run against a
   COOP/COEP-isolated deploy (§5) or it does not count.**

## 11. Scope caveat for the eventual green light

When the final judgment is reached it must state plainly: **safe to run browser-only for the circuits measured to
fit** (the buildable subset — `anonymityScore` 143k and below cleared the headless compute; the contributor-memory
ceiling is pending the Option B real-hardware run). **`transact84` remains an open blocker** for any ceremony that
includes it — it does not compile, is unmeasured, and its zKey may exceed the browser memory ceiling. The green
light must not over-scope to "the full ceremony."

## 12. Final recommendation — HELD (conditional)

On the **verified surface**, the design is sound: entropy is CSPRNG-generated and isolated in the worker with a
grep-proven boundary; the browser holds no token (Option A) and the bot token is confined to the CF; the supply
chain is pinned and self-hosted; verification stays server-side and authoritative; and **no
client-side-compute-offload path exists**.

**The browser-only contributor flow is provisionally sound on everything reviewable today**, but:
- **NO-GO-until-closed** on the three runtime closures (§10);
- **launch-blocked** on production COOP/COEP (§5) — required for the flow to reliably work and for the
  test-ceremony pass to be meaningful;
- **scoped to the buildable subset** (§11), with `transact84` an explicit open blocker.

On the live-PUT PASS (+ GET) + attestation-CF run + a test-ceremony pass **against an isolated deploy**, and with
the §8.1/§8.2 hardening landed, this converts to a **GO for the measured circuits, with `transact84` an explicit
open blocker** for the full ceremony.

---

*This review is complete on the verified surface and intentionally withholds the final go/no-go. Update §10/§12
once the three runtime closures land.*
