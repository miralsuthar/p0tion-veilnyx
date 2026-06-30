# Browser-Only Contributor Flow — Feasibility Report

**Repo:** `p0tion-veilnyx` (a fork of PSE's p0tion) for the VeilNyx Phase 2 trusted setup ceremony
**Question:** Can a participant log in with GitHub and contribute *entirely in the browser*, with no CLI install?
**Method:** Read-only static investigation (no builds, no installs, no state changes).
**Date:** 2026-06-30

---

## TL;DR

A browser-only contributor flow is **architecturally feasible** — verification already runs entirely server-side and would not change, and most of the contributor cycle is HTTP/WASM work that ports to the browser. But it is **gated by one external unknown (the production circuit size vs. the WASM memory ceiling)** and requires several non-trivial rewrites plus **one mandatory security fix (the entropy generator currently uses `Math.random()`)**.

**Recommendation: HYBRID / conditional-GO.** See the final section for ranked blockers.

---

## Architecture overview

Yarn 4.15.0 workspace monorepo (Lerna, Rollup bundler). Root `tsconfig`: `target: ESNext`, `module: ESNext`, `moduleResolution: nodenext`.

| Package | Name | Role | Build target | Node assumption |
|---|---|---|---|---|
| `actions` | `@p0tion/actions` v1.2.8 | SDK / helpers used by CLI + backend | Rollup → `dist/index.mjs` (ESM) + `dist/index.node.js` (CJS). **No browser build.** `engines.node >=20` | **Hard.** `fs`, `https.Agent`, `mime-types`, `@adobe/node-fetch-retry`, `firebase-admin`, AWS SDK (`client-s3/ec2/ssm`), winston `File` transport |
| `backend` | `@p0tion/backend` v1.2.8 | Firebase Cloud Functions | Rollup CJS/ESM, `engines.node 20` | Server-only by design (Firebase Functions). **Stays as-is.** |
| `phase2cli` | `@veilnyx-sdk/phase2cli` v1.0.2 | Interactive CLI (the current contributor entry point) | Rollup, ESM, `bin`, `engines.node >=16.14` | **Hard.** `fs`, `path`, `process.env`, `conf` (token store), `node-disk-info`, clipboard/`open` |
| `frontend` | `@p0tion/frontend` v0.1.0 | **Existing** Next.js 16 / React 19 dashboard | `next build` with **`output: "export"` (static)**, Firebase Hosting | Browser; `firebase` v12 browser SDK, Firestore reads only |

**Dependency graph:** `phase2cli → actions → firebase (client) + AWS SDK + snarkjs`. `backend → actions (helpers) + firebase-admin + AWS SDK`. `frontend` stands alone today — it imports the Firebase **browser** SDK directly and does **not** depend on `actions` or `phase2cli`.

**Key architectural facts for this question:**
- The `frontend` already exists but is a **read-only ceremony dashboard** (lists ceremonies/circuits/contributions from Firestore via the browser SDK). It has **no auth, no entropy, no snarkjs, no contribute logic** — a browser contributor flow would be *added* here.
- Because the frontend is a **static export** (`output: "export"`), there is **no Node server runtime** on the frontend side. Anything the contributor does must run in the browser or call an existing Cloud Function.
- `@p0tion/actions` advertises an ESM entry (`index.mjs`) but is **not browser-safe**: its hot-path storage helpers hard-import `fs`/`https`/`mime-types`/node-fetch, and the build externalizes (does not polyfill) Node builtins. It cannot be dropped into a browser bundle unchanged.

---

## Contribution path — Node-only vs portable

The `contribute` cycle is orchestrated in the **CLI** (`phase2cli/src/lib/utils.ts:handleStartOrResumeContribution`), not in `actions`. Compute + download are implemented CLI-side; only the upload helper and the Cloud-Function callables come from `actions`.

**Call chain (single circuit):**
```
contribute.ts → listenToParticipantDocumentChanges (onSnapshot loop)
  → handleStartOrResumeContribution (orchestrator)
     DOWNLOAD:  generateGetObjectPreSignedUrl (CF) → downloadCeremonyArtifact (fetch + fs.createWriteStream)
     COMPUTE:   handleContributionComputation → snarkjs zKey.contribute(...) → readFile (fs) for transcript hash
                → permanentlyStoreCurrentContributionTimeAndHash (CF)
     UPLOAD:    multiPartUpload → openMultiPartUpload (CF) → getChunksAndPreSignedUrls (fs.createReadStream)
                → generatePreSignedUrlsParts (CF) → uploadParts (fetch PUT Buffer chunks, https.Agent)
                → completeMultiPartUpload (CF) → progressToNextContributionStep (CF)
```

| Function | File | Node-only APIs | Portable? | Notes |
|---|---|---|---|---|
| `contribute` (entry) | phase2cli/commands/contribute.ts | `process.exit/stdout`, `fs.mkdirSync` | no | CLI shell concerns; replaceable |
| `listenToParticipantDocumentChanges` | phase2cli/commands/contribute.ts | (drives Node callees) | partial | `onSnapshot` state machine — logic is portable |
| `handleStartOrResumeContribution` | phase2cli/lib/utils.ts | `process.env.CONFIG_*`, builds fs paths | no | orchestrator; reads env config, drives fs callees |
| `downloadCeremonyArtifact` | phase2cli/lib/utils.ts:364 | `fs.createWriteStream`, Node stream iter of `response.body` | no | **→ browser: same presigned URL + `response.blob()`/`arrayBuffer()`** |
| `generateGetObjectPreSignedUrl` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` only |
| `handleContributionComputation` | phase2cli/lib/utils.ts:437 | `snarkjs zKey.contribute` on **file paths**, winston `File` | no | **→ browser: feed snarkjs in-memory mem objects** |
| `createCustomLoggerForFile` | actions/helpers/utils.ts:328 | winston `transports.File` | no | transcript logger → in-memory sink |
| `readFile` | phase2cli/lib/files.ts:23 | `fs.readFileSync` | no | reads transcript to scrape contribution hash |
| `permanentlyStoreCurrentContributionTimeAndHash` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` |
| `progressToNextContributionStep` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` |
| `multiPartUpload` | actions/helpers/storage.ts:164 | `mime-types`; Buffer via callees | partial | orchestration portable; depends on fs callees |
| `openMultiPartUpload` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` |
| `getChunksAndPreSignedUrls` | actions/helpers/storage.ts:38 | `fs.createReadStream`, Buffer chunks | no | **→ browser: `Blob.slice()`** |
| `generatePreSignedUrlsParts` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` |
| `uploadParts` | actions/helpers/storage.ts:87 | `@adobe/node-fetch-retry`, `https.Agent`, Buffer body + manual `Content-Length` | no | **→ browser: native `fetch` PUT of Blob/ArrayBuffer** |
| `completeMultiPartUpload` | actions/helpers/functions.ts | none | **yes** | `httpsCallable` |
| `estimateParticipantFreeGlobalDiskSpace` | phase2cli/lib/utils.ts:207 | `node-disk-info` | no | disk pre-check — drop in browser |

**Verdict:** Every Cloud-Function callable is already browser-portable (`firebase/functions` `httpsCallable`). The Node-only parts are confined to **local-disk I/O, Node Buffers/streams, and the node-fetch/https.Agent transport** — all of which have direct browser equivalents (`Blob`, `ArrayBuffer`, native `fetch`). No `child_process` and no `os.tmpdir()` temp files in the hot path.

---

## snarkjs + memory verdict

- **Pinned (verified in `yarn.lock`):** `snarkjs@0.7.3` → `ffjavascript@0.2.63` (also `circom_runtime@0.1.24`, `r1csfile@0.0.47`, **`fastfile@0.0.20`**, `blake2b-wasm`). Lockfile carries an SRI checksum for snarkjs.
- **Browser/WASM build:** Yes. snarkjs 0.7.x ships an ESM build and does its field arithmetic in WASM via `ffjavascript`/`wasmcurves`. Its file layer is `fastfile`, which abstracts over **disk paths, in-memory `Uint8Array`/`{type:"mem"}` objects, AND `fetch`-able URLs** — so snarkjs can run a contribution in-browser without touching `fs`.
- **Exact call (`phase2cli/lib/utils.ts:479`):**
  ```ts
  await zKey.contribute(lastZkeyLocalFilePath, nextZkeyLocalFilePath,
                        contributorIdentifier, entropyOrBeacon, transcriptLogger)
  ```
  Today both zKey arguments are **file-path strings**. For the browser these become in-memory `fastfile` mem objects (input fetched as `ArrayBuffer`, output read back as `Uint8Array` for upload). Entropy is passed as a raw string. Finalization uses `zKey.beacon(...)` (server/coordinator side, out of scope for contributors).
- **WASM memory ceiling:** snarkjs runs in a single 32-bit WASM instance bounded by the engine's address space (~2 GB practical, 4 GB hard). zKey working-set scales with circuit size. Empirically, in-browser Phase-2 contributions are comfortable up to **~1M constraints**, get fragile around **~2–4M** (zkey approaching ~1–2 GB), and fail above that — at which point a native/CLI (or, for verification only, a server) path is required. This is set by snarkjs/WASM, **not** by this repo (the code derives `pot` from whatever r1cs it's given, up to PoT power ~66 — effectively no repo-imposed cap).

**Verdict: snarkjs is browser-capable and the call ports cleanly to in-memory buffers — the only open variable is whether the production circuit fits under the WASM ceiling (see Circuit size).**

---

## Storage portability

Both directions are **AWS S3 via presigned URLs issued by Cloud Functions**; the client never holds AWS credentials and never talks to the S3 SDK. Bucket CORS already allows `GET`/`PUT` from `*` and **exposes the `ETag` header** (set in `createBucket`) — exactly what a browser multipart upload needs.

- **Download — near drop-in.** Presigned GET (`generateGetObjectPreSignedUrl`) + `fetch`. Only Node-isms are `fs.createWriteStream` + Node-stream iteration of `response.body`. Browser: hit the **same** URL, `await response.blob()`/`arrayBuffer()`. No CF change.
- **Upload — protocol portable, transport must be rewritten.** S3 multipart: `openMultiPartUpload` → `generatePreSignedUrlsParts` (one presigned PUT per part) → PUT each part → `completeMultiPartUpload` with the `{ETag, PartNumber}` list. All four steps are HTTP-only and work from a browser against the **identical** CFs and presigned URLs. The current implementation, however, sources chunks from `fs.createReadStream` (Buffers) and PUTs them with `@adobe/node-fetch-retry` + a Node `https.Agent` and a manual `Content-Length`. Browser rewrite: slice the in-memory zKey `Blob` with `blob.slice(start,end)`, PUT each slice with native `fetch` (let the browser set `Content-Length`), and read `ETag` from the response (CORS already exposes it). Per-part progress/resume callbacks (`temporaryStoreCurrentContribution…`) are CF calls and stay.

**Verdict:** Download ≈ trivial. Upload reuses the entire backend/presigned-URL flow unchanged but needs its ~80-line chunk-sourcing + PUT transport reimplemented against `Blob`/`ArrayBuffer`/`fetch`. No backend changes required for either.

---

## Auth options

**Current flow (CLI):** GitHub **OAuth Device Flow** via `@octokit/auth-oauth-device` (`auth.ts:116`), scope **`["gist"]`**. The returned GitHub token is wrapped with `GithubAuthProvider.credential(token)` and exchanged for a Firebase session via `signInWithCredential` (`actions/helpers/authentication.ts`). The token is stored **in plaintext** via `conf` at `~/.config/@p0tion/phase2cli-nodejs/config.json` (no OS keychain).

- **Why `gist`:** after contributing, the CLI publishes a **public attestation Gist** under the user's account (`publishGist` → `POST /gists` with the user token, `utils.ts:271`). That write is the sole reason for the scope.
- **Backend anti-sybil (unchanged by browser move):** `registerAuthUser` runs `githubReputation` on sign-up, keyed on `providerData[0].providerId === "github.com"` and the GitHub `uid`, using the **backend's own** `GITHUB_ACCESS_TOKEN` (not the user's). Thresholds: followers ≥1, following ≥5, public repos ≥2, account age ≥ ~30 days. Fails → the Firebase user is deleted. **This depends on a linked `github.com` provider identity, not on the device flow.**

**Browser replacement — recommended: Firebase `GithubAuthProvider` + `signInWithPopup`.**
- `provider.addScope("gist")`, then `signInWithPopup(auth, provider)`. The backend reputation check works **unchanged** (same provider identity, same server token).
- Caveat: Firebase returns the GitHub access token **only once**, via `GithubAuthProvider.credentialFromResult(result).accessToken`, and does **not** persist it across reloads (unlike the CLI's `conf` file). To keep client-side Gist publishing, capture that token and hold it **in memory for the session only**.
- Authorization-code + PKCE is *also* possible but strictly more work (you'd still convert to a Firebase credential, and pure-browser GitHub PKCE needs a token-exchange proxy). Not recommended over popup.
- **Better option:** move Gist creation into a Cloud Function so the browser login can request **basic identity only and drop the `gist` scope** entirely. This is a behavioral change but materially reduces client-side token risk.

---

## Backend / verification — what must stay server-side

**Cloud Functions** (all `https.onCall` unless noted): user (`registerAuthUser` blocking trigger, `processSignUpWithCustomClaims`); ceremony (`setupCeremony`, `start/stopCeremony`, `initEmptyWaitingQueueForCircuit`, `finalizeCeremony`); participant (`checkParticipantForCeremony`, `progressToNextCircuitForContribution`, `progressToNextContributionStep`, `permanentlyStoreCurrentContributionTimeAndHash`, `temporaryStoreCurrentContribution{MultiPartUploadId,UploadedChunkData}`, `checkAndPrepareCoordinatorForFinalization`); circuit (`coordinateCeremonyParticipant` trigger, **`verifycontribution`**, `refreshParticipantAfterContributionVerification` trigger, `finalizeCircuit`); storage (presigned-URL set); plus bandada/siwe/timeout helpers.

**Verification runs entirely server-side and is unaffected by a browser contributor.** `verifycontribution` (Functions v2, **32 GiB / 8 CPU / 3600 s**) supports two mechanisms, chosen per circuit by `verification.cfOrVm`:
1. **Cloud Function in-process:** downloads PoT + genesis zKey + the contributor's last zKey from S3 and runs `snarkjs zKey.verifyFromInit(...)`; verdict is snarkjs's boolean.
2. **EC2 VM via SSM:** starts an instance, runs `snarkjs zkvi …`, and decides validity by matching `"ZKey Ok!"` in the uploaded transcript.

Either way the server **re-downloads the actual uploaded artifacts and re-derives the verdict independently of any client claim**, and recomputes the canonical `lastZkeyBlake2bHash` and `transcriptBlake2bHash` itself. Moving the contributor to a browser changes none of this.

**What the backend implicitly trusts (client-reported, never re-derived) — both cosmetic, neither affects the validity verdict:**
- `contributionHash` — scraped by the client from its own local transcript, stored on the participant doc, and only existence-checked (`!!contribution.hash`); it is **never compared** to the server's authoritative `lastZkeyBlake2bHash`. A divergent unverified copy, but not security-bearing.
- `contributionComputationTime` — client wall-clock time; only `>0`-checked and folded into displayed timing averages.

**Conclusion:** The trust boundary is already correct for a browser contributor — the server independently verifies the cryptography. (Optional hardening: have the backend reconcile the participant-doc `contributionHash` against its own computed hash to remove the divergent trusted field.)

---

## Circuit size verdict — **decisive, and currently indeterminate**

A full-repo search found **only upstream p0tion test/benchmark fixtures** — no VeilNyx production circuit:

| Artifact | Size | Constraints | Type |
|---|---|---|---|
| `circuits/multiply.r1cs` (+ copy in `phase2cli/`) | 264 B | 1 | Trivial smoke-test |
| `packages/phase2cli/circuit.r1cs` / `.wasm` | 12.6 MB / 4.2 MB | **82,682** (PoT 2^17) | Upstream p0tion **benchmark** fixture — referenced **only in unit tests**, not by any setup/CLI flow |
| `packages/phase2cli/public/mini-semaphore.zkey` / `.wasm` | 391 KB / 1.2 MB | — | Sample proof artifact |
| `packages/actions/test/data/artifacts/*.zkey`, `circuit.r1cs`, `powersOfTau28_hez_final_02.ptau` | KB-range | 1 / 2^2 ptau | Unit-test fixtures |
| `packages/actions/test/data/artifacts/ceremonySetup.json` | — | — | Example **"Test dev 2 ceremony"** config (upstream test data) |

There is **no production `.zkey`/`.ptau`, no production `.r1cs`, and no documentation, env file, or setup config naming the real VeilNyx circuit's constraint count or expected zKey size.** The only VeilNyx-specific change in the entire repo is the npm scope rename (`@veilnyx-sdk/phase2cli`); all circuits, configs, and docs are generic upstream p0tion. The code is size-agnostic (derives `pot` from whatever r1cs is supplied). The bundled 82,682-constraint benchmark has **no connection to the real VeilNyx circuit** and must not be used for browser-memory sizing.

**Therefore the decisive number — the production circuit's constraint count / zKey size — is external to this repo and must be supplied from the actual circom build.** Mapping it against the WASM ceiling from the snarkjs section:

| Production circuit size | In-browser zKey contribution | Verdict |
|---|---|---|
| ≲ ~1M constraints (zkey ≲ few hundred MB) | Comfortable on most desktops | **Browser-only viable** |
| ~1–3M constraints (zkey ~0.5–1.5 GB) | Fragile; fails on low-RAM/mobile; needs tuning | **Hybrid** (browser for small circuits, CLI fallback for large / weak devices) |
| ≳ ~3–4M constraints (zkey ≳ ~2 GB) | Exceeds WASM address space | **Not viable in browser** — CLI/native required |

Until VeilNyx's real circuit dimensions are provided, the honest verdict is **conditional**.

---

## Security implications

1. **Entropy and the contribution computation MUST remain 100% client-side. Offloading the heavy `zKey.contribute` compute to a server to dodge browser memory limits is FORBIDDEN — not a fallback option.** The ceremony's security rests on the 1-of-N honesty assumption: each contributor mixes in secret randomness and destroys it locally. If a server performs the computation, that server sees (or could see) the toxic waste for that contribution, collapsing N independent secrets toward a single trusted party and silently breaking the guarantee. The correct response to a circuit that exceeds the WASM ceiling is **"use the CLI for that circuit,"** never "compute it on our backend." Server-side work must stay limited to *verification* (which re-derives a public verdict from public artifacts) and presigned-URL issuance.

2. **The current entropy generator is cryptographically broken and must be replaced before any browser launch.** `actions/helpers/utils.ts:131`:
   ```ts
   export const autoGenerateEntropy = () => new Uint8Array(256).map(() => Math.random() * 256).toString()
   ```
   `Math.random()` is **not a CSPRNG** — it is predictable and seedable, so auto-generated toxic waste is guessable. The code's own comment flags it (`@todo … too naive`). In a browser this **must** use `crypto.getRandomValues(new Uint8Array(...))`; in Node, `node:crypto.randomBytes`. This is independent of the browser migration but becomes more dangerous at scale if a one-click web UI makes "auto-generate" the default path. No grep hit shows raw entropy being persisted or logged today (the prompt is password-masked; the transcript stores only a static header), but note the CLI's `--entropy` option lands in shell history — a browser UI should offer **only** CSPRNG generation (optionally augmented by user input) and never echo, store (no `localStorage`/`IndexedDB`/disk), or transmit it.

3. **Token / Gist-scope handling.** A browser flow surfaces a `gist`-scoped GitHub OAuth token client-side (`credentialFromResult`). Keep it **in memory for the session only** — never `localStorage`/`IndexedDB`/cookies. Prefer **removing the `gist` scope from the browser login** and moving Gist publication into a Cloud Function, so the user-facing token carries minimal scope. Do not persist the Firebase/GitHub tokens to durable browser storage.

4. **snarkjs supply-chain pinning.** Upstream p0tion is effectively **unmaintained**, so this fork owns its dependency hygiene. `snarkjs@0.7.3`/`ffjavascript@0.2.63` are exact-pinned with a lockfile SRI checksum today — preserve that. For a browser bundle specifically: **self-host the snarkjs/ffjavascript WASM and JS** (do not load from a third-party CDN), pin the exact bundle with Subresource Integrity, and review upgrades deliberately. A compromised snarkjs in the browser could exfiltrate the toxic waste before it is destroyed — the single highest-value supply-chain target in the whole flow.

---

## Final recommendation: **HYBRID (conditional GO)**

The contributor flow can move to the browser: verification is already server-side and unchanged, the storage protocol and snarkjs both run in-browser, and the existing static Next.js frontend is the natural host. But a clean "browser-only, no CLI ever" claim cannot be made today, primarily because the production circuit size is unknown and the auto-entropy path is currently insecure. Build the browser flow, **keep the CLI as the fallback for oversized circuits / low-memory devices**, and gate the "browser-only" claim on the circuit-size measurement.

**Blockers, ranked:**

1. **Circuit size is unknown (decisive).** Obtain the real VeilNyx r1cs/zKey size and test an actual in-browser `zKey.contribute` on it across target devices. If ≳2 GB zkey → browser-only is off the table for that circuit; hybrid with CLI fallback is mandatory.
2. **Insecure entropy (mandatory fix, blocks launch).** Replace `Math.random()` with `crypto.getRandomValues` / `randomBytes`; make CSPRNG the only auto path in the UI. Fix regardless of the browser decision.
3. **Make `@p0tion/actions` storage browser-safe.** Reimplement download (`fs.createWriteStream` → `Blob`) and upload (`fs.createReadStream`/Buffer/`https.Agent` → `Blob.slice` + native `fetch`) against the existing presigned URLs. Provide a browser entry that excludes `firebase-admin`/AWS SDK/winston-File.
4. **Feed snarkjs in-memory buffers.** Swap file-path arguments for `fastfile` mem objects; replace the winston `File` transcript logger with an in-memory sink, then scrape the hash from it.
5. **Swap auth to `signInWithPopup`** with `addScope("gist")` (or drop `gist` and move Gist publishing server-side). Backend reputation check needs no change.
6. **Supply-chain hardening for the browser bundle.** Self-host + SRI-pin snarkjs/ffjavascript WASM; never CDN-load the crypto.
7. **(Optional) reconcile the trusted `contributionHash`** on the backend against its own computed hash to eliminate the one divergent client-reported security-adjacent value.

**Forbidden, to be explicit:** moving entropy generation or the `zKey.contribute` computation server-side to work around browser memory limits. That breaks the ceremony's 1-of-N honesty guarantee and is never an acceptable engineering shortcut.
