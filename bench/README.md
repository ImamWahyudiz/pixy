# Agent benchmark

Measures the claim behind pixy: an agent can finish real file/media/data tasks with
commands alone, and keeps working where a throwaway script would need an install.

```bash
npm run bench                      # 13 tasks x 5 profiles
npm run bench -- --task svg-optimize
npm run bench -- --profile pixy    # or baseline / mcp / clean / both / all
npm run bench -- --repeat 3
```

Outputs:

- `bench/results.json` — raw runs (commands, exit codes, wall time, verify detail)
- `bench/RESULTS.md` — table for humans and for the README
- `bench/results.partial.json` — filtered runs, so a single-task check never overwrites the report

## Layout

| Path | What |
|---|---|
| `bench/fixtures.mjs` | deterministic fixtures: PNG, SVG, Mermaid, PDF, DOCX, YAML, JSON, log with secrets |
| `bench/tasks.mjs` | 13 tasks: 10 single-command + 3 composite pipelines, each with a prompt, pixy commands, a baseline script and verification |
| `bench/baseline/*.mjs` | the throwaway scripts the baseline profile runs |
| `bench/mcp.mjs` | minimal MCP client: one `pixy mcp` process, newline-delimited JSON-RPC |
| `bench/run.mjs` | runner + scoring + report |
| `bench/prompts.md` | the same tasks as natural-language prompts for an agent |

Every run happens in a clean copy of the fixtures under `bench/.work/runs/`, and the
clean-room profiles run in the OS temp directory so no `node_modules` is reachable.

CI runs one round (`npm run bench -- --repeat 1`) on `ubuntu-latest`, so Linux stays
covered; the timings in `RESULTS.md` are still the ones from the machine that ran it
last, not from CI.

## Profiles

| Profile | Where | Meaning |
|---|---|---|
| `pixy` | `bench/.work/runs/` | commands run through `dist/index.js`, libraries available |
| `baseline` | `bench/.work/runs/` | the hand-written script, libraries already installed in this repo |
| `mcp` | one `pixy mcp` process | the same pixy commands as tool calls over stdio JSON-RPC, server started once |
| `pixy-clean` | OS temp dir | same pixy commands, empty directory, nothing installed |
| `baseline-clean` | OS temp dir | same script, empty directory, nothing installed |

`pixy-clean` is the point of the toolkit: it passes because pixy ships its own
dependencies. `baseline-clean` fails for every task that needs a library.

The `mcp` profile exists to separate the work from the process startup. An agent
that keeps one server alive pays startup once, which is how the toolkit beats the
script on wall time instead of losing to it.

## What is measured

| Metric | Meaning |
|---|---|
| `steps` | commands executed — proxy for tool calls/turns |
| `turns` | documented model, not a measurement: `steps` + 1 discovery call for pixy, or `steps` + `ceil(code / 1200 B)` authoring turns + 1 turn per library ≥ 1 MB for the baseline |
| `wall` | wall-clock of those commands, including Node startup |
| `pixy code` | bytes of command text the agent must produce |
| `docs read` | bytes of `pixy describe <tool> --json` needed to learn the flags |
| `script code` | bytes of code the agent must author for the baseline |
| `script install` | `node_modules` footprint of the library the script needs |
| `PASS/FAIL` | assertions on the produced artifacts, identical across profiles |

The two turn constants live in `TURN_MODEL` in `bench/run.mjs`. They are stated here
so anyone can disagree with them and recompute from `results.json`.

## Honest caveats

- **Baseline is the best case.** Its scripts are short, use libraries already
  installed in this repo, and assume the agent knows each API. A real agent would
  install those libraries first and debug them; only the clean-room profile and the
  turn model charge for that.
- **Wall time favors the script only when every command is a new process.** pixy pays
  Node startup per CLI command (~160 ms here) and sometimes does extra work (quality
  mapping, schema-aware conversion, entropy scanning). Over MCP the same 21 calls
  take one process and finish faster than the 13 baseline scripts. The CLI numbers
  are kept as-is so the cost stays visible.
- **The turn model is a model.** Tokens and real agent turns are not measured. To
  add that layer, run the prompts in `bench/prompts.md` with any agent, once with
  pixy on `PATH` and once without, and record turns/tool calls/tokens alongside.
- **Install weight is approximate**: it sums the `node_modules` directories of the
  named packages, including `sharp`'s platform binary package.
- **Composite tasks cost pixy more commands.** `favicon-bundle`, `data-migrate` and
  `review-pack` are 3–4 pixy commands each versus one script, because a script can
  do everything in one process. The toolkit still wins on code size, installs and
  the clean room.
