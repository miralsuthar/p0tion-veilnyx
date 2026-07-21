<p align="center">
    <h1 align="center">p0tion — VeilNyx Trusted Setup Ceremony</h1>
</p>

<p align="center">
    <a href="/LICENSE">
        <img alt="License" src="https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square">
    </a>
</p>

---

Anyone can contribute fresh randomness from their browser or the CLI. The system coordinates the queue, stores the proving keys, verifies every contribution server-side, and publishes everything needed to check the result independently.

> **The one thing to remember about a trusted setup:** it is secure as long as **at least one** participant was honest and destroyed their secret randomness. You do not have to trust the organizers, the other contributors, or the website — you only have to trust *yourself*, or anyone else who contributed honestly.

---

## Contents

- [What this is](#what-this-is)
- [How it works](#how-it-works)
- [The circuits](#the-circuits)
- [Contributing to the ceremony](#contributing-to-the-ceremony)
- [Architecture](#architecture)
- [Running your own deployment](#running-your-own-deployment)
- [Trust model and guarantees](#trust-model-and-guarantees)
- [License](#license)

---

## What this is

VeilNyx uses Groth16 zk-SNARKs. Groth16 needs a **circuit-specific proving key** (a `.zkey`), and generating that key involves secret randomness (often called *toxic waste*). If a single party generated the key alone and kept that randomness, they could forge proofs.

A **Phase 2 trusted setup ceremony** removes that risk by having many independent people each fold their own secret randomness into the key, one after another, and then destroy it. The final key is safe unless **every single** contributor colluded or was compromised. One honest contributor is enough.

This toolkit runs that ceremony with both a **browser-based UI** and a **CLI**:

- **Your randomness never leaves your device.** The contribution is computed in a WebAssembly worker in your browser (or natively via the CLI). Only the transformed proving key is uploaded — the secret is zeroed from memory immediately and never written to disk or sent to the coordinator.
- **Every contribution is verified** server-side by Firebase Cloud Functions (or an EC2 VM for large circuits) before it is accepted.
- **The result is publicly checkable.** The final proving keys, verification keys, and a full transcript are published so anyone can reproduce the checks with standard tooling (`snarkjs`).

---

## How it works

```
                    ┌───────────────────────────────────────────────┐
   Genesis zkey ───>│  contribution 1 > contribution 2 > … > N      │──> Final zkey
   (from Phase 1    │  (each contributor folds in secret entropy,    │   (+ vkey,
    ptau + r1cs)    │   server verifies, hash recorded in a chain)  │    transcript)
                    └───────────────────────────────────────────────┘
```

1. **Genesis.** The coordinator runs the Phase 1 → Phase 2 transition, producing a *genesis* `.zkey` per circuit from the circuit's `.r1cs` and a Perpetual Powers of Tau (`.ptau`) file. The genesis is stored on S3 and its hash is recorded.

2. **Contributions.** Each contributor downloads the current `.zkey`, folds in randomness derived from their own device (browser CSPRNG or Node `crypto.randomBytes`), and uploads the result. The server re-downloads the artifacts and independently verifies the new key via `snarkjs zKey.verifyFromInit(...)`, recording the contribution's hash in a running chain.

3. **Finalization.** When the ceremony ends, the coordinator finalizes each circuit — exporting the **verification key** and **final proving key**, plus a transcript of the entire ceremony. The server re-verifies the whole chain from the pinned genesis before exporting.

---

## The circuits

The ceremony covers VeilNyx's Groth16 circuits. Contributors contribute to each circuit in the ceremony sequentially. Larger circuits have more constraints and take longer.

The exact circuit list and constraint counts are configured per ceremony by the coordinator. Circuit sizes range from small (a few thousand constraints) to large (hundreds of thousands), with contribution times scaling accordingly.

---

## Contributing to the ceremony

### Requirements

- A **desktop browser** (the contribution runs a heavy WASM computation) — or **Node.js 20+** for the CLI.
- A **GitHub account** — sign-in is required to prevent spam and to give each participant a place in the queue. Your account must meet minimum reputation criteria (account age) to prevent sybil attacks.

### What happens, step by step

1. **Sign in with GitHub.** On the ceremony page, click Sign in with GitHub. A popup asks you to authorize sign-in — identity only. No install, no terminal.

2. **Join the queue.** Each circuit processes one contributor at a time. The page shows your position in the waiting queue. When it's your turn, your browser begins automatically.

3. **Your browser contributes.** For each circuit it automatically:
   - **Downloads** the latest zKey from the previous contributor
   - **Computes** your contribution — generates fresh randomness via `crypto.getRandomValues` and mixes it into the zKey inside a Web Worker. Your randomness never leaves your machine.
   - **Uploads** your new contribution to storage

4. **Server verifies.** After upload, a Cloud Function independently re-downloads the artifacts and runs `snarkjs` verification. Your contribution is accepted only if it passes.

5. **Get your attestation.** Once verified, a public attestation is published as a GitHub Gist by the ceremony bot, recording the verified contribution hashes. You can share it on X/Twitter.

### What happens to your secret randomness

Your secret entropy is generated in memory (browser: `crypto.getRandomValues`; CLI: `crypto.randomBytes`), used to transform the keys, and then **immediately zeroed**. It is never written to disk and never transmitted to the coordinator — only the resulting proving key (which reveals nothing about your secret) is uploaded.

### How long it takes

Plan for it to take a while — this is normal and expected. For each circuit your device downloads the current proving key, computes your contribution, and uploads the result. Total time is dominated by your CPU and connection speed. There is nothing to babysit: keep the tab open and let it finish.

### Contributing via the CLI

The browser flow is the recommended path. If you are on a low-memory device, or contributing to a very large circuit that exceeds your browser's available memory, you can use the command-line tool:

```bash
npm install -g @veilnyx-sdk/phase2cli
phase2cli auth
phase2cli contribute
```

The CLI streams computation through your filesystem and supports **resuming** — if your process crashes during download, compute, or upload, re-run `phase2cli contribute` to pick up from the last completed step.

---

## Architecture

This is a Yarn 4 monorepo with four packages:

| Package | Description |
|---|---|
| [`@p0tion/actions`](./packages/actions) | Core library — ceremony lifecycle helpers, S3 storage (presigned URLs), contribution verification, and Firebase callable wrappers |
| [`@p0tion/backend`](./packages/backend) | Firebase Cloud Functions — user registration (GitHub reputation check), queue coordination, contribution verification (`verifycontribution`), attestation publishing, and presigned-URL issuance |
| [`@p0tion/frontend`](./packages/frontend) | Next.js web app — browser-based ceremony participation with in-browser `snarkjs` via Web Workers, GitHub popup auth, and real-time queue/progress UI |
| [`@veilnyx-sdk/phase2cli`](./packages/phase2cli) | Interactive CLI — terminal-based contribution with GitHub Device Flow auth, filesystem-based computation, and resume support |

### How the pieces fit together

- **Storage:** All ceremony artifacts (`.zkey` files) live on **AWS S3**. The client never holds AWS credentials — it receives presigned URLs from Cloud Functions for both downloads and multipart uploads.
- **Auth:** GitHub OAuth (popup in browser, Device Flow in CLI) → Firebase Authentication. The backend runs a reputation check on sign-up (minimum followers, repos, account age).
- **Verification:** Runs entirely server-side in a Cloud Function (or EC2 for large circuits). The server re-downloads the uploaded artifacts and independently re-derives the verdict via `snarkjs`. The client's self-reported hash is never trusted for the soundness decision.
- **Attestation:** Published server-side by a bot using a confined token. The browser never holds a write-scoped GitHub token.
- **snarkjs:** Pinned at `0.7.3`, self-hosted in the frontend (`public/vendor/`), and runtime-hash-verified (SHA-384) before execution. No CDN dependency.

---

## Running your own deployment

### Prerequisites

- **Node.js** >= 20
- **Yarn** v4 (included via `corepack`)
- **Java JDK** >= 11 (required by the Firebase Emulator for local testing)
- A **Firebase** project on the Blaze plan (for Cloud Functions)
- An **AWS** account (S3 for artifact storage)
- A **GitHub OAuth App**

### 1. Install

```bash
git clone https://github.com/veilnyx/p0tion.git
cd p0tion && yarn
```

### 2. Build

```bash
yarn build
```

### 3. Configure environment

Each package has a template — copy it to `.env` and fill in your values:

```bash
cp packages/actions/.env.default packages/actions/.env
cp packages/backend/.default.env packages/backend/.env
cp packages/phase2cli/.env.default packages/phase2cli/.env
```

For the frontend, create a `.env.local` with your `NEXT_PUBLIC_FIREBASE_*` variables.

You will also need a Firebase service account key at `packages/backend/serviceAccountKey.json`. See the [Firebase docs](https://firebase.google.com/docs/admin/setup#set-up-project-and-service-account).

### 4. Deploy Firebase

Update `packages/backend/.firebaserc` with your Firebase project IDs, then:

```bash
cd packages/backend && yarn firebase:deploy
```

### 5. Run locally

Start the Firebase Emulator and run tests:

```bash
yarn test
```

Start the frontend in development:

```bash
cd packages/frontend && yarn dev
```

### Linting and formatting

```bash
yarn lint          # ESLint
yarn lint:fix      # auto-fix
yarn prettier      # check formatting
yarn prettier:fix  # auto-format
```

---

## Trust model and guarantees

- **1-of-N honesty.** The final keys are secure if at least one contributor was honest and destroyed their randomness. Contributions are computed client-side and the secret is never uploaded.
- **Server-side verification of every contribution.** The backend re-downloads artifacts and independently runs `snarkjs` verification — it never trusts client-reported results for the soundness decision.
- **No server-side compute.** Entropy generation and `zKey.contribute` run 100% client-side (browser Web Worker or CLI). No server-side compute path exists. This is by design — offloading the computation would break the 1-of-N honesty guarantee.
- **Supply-chain pinning.** `snarkjs@0.7.3` is exact-pinned, self-hosted, and runtime-hash-verified (SHA-384). No CDN loading.
- **CSPRNG entropy.** Auto-generated entropy uses `crypto.getRandomValues` (browser) or `crypto.randomBytes` (Node) — never `Math.random()`.
- **Minimal token exposure.** The browser holds no write-scoped GitHub token. Attestation publishing uses a confined bot token in the Cloud Function, never exposed to the client.

---

## License

Released under the [MIT License](./LICENSE).
