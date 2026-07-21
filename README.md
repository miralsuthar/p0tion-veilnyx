<p align="center">
    <h1 align="center">
     p0tion
    </h1>
    <p align="center">
        Groth16 Phase 2 Trusted Setup Ceremony Toolkit
    </p>
</p>

<p align="center">
    <a href="/LICENSE">
        <img alt="License" src="https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square">
    </a>
</p>

---

p0tion is an end-to-end toolkit for running **Groth16 Phase 2 Trusted Setup ceremonies**. It automates coordination, contribution collection, and verification so that zk-applications can reach production-grade security with minimal ceremony overhead.

This fork is maintained by **VeilNyx** and powers the [VeilNyx Trusted Setup Ceremony](https://ceremony.veilnyx.com) platform, providing both a browser-based contributor UI and a CLI for advanced users.

## Architecture

| Package | Description |
|---|---|
| [`@p0tion/actions`](./packages/actions) | Core library — ceremony lifecycle helpers, cloud storage, and contribution verification |
| [`@p0tion/backend`](./packages/backend) | Firebase Cloud Functions for ceremony coordination, attestation, and verification |
| [`@p0tion/frontend`](./packages/frontend) | Next.js web app for browser-based ceremony participation |
| [`@veilnyx-sdk/phase2cli`](./packages/phase2cli) | Interactive CLI for contributing to ceremonies from the terminal |

## Prerequisites

- **Node.js** >= 16
- **Yarn** (v4, included via `corepack`)
- **Java JDK** >= 11 (required by the Firebase Emulator for local testing)
- A **Firebase** project on the Blaze plan (for production deployments)

## Getting Started

```bash
git clone https://github.com/veilnyx/p0tion.git
cd p0tion && yarn
```

Build all packages:

```bash
yarn build
```

### Environment Setup

Each package has an `.env.default` (or `.default.env`) template. Copy it to `.env` and fill in your values:

```bash
cp packages/actions/.env.default packages/actions/.env
cp packages/backend/.default.env packages/backend/.env
cp packages/phase2cli/.env.default packages/phase2cli/.env
```

For the frontend:

```bash
cp packages/frontend/.env.local.example packages/frontend/.env.local
```

You will also need a Firebase service account key file at `packages/backend/serviceAccountKey.json`. See the [Firebase docs](https://firebase.google.com/docs/admin/setup#set-up-project-and-service-account) for how to generate one.

### Running Locally

Start the Firebase Emulator and run tests:

```bash
yarn test
```

### Deploying to Production

1. Update `packages/backend/.firebaserc` with your Firebase project IDs.
2. Deploy Firebase functions and hosting:

```bash
cd packages/backend && yarn firebase:deploy
```

3. Build and deploy the frontend:

```bash
cd packages/frontend && yarn build
```

## Linting & Formatting

```bash
yarn lint        # ESLint
yarn prettier    # Prettier check
yarn lint:fix    # Auto-fix lint issues
yarn prettier:fix # Auto-format
```

## License

Released under the [MIT License](./LICENSE).
