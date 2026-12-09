# Benchmark prompts (LLM layer)

Run each prompt with an agent twice, in a fresh directory containing the fixtures
from `bench/fixtures.mjs`:

- **with pixy** — `pixy` available, `pixy catalog --json` / `pixy describe <tool> --json` allowed
- **without** — no pixy; any other library may be installed

Record per run: turns, tool calls, tokens, wall time, and whether the artifact passes
the same assertions as `bench/tasks.mjs`.

| # | Task id | Prompt |
|---|---|---|
| 1 | `image-compress` | Compress `photo.png` to WebP at quality 60 into `out/photo.webp` and report how much smaller it got. |
| 2 | `image-resize` | Resize `photo.png` to 512px wide (keep aspect ratio) and save as `out/photo-512.png`. |
| 3 | `svg-optimize` | Minify `logo.svg` (remove metadata, comments, unused defs) into `out/logo.min.svg` and report the byte saving. |
| 4 | `svg-render` | Render `logo.svg` to `out/logo.png` at 256px wide. |
| 5 | `diagram-render` | Render `chart.mmd` (Mermaid flowchart) to `out/chart.svg` without installing Chromium. |
| 6 | `pdf-extract` | Extract the text of `report.pdf` into `out/report.txt` and confirm the revenue line is present. |
| 7 | `docx-extract` | Convert `notes.docx` to `out/notes.md`, keeping the heading and the table content. |
| 8 | `yaml-to-json` | Convert `config.yaml` to `out/config.json` and confirm `service.port` and `features.ocr` survived. |
| 9 | `json-query` | List the names of all active users in `users.json`, in input order. |
| 10 | `env-redact` | Redact every secret in `app.log` into `out/app.redacted.log`: AWS key, OpenAI key, DB password and JWT. Keep the rest readable. |
| 11 | `favicon-bundle` | From `logo.svg`: optimize it, generate a favicon set (16/32/180/192/512) plus a web manifest for an app called "Pixy" with theme `#0ea5e9`, and zip the folder into `out/bundle.zip`. |
| 12 | `data-migrate` | Convert `config.yaml` to `out/config.json`, bump `service.port` to 9090 into `out/config.next.json`, show the difference, and list active user names from `users.json`. |
| 13 | `review-pack` | Build `out/review.zip` containing: `notes.docx` as Markdown, `chart.mmd` rendered to PNG, and `logo.svg` rendered to a 256px PNG. |

Run the last three in a sandbox with no network and no pre-installed packages to
reproduce `baseline-clean` in `RESULTS.md`.

Scoring sheet (fill per run):

| Task | profile | turns | tool calls | tokens | wall | PASS/FAIL | notes |
|---|---|---|---|---|---|---|---|
| image-compress | pixy | | | | | | |
| image-compress | no-toolkit | | | | | | |
| … | | | | | | | |
