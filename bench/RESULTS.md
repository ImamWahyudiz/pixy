# Agent toolkit benchmark

Generated: 2026-12-09T17:19:38.943Z
Node v25.0.0 · win32 x64 · pixy 2.0.0 · 4 CPUs
Cold start (median of 5): pixy `--version` 157 ms, bare `node -e ''` 84 ms

Each task runs up to four times in a clean copy of the same fixtures: through pixy,
through the throwaway script an agent has to author instead, and both again in a
clean room with no `node_modules` reachable.
"steps" = commands executed (a proxy for tool calls/turns), "turns" = documented
model: steps + one discovery call per pixy task, or steps + authoring + install
turns for the baseline. "wall" = wall-clock of the commands including process
startup, "code" = bytes the agent must produce, "install" = approximate
`node_modules` footprint of the libraries the script needs.

| Task | pixy steps | pixy turns | pixy wall | pixy code | docs read (pixy) | script steps | script turns | script wall | script code | script install |
|---|---|---|---|---|---|---|---|---|---|---|
| image-compress | PASS 1 | 2 | 1343 ms | 54 B | 2.4 kB | PASS 1 | 3 | 630 ms | 421 B | 28.5 MB |
| image-resize | PASS 1 | 2 | 402 ms | 63 B | 5.6 kB | PASS 1 | 3 | 334 ms | 416 B | 28.5 MB |
| svg-optimize | PASS 1 | 2 | 1018 ms | 41 B | 1.7 kB | PASS 1 | 3 | 950 ms | 597 B | 1.6 MB |
| svg-render | PASS 1 | 2 | 363 ms | 54 B | 2.9 kB | PASS 1 | 3 | 310 ms | 430 B | 28.5 MB |
| diagram-render | PASS 1 | 2 | 784 ms | 48 B | 4.3 kB | PASS 1 | 3 | 515 ms | 538 B | 2.4 MB |
| pdf-extract | PASS 1 | 2 | 446 ms | 44 B | 2.1 kB | PASS 1 | 3 | 201 ms | 578 B | 2.4 MB |
| docx-extract | PASS 1 | 2 | 237 ms | 57 B | 1.9 kB | PASS 1 | 2 | 121 ms | 973 B | 0.8 MB |
| yaml-to-json | PASS 1 | 2 | 387 ms | 53 B | 2.7 kB | PASS 1 | 2 | 267 ms | 485 B | 0.7 MB |
| json-query | PASS 1 | 2 | 374 ms | 53 B | 1.9 kB | PASS 1 | 2 | 104 ms | 628 B | 0.0 MB |
| env-redact | PASS 1 | 2 | 171 ms | 42 B | 1.7 kB | PASS 1 | 2 | 105 ms | 804 B | 0.0 MB |
| favicon-bundle | PASS 3 | 4 | 1721 ms | 165 B | 5.9 kB | PASS 1 | 5 | 1165 ms | 1795 B | 30.9 MB |
| data-migrate | PASS 4 | 5 | 1453 ms | 225 B | 8.8 kB | PASS 1 | 3 | 262 ms | 1940 B | 0.7 MB |
| review-pack | PASS 4 | 5 | 1611 ms | 224 B | 11.2 kB | PASS 1 | 5 | 769 ms | 1685 B | 31.7 MB |
| **total** | **21 (13/13 pass)** | **34** | **10310 ms** | | | **13 (13/13 pass)** | **39** | **5733 ms** | | |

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

## Summary

- pixy: 21 commands, 34 modelled turns, 10310 ms, 1.1 kB of command text, 53.0 kB of docs to read, 0 MB install
- baseline: 13 commands, 39 modelled turns, 5733 ms, 11.0 kB of script to author, 36.4 MB of libraries to install
- clean room (no install): pixy 13/13 pass, baseline scripts 2/13 pass

Wall time is the one metric where the toolkit does not win: every pixy command pays
~157 ms of Node process startup before doing work, and some commands do
extra work on purpose (quality mapping, schema-aware conversion, entropy scanning).
The win is in what the agent does not have to do: author code, install libraries,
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
