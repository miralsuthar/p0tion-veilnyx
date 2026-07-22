# Security Review — Browser-Based Phase 2 Contributor (Veilnyx)

**Branch:** `feat/browser-ceremony` · **Status:** verified end-to-end on a real ceremony — **GO for the
buildable circuits** (see §12; `transact84` remains an open scope blocker).
**Reviewed:** Phases 0–4 (entropy fix, browser-safe `@p0tion/actions`, browser GitHub auth + server-side
attestation, the in-browser contributor flow).

---

## 0. Update (2026-07-02) — proven end-to-end; two findings corrected

A full browser-only contribution was completed and **verified server-side** on a live test ceremony
(`transact21`, and the flow also exercised on `transact44`): GitHub popup login → queue/resume →
in-browser download → worker compute (entropy isolated) → upload → `verifycontribution` (valid) → `DONE`
→ **attestation gist published by the ceremony bot**. This closes the runtime gates in §10. Two things
below were corrected by what we learned:

1. **COOP/COEP is NOT required (was wrongly called launch-blocking in §5).** `ffjavascript@0.2.63`
   multithreads via a **postMessage worker pool** (`navigator.hardwareConcurrency`, capped 64) with
   **no `SharedArrayBuffer`**. Verified empirically: it ran at **8 threads with `crossOriginIsolated=false`**,
   same speed as isolated. The COOP/COEP headers were **removed** from `firebase.json` because they are
   unnecessary for threading and `require-corp` risked breaking the cross-origin S3 fetch and the GitHub
   sign-in popup. See the corrected §5.
2. **The client must invoke `verifycontribution`.** It is a callable V2 function that does not run on
   its own; the browser now calls it at the VERIFYING step (as the CLI does), via
   `NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION`. Server-side verification itself is unchanged and
   authoritative.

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

## 5. COOP/COEP — CORRECTED — **not required; headers removed**

> This section originally claimed COOP/COEP was a launch-blocking requirement (for SharedArrayBuffer).
> That was **wrong for the pinned stack** and is corrected here.

- **`ffjavascript@0.2.63` does not use `SharedArrayBuffer`.** Its multithreading is a **postMessage
  worker pool**: `buildThreadManager` spawns `navigator.hardwareConcurrency` workers (capped at 64),
  each with its **own** `WebAssembly.Memory`, exchanging data by message-passing. Verified in the
  bundled source and empirically.
- **Cross-origin isolation is therefore NOT needed for multithreading.** The benchmark and the real
  run both threaded at **8 workers (`tm.concurrency=8`)** with `crossOriginIsolated=false`, at the same
  speed as with isolation on.
- **The COOP/COEP headers were removed from `firebase.json`.** They provide no threading benefit here,
  and `COEP: require-corp` (and `COOP: same-origin`) risk **breaking the cross-origin S3 download/upload
  and the GitHub `signInWithPopup`** — which is exactly what stalled the deployed compute before removal.
  Removing them made the real end-to-end contribution succeed.
- **Residual (minor):** dropping COOP/COEP forgoes the Spectre-hardening posture and
  `performance.measureUserAgentSpecificMemory()` (only used in the benchmark). Neither is needed for the
  contributor flow. If a future dependency upgrade reintroduces a `SharedArrayBuffer` code path, revisit
  isolation then — and if so, prefer `COEP: credentialless` (preserves popup auth) over `require-corp`.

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

1. **`transact84/82/42` unmeasured** (scope) → they do not compile in the checkout; the browser-only
   conclusion covers only the **buildable subset** (`transact21`/`22`/`23`/`44`, `register`, `treeUpdate`,
   `anonymityScore`). Tracked blocker — see §11. **This is now the top residual.**
2. **Vendored snarkjs runtime integrity** (§4) → the worker fetches the bundle, verifies SHA-384 against a
   hardcoded constant, and only then executes it (runtime control at the point of use). A CI hash-check
   is complementary. **Applied.**
3. **Contributor-memory ceiling on low-end devices** (scope) → the real run was on a capable desktop
   (8 cores/16 GB); a low-RAM/mobile contributor on a larger circuit is untested. Larger circuits may
   need the CLI fallback on constrained hardware.
4. **JS-string entropy can't be zeroed** (inherent) → minimal lifetime + worker isolation + no
   persistence. Accepted.
5. **Verbose diagnostic logging** → the `[contribute]/[worker]/[storage]` logs are chatty; gate them
   behind a debug flag before a public launch (they contain no secrets, but are noisy).

> COOP/COEP: **resolved by removal** (see §5) — not a residual. Runtime integrity check (§8.2) and the
> COOP/COEP change are both applied on `feat/browser-ceremony`.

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

## 10. Runtime closures — **CLOSED** (2026-07-02)

All three gates are met by a real end-to-end run against the live backend:

1. **Upload/download against real S3 — CLOSED.** A real contribution downloaded the genesis zKey and
   uploaded a valid contributed zKey (multipart, presigned PUT) that then **passed server verification**
   — so the upload port (including ETag/CORS and multipart completion) works for the buildable circuits.
2. **Attestation against real GitHub — CLOSED.** `publishAttestation` published a gist under the ceremony
   bot account and the browser received the URL (no gist token in the browser).
3. **Full test-ceremony end-to-end pass — CLOSED.** A browser contribution ran queue/resume → download →
   worker compute → upload → `verifycontribution` (`ZKey Ok!`, valid) → `DONE` → attestation.

> Caveat: this was run **locally against the real backend** (`next dev`, which serves without COOP/COEP —
> the same header posture as the now-deployed config). A run on the **deployed hosting URL** is still
> recommended to confirm the GitHub popup on the deployed domain (add the deployed domain to Firebase
> Authorized Domains and the OAuth App callback), but it exercises the identical backend and code path.

## 11. Scope caveat for the eventual green light

When the final judgment is reached it must state plainly: **safe to run browser-only for the circuits measured to
fit** (the buildable subset — `anonymityScore` 143k and below cleared the headless compute; the contributor-memory
ceiling is pending the Option B real-hardware run). **`transact84` remains an open blocker** for any ceremony that
includes it — it does not compile, is unmeasured, and its zKey may exceed the browser memory ceiling. The green
light must not over-scope to "the full ceremony."

## 12. Final recommendation — **GO for the buildable circuits** (`transact84` still open)

The design is sound and now **proven end-to-end**: entropy is CSPRNG-generated and isolated in the worker
with a grep-proven boundary; the browser holds no token (Option A) and the bot token is confined to the CF;
snarkjs is pinned, self-hosted, and runtime-hash-verified; verification stays server-side and authoritative;
and **no client-side-compute-offload path exists**. A real contribution completed and was verified valid,
with the attestation published server-side.

**GO to run the browser-only contributor flow for the buildable circuits**, with these standing conditions:
- **`transact84`/`82`/`42` are an open blocker** (§11) — they do not compile and are unmeasured. Do **not**
  include them in a browser-only ceremony until they compile and are benchmarked; may exceed the browser
  memory ceiling → CLI fallback.
- **Low-end/mobile hardware on larger circuits is untested** (§8.3) — the CLI remains the fallback.
- **Confirm on the deployed hosting URL** (popup on the deployed domain) before public launch — the code
  path and backend are identical to the verified local run.
- **Gate the verbose logging** behind a debug flag before public launch (§8.5).

The forbidden shortcut was never taken: entropy generation and `zKey.contribute` run 100% client-side; no
server-side compute path exists.

---

*Runtime gates (§10) closed by a real end-to-end contribution on 2026-07-02. Final judgment: GO for the
buildable subset; `transact84` remains the open scope blocker for the full ceremony.*
