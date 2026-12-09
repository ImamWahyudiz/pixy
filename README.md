```text
     ▀           
█▀▀█ █ ▀▄▄▀ █  █ 
█  █ █ ▄▀▀▄ █  █ 
█▀▀▀ ▀ ▀  ▀ ▀▀▀█ 
▀           ▀▀▀  
v2.0.0 — Agent-native local developer & visual CLI toolkit
```

# Pixy (`pixy-cli`)

**Agent-native, offline-first local developer, image, SVG, diagram, document, data, and utility CLI toolkit.**

Pixy gives both AI coding agents and human developers a single fast, zero-bloat local CLI (plus a progressive MCP server and an interactive TTY wizard) for tasks that normally require ad-hoc packages, third-party websites, or brittle one-liners.

- **Node.js**: `>=22.12.0`
- **38 built-in tools** across 12 domains + 4 optional on-demand packs (`pdf-render`, `video`, `ocr`, `diagram-full`)

---

## Installation

### Global CLI (npm)
```bash
npm install -g pixy-cli
```
Or run on demand with `npx`:
```bash
npx pixy-cli catalog
```

### Windows Executable (`pixy.exe`)
`pixy.exe` is included at the repository root (compiled via `npm run build:exe`):
- **Double-click `pixy.exe`** to open the interactive TTY wizard.
- **Run from terminal**: `.\pixy.exe img compress photo.png -q 80`.

### From Local Source
```bash
npm run build
npm run install:global
```

---

## Register with AI Agents (MCP & CLI)

### 1. As a Progressive MCP Server (Antigravity, Claude Code, Cursor, Codex)
Add Pixy to your MCP client config (exposes only 3 low-context meta-tools by default: `pixy_catalog`, `pixy_describe`, `pixy_run`):
```json
{
  "mcpServers": {
    "pixy": {
      "command": "pixy",
      "args": ["mcp"]
    }
  }
}
```
To expose specific domain tools directly as native MCP tools:
```json
{
  "mcpServers": {
    "pixy": {
      "command": "pixy",
      "args": ["mcp", "--expose", "img,diagram,doc,data"]
    }
  }
}
```

Prefer MCP for multi-step work: keep one server alive for the whole session and call
`pixy_run`. Discovery (`pixy_catalog`, `pixy_describe`) is then paid once, not per
command. On the benchmark machine the same 21 tool calls take 2.8 s over one MCP
server, 9.3 s as 21 separate CLI processes, and 5.8 s as the equivalent baseline
scripts (`bench/RESULTS.md`).

### 2. For CLI-Based Agents
Generate a compact reference snippet and paste it into your project or global `AGENTS.md` / `CLAUDE.md`:
```bash
pixy agent-docs
```
Use the CLI for one-off calls and shell pipelines. Every invocation starts a new
process (~150 ms here), so a long chain of `pixy` commands is the slow path.

### Environment Variables
- `PIXY_OUTPUT=json` — Force JSON envelope output on `stdout`
- `PIXY_PACKS_DIR=<path>` — Override default `~/.pixy/packs` location
- `PIXY_AUTO_INSTALL=1` — Allow automatic download of missing optional packs
- `PIXY_NO_BANNER=1` — Suppress terminal banner output

---

## Agent-Native Design

- **Two transports, one contract**: the CLI, the MCP server, `catalog`/`describe`/`agent-docs` and the TTY wizard are all generated from one Tool Registry. Learn a tool once, then call it over MCP or the shell — same flags, same JSON envelope, same exit codes.
- **Self-Discovery**: `pixy catalog --json`, `pixy describe <toolId> --json`, and `pixy agent-docs`.
- **Strict JSON Envelope (`--json` or `PIXY_OUTPUT=json`)**: `stdout` emits `{ ok, tool, data, warnings, error?, meta }` for all tool results and CLI parse errors; diagnostics go to `stderr`.
- **Semantic Exit Codes**: `0` ok, `1` input/validation/`--no-clobber` error, `2` internal error, `3` missing optional pack (`hint` provides install command).
- **Non-TTY Safe**: Never hangs on prompts when `stdin`/`stdout` are non-interactive; exits `1` immediately if called with no args.
- **Pipes & Windows Paths**: Supports `-` for stdin/stdout in CLI text mode, strips drag-and-drop quotes, and normalizes UTF-8 (no BOM) + LF.
- **Contextual Outputs**: Omitting `-o` writes safely with `name (1).ext` numbering (`<root>/compress` for `img compress`, `<root>/pixy-out/<domain>` for others); explicit `-o <file>` overwrites deterministically unless `--no-clobber`.
- **Progressive MCP Server**: `pixy mcp` exposes 3 low-context meta-tools (`pixy_catalog`, `pixy_describe`, `pixy_run`) over stdio JSON-RPC 2.0 with `inputSchema` validation and inline PNG/WebP image blocks, or pass `--expose img,diagram` to expose domain tools directly.

