# Deploy Guide — Browser-Based Phase 2 Contributor (Veilnyx)

How to deploy the in-browser contributor flow on the `feat/browser-ceremony` branch: GitHub popup
login → queue → download / compute / upload in a Web Worker → server-verified → server-published
attestation.

> Throughout, `yarn` means the repo's pinned Yarn 4. If `yarn` isn't on your PATH, use
> `node .yarn/releases/yarn-4.15.0.cjs …` or `corepack yarn …`.

---

## 0. Status

Per [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md), the browser-only flow is **verified end-to-end** on a
live test ceremony (download → worker compute → upload → server verification → attestation) and is a
**GO for the buildable circuits**.

> **`transact84` / `transact82` / `transact42` do not compile and are unmeasured. Do not include them in
> a browser-only ceremony until they are fixed and benchmarked.** They may exceed the browser memory
> ceiling. The CLI remains the fallback for such circuits, and for low-memory/mobile hardware on larger
> circuits.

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
NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION=<verifycontribution V2 function URL, e.g. https://verifycontribution-XXXX-ew.a.run.app>
NEXT_PUBLIC_FIREBASE_CF_URL_RELEASE_CONTRIBUTOR=<releaseContributorOnLeave HTTP function URL, e.g. https://releasecontributoronleave-XXXX-ew.a.run.app>
```
> `NEXT_PUBLIC_CEREMONY_BUCKET_POSTFIX` and `NEXT_PUBLIC_STREAM_CHUNK_SIZE_IN_MB` **must match the
> backend's** values, or download/upload targets the wrong bucket / chunking.
> `NEXT_PUBLIC_FIREBASE_CF_URL_VERIFY_CONTRIBUTION` is the **direct URL of the `verifycontribution` V2
> function** (the client must invoke it, as the CLI does). Find it in Firebase Console → Functions →
> `verifycontribution` (the `…run.app` URL), or `firebase functions:list`.
> `NEXT_PUBLIC_FIREBASE_CF_URL_RELEASE_CONTRIBUTOR` is the **direct URL of the `releaseContributorOnLeave`
> HTTP function** — the target of the tab-close leave beacon (graceful slot release). Find it the same way.
> **Optional**: if unset, graceful release is disabled and the liveness heartbeat window is the only backstop.

## C. Deploy the backend (Cloud Functions)

The new `publishAttestation` CF uses only pre-existing `@p0tion/actions` exports, so **no npm publish of
`@p0tion/actions` is required**.
```
cd packages/backend
yarn build
firebase deploy --only functions --project prod
```
Confirm `publishAttestation` appears in the deployed function list and has `GIST_BOT_TOKEN` bound.

## D. Deploy the frontend (static export + Firebase Hosting)

The build is self-contained: it builds `@p0tion/actions` first, verifies the vendored snarkjs hash, then
runs `next build`.
```
cd packages/frontend
# ensure .env.local (B3) is present
yarn deploy            # build:actions -> verify:vendor -> next build -> firebase deploy --only hosting
# or preview first:
yarn deploy:preview
```

> **No COOP/COEP headers needed.** `ffjavascript@0.2.63` multithreads via a postMessage worker pool (no
> `SharedArrayBuffer`), so cross-origin isolation is **not** required — verified running at 8 threads with
> `crossOriginIsolated=false`. The COOP/COEP headers were **removed** from `firebase.json` because they
> provide no benefit here and `require-corp` risks breaking the cross-origin S3 download/upload and the
> GitHub sign-in popup. Do **not** re-add them unless a future dependency reintroduces a SharedArrayBuffer
> path (and if so, prefer `COEP: credentialless`). See `SECURITY_REVIEW.md` §5.

**After deploy, confirm the GitHub popup works on the deployed domain** — add the deployed domain to
Firebase → Authentication → Authorized domains, and to the GitHub OAuth App's callback if you use a custom
domain (§B1).

## E. Runtime gates — CLOSED

All three were closed by a real end-to-end contribution (2026-07-02), verified valid server-side:

1. **Upload/download against real S3 — CLOSED.** A real contribution uploaded a valid zKey (multipart,
   presigned PUT) that then passed server verification, so the upload port (ETag/CORS, multipart
   completion) works for the buildable circuits.
2. **Attestation against real GitHub — CLOSED.** `publishAttestation` published a gist under the ceremony
   bot and returned only the URL; no gist token in the browser.
3. **Full test-ceremony pass — CLOSED.** Browser contribution ran queue/resume → download → compute →
   upload → `verifycontribution` (`ZKey Ok!`) → `DONE` → attestation.

> Run so far was **local against the real backend** (`next dev`). Do one run on the **deployed hosting
> URL** to confirm the popup on the deployed domain — same backend and code path.

## F. Deploy-URL validation checklist

After deploying to hosting, confirm on the deployed URL:

- **`signInWithPopup` completes** on the deployed domain (the domain is in Firebase → Authentication →
  Authorized domains; the OAuth App callback is `https://<project>.firebaseapp.com/__/auth/handler`).
- **Firestore `onSnapshot` stream and Functions callables work** (`checkParticipantForCeremony`,
  `progressToNextContributionStep`, `permanentlyStoreCurrentContributionTimeAndHash`,
  `progressToNextCircuitForContribution`, `verifycontribution`, `publishAttestation`).
- **A full contribution completes** end-to-end on the deployed URL (it did locally; this just confirms
  the hosted domain).
- **Parallel ranged download is engaged** (optional perf): the artifact bucket's CORS must allow the
  `Range` request header and **expose the `Content-Range` response header**, or the browser can't read the
  object size and the download transparently falls back to a single (correct but non-parallel) GET. Confirm
  via the `[storage] download: complete (parallel ranges)` console log; `single GET fallback` means CORS
  isn't exposing `Content-Range`.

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
| Confirm worker threads (debug) | contribute → console → `[worker] contribute: done … tm.concurrency=N` |

See [`SECURITY_REVIEW.md`](./SECURITY_REVIEW.md) for the security posture and the (now GO) judgment, and
[`FEASIBILITY.md`](./FEASIBILITY.md) for the original analysis.
