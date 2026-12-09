# Agent toolkit benchmark

Generated: 2026-12-09T17:06:48.858Z
Node v25.0.0 · win32 x64 · pixy 2.0.0 · 4 CPUs
Cold start (median of 5): pixy `--version` 157 ms, bare `node -e ''` 83 ms

Each task runs twice in a clean copy of the same fixtures: once through pixy, once
through the throwaway script an agent has to author and run instead.
"steps" = commands executed (a proxy for tool calls/turns), "wall" = wall-clock
time of those commands including process startup, "script" = bytes the agent must
write, "install" = approximate node_modules footprint of the library the script
needs.

| Task | pixy steps | pixy wall | pixy code | docs read (pixy) | script steps | script wall | script code | script install |
|---|---|---|---|---|---|---|---|---|
| image-compress | PASS 1 | 1340 ms | 54 B | 2.4 kB | PASS 1 | 607 ms | 421 B | 28.5 MB |
| image-resize | PASS 1 | 405 ms | 63 B | 5.6 kB | PASS 1 | 327 ms | 416 B | 28.5 MB |
| svg-optimize | PASS 1 | 1001 ms | 41 B | 1.7 kB | PASS 1 | 942 ms | 597 B | 1.6 MB |
| svg-render | PASS 1 | 358 ms | 54 B | 2.9 kB | PASS 1 | 316 ms | 430 B | 28.5 MB |
| diagram-render | PASS 1 | 790 ms | 48 B | 4.3 kB | PASS 1 | 509 ms | 538 B | 2.4 MB |
| pdf-extract | PASS 1 | 455 ms | 44 B | 2.1 kB | PASS 1 | 209 ms | 578 B | 2.4 MB |
| docx-extract | PASS 1 | 243 ms | 57 B | 1.9 kB | PASS 1 | 117 ms | 973 B | 0.8 MB |
| yaml-to-json | PASS 1 | 371 ms | 53 B | 2.7 kB | PASS 1 | 266 ms | 485 B | 0.7 MB |
| json-query | PASS 1 | 363 ms | 53 B | 1.9 kB | PASS 1 | 106 ms | 628 B | 0.0 MB |
| env-redact | PASS 1 | 172 ms | 42 B | 1.7 kB | PASS 1 | 106 ms | 804 B | 0.0 MB |
| **total** | **10 (10/10 pass)** | **5498 ms** | | | **10 (10/10 pass)** | **3505 ms** | | |

## Summary

- pixy: 10 commands, 5498 ms, 0.5 kB of command text, 27.2 kB of docs to read, 0 MB install
- baseline: 10 commands, 3505 ms, 5.7 kB of script to author, 36.4 MB of libraries to install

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
