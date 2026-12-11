# Contributing Guidelines

Thank you for your interest in contributing to **CINECLUSTER**!

## How to Contribute

1. Fork the repository.
2. Clone your fork.
3. Create a new branch (`git checkout -b feat/your-feature`).
4. Make your changes.
5. Test your changes (`npm run build && npm run lint && npm test`).
6. Commit your changes with a clear message.
7. Open a Pull Request.

## Code Guidelines

- Write clean and readable code.
- Follow existing coding conventions (strict TypeScript with explicit `.ts` imports in `server.ts` and `src/`).
- Add comments where necessary to explain non-obvious invariants or concurrency logic.
- Keep secrets out of source files, logs, CLI flags, and dashboard JavaScript.
- Never silently fall back to procedural output when an AI model backend fails or lacks weights.
- Update documentation when needed (including `README.md`, `FAQ.md`, or guides under `docs/`).
- Test before submitting changes, including hardware-honest reporting for Android/GPU changes.

## Reporting Issues

Use GitHub Issues (and the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md)) to report bugs or suggest features. Include reproduction steps, environment info, and sanitized logs.

Thank you for helping improve this project!
