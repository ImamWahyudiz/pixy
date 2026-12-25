# Pixy (`pixy-cli`)

Agent-native, offline-first local developer, image, SVG, diagram, document, data, and utility CLI toolkit (TypeScript, ESM `nodenext`).

## Architecture

- `src/index.ts` — CLI entrypoint (`commander`). Launches dynamic TTY wizard only on interactive TTY with no args; exits `1` in non-TTY. Routes legacy `pixy <path>` and `webpc` calls to `img compress`. Exposes `pixy mcp`.
- `src/core/registry.ts` — Single Tool Registry driving CLI commands, discovery (`catalog`, `describe`, `agent-docs`), MCP server, and the interactive wizard with lazy `await import()` handlers.
- `src/core/io.ts` & `src/core/errors.ts` — Dual-mode I/O (`--json` / `PIXY_OUTPUT=json` strict JSON envelope on `stdout`, logs on `stderr`), exit codes (`0` ok, `1` input/validation, `2` internal, `3` missing pack), stdin/stdout (`-`), `cleanPath()` for Windows quotes, UTF-8 no-BOM LF text writes.
- `src/core/output.ts` — Contextual output path resolution: omitting `-o` writes safely with `name (1).ext` numbering to `<root>/compress` (`img.compress`) or `<root>/pixy-out/<domain>`; explicit `-o <file>` overwrites unless `--no-clobber`.
- `src/core/packs.ts` — On-demand pack manager (`~/.pixy/packs/<name>/<version>/` or `PIXY_PACKS_DIR`) with SHA256 manifest verification (`pdf-render`, `video`, `ocr`, `diagram-full`).
- `src/mcp/server.ts` — Zero-dep stdio JSON-RPC 2.0 progressive MCP server (`pixy_catalog`, `pixy_describe`, `pixy_run`, plus optional `--expose <domains>`, `--cwd`, `--no-clobber`, `--max-output`). Runs reads concurrently and writes in order; set `readOnly`/`openWorld` on a tool in the registry when they apply.
- `src/lib/` — Pure-TS helpers: `mmcq.ts`, `pixel-diff.ts`, `ico.ts`, `svg-flatten.ts`, `mermaid-lint.ts`, `tar.ts`, `ooxml.ts`, `xml.ts`, `csv.ts`, `json-diff.ts`, `line-diff.ts`, `color.ts`, `cron-explain.ts`, `redact.ts`, `structured-data.ts` (parse/serialize JSON, YAML, TOML, CSV, XML), `data-format.ts`, `lossless-json.ts`, `markdown.ts`. The web app imports these through `@pixy-lib`, so files it uses must not import Node modules.
- `web/` — Browser app (Vite + React). `scripts/postbuild-seo.mjs` writes the route pages, the sitemap and the offline service worker (`scripts/sw.template.js`).
- `src/commands/meta/` — `catalog`, `describe`, `agent-docs`.
- `src/commands/img/` — `compress`, `transform` (`--zoom`), `inspect`, `diff`, `favicon`.
- `src/commands/svg/` — `render`, `optimize`, `inspect`.
- `src/commands/diagram/` — `render` (Mermaid + Graphviz DOT), `validate`.
- `src/commands/text/` — `encoding`.
- `src/commands/env/` — `redact`.
- `src/commands/net/` — `port`, `wait-for`, `archive`.
- `src/commands/doc/` — `pdf-info`, `pdf-extract`, `pdf-render` (pack), `office-extract`, `md-convert`.
- `src/commands/data/` — `convert`, `query`, `get`/`set`/`delete`, `diff`, `schema`.
- `src/commands/web/` — `color`.
- `src/commands/crypto/` — `cron`.
- `src/commands/media/` — `video` (pack), `ocr` (pack).
- `src/commands/pack.ts` — `list`, `install`, `remove`, `verify`.
- `src/interactive/wizard.ts` — Dynamic `@clack/prompts` wizard generated from the Tool Registry.
- `src/launcher.cs` — Thin Windows `.NET` wrapper compiled to `pixy.exe` forwarding args to `node dist/index.js`.

## Build & Verification

- `npm run build` — Compiles `src/` to `dist/` (`tsc`, `module: nodenext`, `strict: true`). Always use `.js` extensions in relative TS imports.
- `npm test` — Builds `dist/` and `dist-test/`, then runs `node --test dist-test/test/*.test.js` (`node:test` + `node:assert/strict`).
- `cd web && npm ci && npm run build` — Type-checks and builds the web app.
- `npm run build:exe` — Rebuilds `dist/` and `pixy.exe` via Windows .NET Framework `csc.exe`.

## Conventions

- **100% English**: All CLI help, prompts, JSON errors/hints, `agent-docs`, MCP, and docs are written in English.
- **Keep `stdout` clean in `--json` and `mcp` modes**: Command handlers must never call `console.log`; use `ctx.log` / `ctx.warn` and return `{ data, text }`.
- **Git-tracked vs ignored**: `dist/`, `dist-test/`, and `output/` are gitignored; `pixy.exe` is tracked at repo root.