---

## Tool Domains

| Domain | Commands | Highlights |
|---|---|---|
| `img` | `compress`, `transform`, `inspect`, `diff`, `favicon` | WebP/AVIF/GIF compression, `--zoom x,y,w,h` UI crop+upscale, MMCQ palette, YIQ+AA pixel diff, multi-size `.ico` + PWA bundle |
| `svg` | `render`, `optimize`, `inspect` | Flattens CSS `var()` + `color-mix()` before Sharp rasterization, SVGO v4 optimization (preserves `viewBox`), `saxes` XML audit |
| `diagram` | `render`, `validate` | Zero-Chromium Mermaid (6 core types) & Graphviz DOT (`@viz-js/viz`) with syntax line-number validation |
| `doc` | `pdf-info`, `pdf-extract`, `pdf-render`*, `office-extract`, `md-convert` | Serverless PDF metadata/text/image extraction, hybrid `.docx`→MD & `.xlsx`→JSON/CSV, HTML→GFM Markdown (`--full-page` option) |
| `data` | `convert`, `query`, `get`, `set`, `delete`, `diff`, `schema` | JSON/YAML/TOML/CSV/XML conversion, safe RFC 9535 JSONPath, comment-preserving YAML/TOML edits, RFC 6902 diff, JSON Schema validation with `line:col` |
| `web` | `color` | HEX/RGB/HSL/OKLCH conversion, WCAG 2.1 contrast, OKLCH lightness auto-fix, 50–950 palette scale |
| `crypto` | `cron` | English cron explanation + timezone-aware next N runs |
| `text` | `encoding` | UTF-8/UTF-16LE/BOM/Windows-1252 & CRLF↔LF detection and conversion |
| `env` | `redact` | Gitleaks-style + Shannon entropy secret redaction |
| `net` | `port`, `wait-for`, `archive` | Free port, inspect/kill port owner PID, TCP/HTTP/file readiness polling, zip-slip-safe `.zip`/`.tar.gz` |
| `media` | `video`*, `ocr`* | FFmpeg probe, frame extraction, labeled contact sheets, trim/compress/GIF/WebP, offline Tesseract OCR |
| `pack` | `list`, `install`, `remove`, `verify` | Manage optional packs in `~/.pixy/packs/` with SHA256 verification |

*\* Requires installing an optional on-demand pack (`pixy pack install <name>`).*

---

## Quick Examples

```bash
# Legacy shorthand (still works!)
pixy photo.png -q 80

# Pixel-diff two UI screenshots
pixy img diff before.png after.png -o diff.png --json

# Render Mermaid diagram to PNG without Chromium
pixy diagram render architecture.mmd -f png -o architecture.png

# Edit YAML without losing comments
pixy data set config.yaml server.port 8080 --in-place

# Fix WCAG AA contrast using OKLCH
pixy web color "#777777" --fix-contrast "#ffffff" --level AA

# Start progressive MCP server
pixy mcp
```

---

## Development & Contributing

```bash
npm run build      # Compile TypeScript (ESM nodenext) to dist/
npm test           # Build + run node:test suite
npm run build:exe  # Rebuild dist/ and Windows pixy.exe launcher
npm audit --omit=dev
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for architecture conventions, adding tools to the registry, and pull request guidelines.

## License

MIT — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
