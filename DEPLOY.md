# Deploy Guide — Browser-Based Phase 2 Contributor (VeilNyx)

How to deploy the in-browser contributor flow on the `feat/browser-ceremony` branch: GitHub popup
login → queue → download / compute / upload in a Web Worker → server-verified → server-published
attestation.

> Throughout, `yarn` means the repo's pinned Yarn 4. If `yarn` isn't on your PATH, use
> `node .yarn/releases/yarn-4.15.0.cjs …` or `corepack yarn …`.

---

## 0. Status — what still gates a real ceremony

Per [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md), the top-line **"safe to run browser-only" judgment is
HELD** until the three runtime closures in §E pass, and the conclusion is **scoped to the buildable
circuit subset**.

> **`transact84` / `transact82` / `transact42` do not compile and are unmeasured. Do not include them in
> a browser-only ceremony until they are fixed and benchmarked.** They may exceed the browser memory
> ceiling. The CLI remains the fallback for such circuits.

## A. Prerequisites

- Node **≥ 20** and the repo's pinned Yarn 4.
- Firebase CLI authenticated to the ceremony project.
- The existing ceremony backend config already in place (AWS credentials, `GITHUB_ACCESS_TOKEN` for the
  reputation check, bucket configuration, etc.).
- Check out the branch and install:
  ```
  git checkout feat/browser-ceremony
  yarn install
  ```

## B. One-time setup for the browser flow (new requirements)

### B1. Enable GitHub as a Firebase Auth sign-in provider
The browser uses `signInWithPopup` (not the CLI device flow).
- Firebase Console → Authentication → Sign-in method → **GitHub** → enable.
- Enter a GitHub OAuth App's **Client ID + Client Secret**.
- In that GitHub OAuth App, set the **Authorization callback URL** to
  `https://<project-id>.firebaseapp.com/__/auth/handler`.
- Firebase Console → Authentication → Settings → **Authorized domains** → add your hosting domain(s)
  (e.g. `<project>.web.app` and any custom domain). Popup sign-in fails without this.

### B2. Create the attestation bot + secret
For the `publishAttestation` Cloud Function (server-side gist publishing; the browser never holds a gist
token).
- Create a dedicated **ceremony bot GitHub account**; generate a token with **`gist` scope only**.
- Bind it as a Secret Manager secret:
  ```
  cd packages/backend
  firebase functions:secrets:set GIST_BOT_TOKEN   # paste the gist-only bot token
  ```

### B3. Frontend build-time environment variables
A static export inlines `NEXT_PUBLIC_*` at **build** time — set these before `yarn build`, e.g. in
`packages/frontend/.env.local` (gitignored):
```
NEXT_PUBLIC_FIREBASE_API_KEY=…
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=<project>.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=<project-id>
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=…
NEXT_PUBLIC_FIREBASE_APP_ID=…
NEXT_PUBLIC_CEREMONY_BUCKET_POSTFIX=<same value as backend CONFIG_CEREMONY_BUCKET_POSTFIX>
NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB=<same value as backend CONFIG_STREAM_CHUNK_SIZE_IN_MB, e.g. 50>
```
> The last two **must match the backend's** bucket postfix and chunk size, or download/upload will target
> the wrong bucket / chunking.

## C. Deploy the backend (Cloud Functions)

The new `publishAttestation` CF uses only pre-existing `@p0tion/actions` exports, so **no npm publish of
`@p0tion/actions` is required**.
```
cd packages/backend
yarn build
firebase deploy --only functions --project prod
```
Confirm `publishAttestation` appears in the deployed function list and has `GIST_BOT_TOKEN` bound.

## D. Deploy the frontend (static export + Firebase Hosting with COOP/COEP)

