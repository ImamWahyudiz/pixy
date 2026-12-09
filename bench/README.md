# Agent benchmark

Measures the claim behind pixy: an agent needs fewer commands and no setup to get
the same result, compared with writing a throwaway script and installing libraries.

```bash
npm run bench                       # all 10 tasks, both profiles
npm run bench -- --task svg-optimize
npm run bench -- --profile pixy
npm run bench -- --repeat 3
```

Outputs:

- `bench/results.json` — raw runs (commands, exit codes, wall time, verify detail)
- `bench/RESULTS.md` — table for humans and for the README

## Layout

| Path | What |
|---|---|
| `bench/fixtures.mjs` | deterministic fixtures: PNG, SVG, Mermaid, PDF, DOCX, YAML, JSON, log with secrets |
| `bench/tasks.mjs` | 10 tasks: prompt, pixy command, baseline script, verification |
| `bench/baseline/*.mjs` | the throwaway scripts the baseline profile runs |
| `bench/run.mjs` | runner + scoring + report |
| `bench/prompts.md` | the same tasks as natural-language prompts for an agent |

Every run happens in a clean copy of the fixtures under `bench/.work/runs/`, so
tasks cannot contaminate each other.

## What is measured

| Metric | Meaning |
|---|---|
| `steps` | commands executed — proxy for tool calls/turns |
| `wall` | wall-clock of those commands, including Node startup |
| `pixy code` | bytes of command text the agent must produce |
| `docs read` | bytes of `pixy describe <tool> --json` needed to learn the flags |
| `script code` | bytes of code the agent must author for the baseline |
| `script install` | `node_modules` footprint of the library the script needs |
| `PASS/FAIL` | assertions on the produced artifacts, identical for both profiles |

## Honest caveats

- **Baseline is the best case.** Its scripts are short, use libraries already
  installed in this repo, and assume the agent knows each API. A real agent would
  install those libraries first and debug them, which this harness does not charge.
- **Wall time favors the script** on small inputs, because pixy pays Node startup
  per command (~160 ms here) and sometimes does extra work (quality mapping,
  schema-aware conversion, entropy scanning).
- **Tokens and turns are not measured.** The harness is offline and model-free so
  numbers are reproducible. To add the LLM layer, run the prompts in
  `bench/prompts.md` with any agent, once with pixy on `PATH` and once without, and
  record turns/tool calls/tokens alongside.
- **Install weight is approximate**: it sums the `node_modules` directories of the
  named packages, including `sharp`'s platform binary package.
