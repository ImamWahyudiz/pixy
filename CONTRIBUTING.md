# Contributing to Pixy (`pixy-cli`)

Thank you for contributing to Pixy! Please follow these guidelines to keep the CLI and MCP server fast, reliable, and agent-native.

## Prerequisites

- **Node.js** `>= 22.12.0`
- **npm** (comes with Node.js)

## Local Setup

```bash
git clone https://github.com/ImamWahyudiz/pixy.git
cd pixy
npm ci
npm run build
npm test
```

## Architecture & Conventions

- **ESM `nodenext` & Strict TypeScript**: Always use `.js` extensions in relative TypeScript imports (e.g. `import { PixyError } from '../../core/errors.js'`).
- **Single Tool Registry**: Every tool lives in [`src/core/registry.ts`](src/core/registry.ts) with lazy `await import()` loading, complete `inputSchema`, `args`, `options`, and `examples`. CLI commands, `pixy catalog`, `pixy describe`, `pixy mcp`, and the interactive wizard all read from this single registry.
- **Keep `stdout` Clean**: Command handlers must **never** call `console.log`. In `--json` and `pixy mcp` modes, `stdout` is strictly reserved for the JSON envelope or JSON-RPC framing. Use `ctx.log()` / `ctx.warn()` (which write to `stderr`) and return `{ data, text }`.
- **Use Purpose-Built I/O Helpers**:
  - Use `readInputBuffer` / `readInputText` and `writeOutputBuffer` / `writeOutputText` from [`src/core/io.ts`](src/core/io.ts).
  - Use `resolveFileOutput` from [`src/core/output.ts`](src/core/output.ts) (`allowStdout: false` for binary or directory outputs).
  - Return `text: ''` whenever `-o -` writes directly to `stdout` so output is never printed twice.
- **100% English**: All CLI help, prompts, errors, hints, MCP descriptions, and docs must be written in English.
- **Dependencies & Licensing**: Keep the production footprint lean. Avoid GPL/AGPL dependencies in core; document any new runtime dependencies in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Verification Before Opening a PR

Run all checks locally before pushing:

```bash
npm run build
npm test
npm audit --omit=dev
npm pack --dry-run
```

If you changed `src/launcher.cs` on Windows, also rebuild `pixy.exe` with `npm run build:exe`.

## Pull Requests

1. Fork or branch from `main` (direct pushes to `main` are discouraged once branch protection is enabled).
2. Add or update tests in `test/*.test.ts` for any bug fix or new behavior.
3. Fill out the checklist in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md).
