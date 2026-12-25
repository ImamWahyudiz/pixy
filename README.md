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

- **Node.js**: `>=22.12.0` (Windows, macOS, Linux)
- **38 built-in tools** across 12 domains + 4 optional on-demand packs (`pdf-render`, `video`, `ocr`, `diagram-full`)
- **Web App**: [pixy.imamwahyudiz.my.id](https://pixy.imamwahyudiz.my.id/) (`web/`) — 21 lightweight, 100% client-side tools for humans in the browser (no backend)

---

## Installation

### Global CLI (npm)
Works on Windows, macOS and Linux; the only requirement is Node.js `>=22.12.0`.

```bash
npm install -g pixy-cli        # prefix with sudo only if your npm prefix needs it
npx pixy-cli catalog           # or run it without installing
```

The package installs the `pixy` and `webpc` launchers into your npm prefix, which is
what the MCP client configs below call. Verify with `pixy --version`.

### Windows Executable (optional)
`pixy.exe` at the repository root is a convenience launcher for Windows only
(compiled via `npm run build:exe`); macOS and Linux use the npm launchers above.
- **Double-click `pixy.exe`** to open the interactive TTY wizard.
- **Run from terminal**: `.\pixy.exe img compress photo.png -q 80`.

### From Local Source
```bash
npm run build
npm run install:global
```

---

## Register with AI Agents (MCP & CLI)

### 1. As a Progressive MCP Server

One `pixy mcp` process serves the whole session: 3 low-context meta-tools by default
(`pixy_catalog`, `pixy_describe`, `pixy_run`), or domain tools directly with
`--expose img,diagram,doc,data`.

| Client | Config file | Top-level key |
|---|---|---|
| Claude Code | `.mcp.json` (project) or `~/.claude.json` | `mcpServers` |
| Cursor | `.cursor/mcp.json` or `~/.cursor/mcp.json` | `mcpServers` |
| Antigravity | `.agents/mcp_config.json` or `~/.gemini/config/mcp_config.json` | `mcpServers` |
| Claude Desktop | `claude_desktop_config.json` (App settings) | `mcpServers` |
| VS Code (Copilot) | `.vscode/mcp.json` | `servers` (needs `"type": "stdio"`) |
| Codex CLI | `.codex/config.toml` or `~/.codex/config.toml` | `[mcp_servers.pixy]` |
| opencode | `opencode.json` or `~/.config/opencode/opencode.json` | `mcp` (needs `"type": "local"`) |

**Claude Code, Cursor, Antigravity, Claude Desktop** — same block:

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

Claude Code can write it for you: `claude mcp add pixy -- pixy mcp`

**VS Code:**

```json
{
  "servers": {
    "pixy": {
      "type": "stdio",
      "command": "pixy",
      "args": ["mcp"]
    }
  }
}
```

**Codex CLI:**

```toml
[mcp_servers.pixy]
command = "pixy"
args = ["mcp"]
```

**opencode:**

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "pixy": {
      "type": "local",
      "command": ["pixy", "mcp"],
      "enabled": true
    }
  }
}
```

Add `"--expose", "img,diagram,doc,data"` to the args to register those domain tools
directly. If a client cannot resolve `pixy` (common on Windows, or with nvm/asdf),
use `pixy.exe` on Windows, or the absolute path printed by `where pixy` (Windows) /
`which pixy` (macOS, Linux).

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
- **Pipes & Paths**: Supports `-` for stdin/stdout in CLI text mode, accepts Windows drag-and-drop quoted paths, and normalizes UTF-8 (no BOM) + LF on every platform.
- **Contextual Outputs**: Omitting `-o` writes safely with `name (1).ext` numbering (`<root>/compress` for `img compress`, `<root>/pixy-out/<domain>` for others); explicit `-o <file>` overwrites deterministically unless `--no-clobber`.
- **Progressive MCP Server**: `pixy mcp` exposes 3 low-context meta-tools (`pixy_catalog`, `pixy_describe`, `pixy_run`) over stdio JSON-RPC 2.0 with `inputSchema` validation and inline PNG/WebP/JPEG image blocks. `--expose img,diagram` exposes domain tools directly, `--cwd <dir>` sets where relative paths start, `--no-clobber` refuses to replace existing files, and results over `--max-output` characters (40000) come back as a preview with the full data in a temporary file.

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
npm run build:exe  # Rebuild dist/ and the Windows pixy.exe launcher (Windows only)
npm audit --omit=dev
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for architecture conventions, adding tools to the registry, and pull request guidelines.

## License

MIT — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
