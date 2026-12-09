# Agent toolkit benchmark

Generated: 2026-12-09T17:54:53.449Z
Node v25.0.0 · win32 x64 · pixy 2.0.0 · 4 CPUs
Cold start (median of 5): pixy `--version` 157 ms, bare `node -e ''` 88 ms
Runs per task: 3. Wall time is the median of those runs; correctness must
hold on every run.

Each task runs in a clean copy of the same fixtures: through the pixy CLI, through
the throwaway script an agent has to author instead, through one shared MCP server,
and CLI vs script again in a clean room with no `node_modules` reachable.
"steps" = commands executed (a proxy for tool calls/turns), "turns" = documented
model: steps + one discovery call per pixy task, or steps + authoring + install
turns for the baseline. "wall" = wall-clock of the commands including process
startup, "code" = bytes the agent must produce, "install" = approximate
`node_modules` footprint of the libraries the script needs.

| Task | pixy steps | pixy turns | pixy wall | pixy code | docs read (pixy) | script steps | script turns | script wall | script code | script install |
|---|---|---|---|---|---|---|---|---|---|---|
| image-compress | PASS 1 | 2 | 951 ms | 54 B | 2.4 kB | PASS 1 | 3 | 620 ms | 421 B | 28.5 MB |
| image-resize | PASS 1 | 2 | 400 ms | 63 B | 5.6 kB | PASS 1 | 3 | 338 ms | 416 B | 28.5 MB |
| svg-optimize | PASS 1 | 2 | 1013 ms | 41 B | 1.7 kB | PASS 1 | 3 | 954 ms | 597 B | 1.6 MB |
| svg-render | PASS 1 | 2 | 359 ms | 54 B | 2.9 kB | PASS 1 | 3 | 320 ms | 430 B | 28.5 MB |
| diagram-render | PASS 1 | 2 | 620 ms | 48 B | 4.3 kB | PASS 1 | 3 | 533 ms | 538 B | 2.4 MB |
| pdf-extract | PASS 1 | 2 | 276 ms | 44 B | 2.1 kB | PASS 1 | 3 | 212 ms | 578 B | 2.4 MB |
| docx-extract | PASS 1 | 2 | 251 ms | 57 B | 1.9 kB | PASS 1 | 2 | 120 ms | 973 B | 0.8 MB |
| yaml-to-json | PASS 1 | 2 | 374 ms | 53 B | 2.7 kB | PASS 1 | 2 | 263 ms | 485 B | 0.7 MB |
| json-query | PASS 1 | 2 | 177 ms | 53 B | 1.9 kB | PASS 1 | 2 | 104 ms | 628 B | 0.0 MB |
| env-redact | PASS 1 | 2 | 177 ms | 42 B | 1.7 kB | PASS 1 | 2 | 104 ms | 804 B | 0.0 MB |
| favicon-bundle | PASS 3 | 4 | 1733 ms | 165 B | 5.9 kB | PASS 1 | 5 | 1168 ms | 1795 B | 30.9 MB |
| data-migrate | PASS 4 | 5 | 1290 ms | 225 B | 8.8 kB | PASS 1 | 3 | 276 ms | 1940 B | 0.7 MB |
| review-pack | PASS 4 | 5 | 1649 ms | 224 B | 11.2 kB | PASS 1 | 5 | 785 ms | 1685 B | 31.7 MB |
| **total** | **21 (13/13 pass)** | **34** | **9270 ms** | | | **13 (13/13 pass)** | **39** | **5797 ms** | | |

## Clean room: no install allowed

Every task re-run outside the repo, in an empty directory with no reachable
`node_modules`. This models an agent sandbox that cannot install anything.

| Task | pixy | baseline script | install needed | baseline first error |
|---|---|---|---|---|
| image-compress | PASS | FAIL | 28.5 MB | missing `sharp` |
| image-resize | PASS | FAIL | 28.5 MB | missing `sharp` |
| svg-optimize | PASS | FAIL | 1.6 MB | missing `svgo` |
| svg-render | PASS | FAIL | 28.5 MB | missing `sharp` |
| diagram-render | PASS | FAIL | 2.4 MB | missing `beautiful-mermaid` |
| pdf-extract | PASS | FAIL | 2.4 MB | missing `unpdf` |
| docx-extract | PASS | FAIL | 0.8 MB | missing `fflate` |
| yaml-to-json | PASS | FAIL | 0.7 MB | missing `yaml` |
| json-query | PASS | PASS | 0.0 MB | needs no install |
| env-redact | PASS | PASS | 0.0 MB | needs no install |
| favicon-bundle | PASS | FAIL | 30.9 MB | missing `sharp` |
| data-migrate | PASS | FAIL | 0.7 MB | missing `yaml` |
| review-pack | PASS | FAIL | 31.7 MB | missing `sharp` |

pixy: **13/13 pass** with zero installs.
Baseline scripts: **2/13 pass** — only the ones with no dependency survive.


## Execution layer: one process or many

The same 21 tool calls, executed three ways. Startup is isolated
here: the MCP server is spawned once for all 13 tasks.

| path | processes | calls | wall |
|---|---|---|---|
| pixy CLI | 21 | 21 | 9270 ms |
| pixy MCP (one server) | 1 | 21 | 2796 ms |
| baseline script | 13 | 13 | 5797 ms |

MCP setup (spawn + initialize): 152 ms. Correctness under MCP:
13/13 pass.

## Summary

- pixy: 21 commands, 34 modelled turns, 9270 ms, 1.1 kB of command text, 53.0 kB of docs to read, 0 MB install
- baseline: 13 commands, 39 modelled turns, 5797 ms, 11.0 kB of script to author, 36.4 MB of libraries to install
- pixy over MCP: 1 process, 21 tool calls, 2796 ms (+152 ms setup), 13/13 pass
- clean room (no install): pixy 13/13 pass, baseline scripts 2/13 pass

Process startup is what decides the CLI numbers: every pixy command pays ~157 ms
before doing work, and some commands do extra work on purpose (quality mapping,
schema-aware conversion, entropy scanning). That is why the CLI loses on wall time
and the MCP server wins: one process, 21 calls. The real
win is still what the agent does not have to do: author code, install libraries,
and debug them.

## What this does and does not measure

- Measured: correctness on real fixtures, commands executed, wall time, code the
  agent must produce, install footprint, and the bytes of `pixy describe` an
  agent must read to learn the flags.
- Not measured: LLM tokens and turns. A human or an agent can run the prompts in
  `bench/prompts.md` to add that layer; the runner intentionally stays offline
  and model-free so the numbers are reproducible.
- Baseline scripts are the best case for the baseline: they are short, run with
  libraries already installed in this repo, and the agent is assumed to know the
  APIs. A real agent would first install those libraries and debug them.
