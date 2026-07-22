# Contributing 

Thank you for your interest in contributing to Veilnyx's trusted setup ceremony toolkit. We welcome bug reports, feature requests, and pull requests from the community.

## Getting Started

1. Fork the repository and clone your fork.
2. Install dependencies:

```bash
cd v1-zk-ceremony && yarn
```

3. Build all packages:

```bash
yarn build
```

4. Run the tests to make sure everything passes:

```bash
yarn test
```

## Reporting Issues

Found a bug or have a feature request? Open a [new issue](https://github.com/veilnyx/v1-zk-ceremony/issues) with a clear description, steps to reproduce (for bugs), and any relevant context.

For **security vulnerabilities**, please do not open a public issue — see [SECURITY.md](/SECURITY.md) instead.

## Pull Requests

1. **Fork and branch.** Create a feature branch from `dev` — see [branch naming](#branch-naming) below.
2. **Write tests.** Only refactoring and documentation changes require no new tests.
3. **Lint your code.** Run `yarn lint` and `yarn prettier` to check that your code follows the project's style rules. Both are enforced automatically on commit.
4. **Make tests pass.** Run `yarn test` before pushing.
5. **Open the PR** against the `dev` branch with a clear description of the change and why it's needed.

### CI

We use GitHub Actions to test every PR. A build is kicked off automatically when you push. CI tests run on the Firebase emulator — make sure production tests (`yarn test:prod`) pass as well, since maintainers will check those before reviewing.

## Style Guide

### Code

We use [ESLint](https://eslint.org/) and [Prettier](https://prettier.io/). Linting runs automatically on commit via Husky — you will need to fix any errors before pushing.

```bash
yarn lint        # check for lint errors
yarn lint:fix    # auto-fix
yarn prettier    # check formatting
yarn prettier:fix # auto-format
```

### Commits

We use [Conventional Commits](https://www.conventionalcommits.org). After staging your changes, run `yarn commit` for an interactive prompt that guides you through the format:

```
<type>(<scope>): <subject>
```

**Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`

- Use the imperative present tense: "add feature" not "added feature"
- Don't capitalize the first letter
- No period at the end

### Branch Naming

Use kebab-case with a type prefix and slashes:

```bash
git checkout -b feat/browser-auth
git checkout -b fix/upload-retry
git checkout -b docs/readme-update
```

## Project Structure

| Package | Description |
|---|---|
| `packages/actions` | Core library — ceremony helpers, storage, verification |
| `packages/backend` | Firebase Cloud Functions — coordination, verification, attestation |
| `packages/frontend` | Next.js web app — browser-based ceremony UI |
| `packages/phase2cli` | Interactive CLI for terminal-based contributions |

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