The build is self-contained: it builds `@p0tion/actions` first, verifies the vendored snarkjs hash, then
runs `next build`.
```
cd packages/frontend
# ensure .env.local (B3) is present
yarn deploy            # build:actions -> verify:vendor -> next build -> firebase deploy --only hosting
# or preview first:
yarn deploy:preview
```
`firebase.json` already sets `Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Embedder-Policy: require-corp`, and `Cross-Origin-Resource-Policy: same-origin`.

> **These headers are required, not optional.** Without cross-origin isolation the Web Worker loses its
> SharedArrayBuffer threaded path and contributions fail or degrade badly — worst on low-memory devices.

**Verify isolation right after deploy** (open the deployed site, DevTools console):
```js
crossOriginIsolated   // must be true
```
If it is not `true`, the headers are not being served — fix before proceeding.

## E. Close the three runtime gates (before declaring the ceremony ready)

These convert the HELD judgment to GO. Do them in order.

1. **Live-PUT + GET** against a scratch bucket (shares the ceremony's presigned-URL plumbing and CORS
   posture):
   ```
   AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… AWS_REGION=… TEST_BUCKET=<scratch-bucket> \
     node live-put.mjs
   ```
   Must print `PASS — browser-style PUT returned 200 + readable ETag`. Exercise a presigned **GET** in the
   same session. If the PUT fails on a header/signature mismatch, **stop** — the upload-port assumption is
   broken and must be re-investigated.

2. **Attestation CF against real GitHub** — with `GIST_BOT_TOKEN` set, trigger a `publishAttestation`
   call (via a test contribution or a direct callable invocation). Confirm it publishes a gist and returns
   only `{ gistUrl }`, and that the bot token never appears in the function logs.

3. **Full test-ceremony pass on the isolated deploy** — a real browser contribution end-to-end
   (queue → download → compute → upload → verify → attestation) on a **COOP/COEP-isolated** deploy (§D).

   > A run on a non-isolated deploy exercises a degraded path and **does not count**.

## F. First-live-run validation checklist (under cross-origin isolation)

`require-corp` can break cross-origin machinery — validate all three, most-damaging first:

- **Firestore `onSnapshot` stream works** — the whole state machine depends on the live participant-doc
  subscription (most damaging if it breaks).
- **Functions callables work** — `checkParticipantForCeremony`, `progressToNextContributionStep`,
  `permanentlyStoreCurrentContributionTimeAndHash`, `progressToNextCircuitForContribution`,
  `publishAttestation`.
- **`signInWithPopup` completes** — most likely break point.

**Fallback if the popup breaks:** change the COEP header in `firebase.json` to `"credentialless"`,
redeploy, and re-confirm all three — including that the worker's snarkjs integrity check still passes
(it's same-origin, so it should be unaffected — verify, don't assume).

## G. Optional — publish `@p0tion/actions` + the CLI (only if shipping the CLI entropy fix)

Not needed for the browser ceremony. Only if you want **CLI** users to receive the CSPRNG entropy fix:
```
cd packages/actions && yarn build && yarn npm publish   # publishes 1.3.0 (already bumped on this branch)
# then bump/republish @veilnyx-sdk/phase2cli pinned to @p0tion/actions@^1.3.0
```

---

## Quick reference

| Task | Command |
|---|---|
| Install | `yarn install` |
| Build actions only | `yarn workspace @p0tion/actions build` |
| Build frontend (builds actions first + hash check) | `cd packages/frontend && yarn build` |
| Deploy functions | `cd packages/backend && yarn build && firebase deploy --only functions --project prod` |
| Deploy hosting | `cd packages/frontend && yarn deploy` |
| Preview hosting | `cd packages/frontend && yarn deploy:preview` |
| Set bot secret | `cd packages/backend && firebase functions:secrets:set GIST_BOT_TOKEN` |
| Verify isolation | open deployed site → console → `crossOriginIsolated === true` |

See [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md) for the security posture and the held go/no-go, and
[`FEASIBILITY.md`](./FEASIBILITY.md) for the original analysis.
