// Benchmark runner: executes every task twice — once through pixy, once through
// the throwaway script an agent would write — and records correctness and cost.
//
// Usage:
//   node bench/run.mjs                # all tasks, both profiles
//   node bench/run.mjs --task svg-optimize
//   node bench/run.mjs --profile pixy
//   node bench/run.mjs --repeat 3
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixtures } from './fixtures.mjs';
import { argvToCall, createMcpClient } from './mcp.mjs';
import { tasks } from './tasks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BENCH = path.join(ROOT, 'bench');
const WORK = path.join(BENCH, '.work');
const FIXTURES = path.join(WORK, 'fixtures');
const RUNS = path.join(WORK, 'runs');
const PIXY = path.join(ROOT, 'dist', 'index.js');
const STEP_TIMEOUT_MS = 180_000;

// Documented model for "turns", not a measurement. Constants are stated in
// bench/README.md so anyone can disagree and recompute.
const TURN_MODEL = {
  bytesPerAuthoringTurn: 1200, // one turn per ~1.2 kB of script written
  bigLibBytes: 1024 * 1024, // libraries this large need a real install step
};

// Approximate install weight of the library a baseline script needs.
// `sharp` pulls a platform binary package too, which dominates the footprint.
const LIB_ALIASES = {
  sharp: ['sharp', '@img'],
  unpdf: ['unpdf'],
  svgo: ['svgo'],
  yaml: ['yaml'],
  fflate: ['fflate'],
  'beautiful-mermaid': ['beautiful-mermaid'],
};

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const profileFilter = option('profile', 'all');
const taskFilter = option('task', '');
const repeat = Math.max(1, Number(option('repeat', '1')) || 1);
const fullRun = !taskFilter && ['both', 'all'].includes(profileFilter);

const selectedTasks = taskFilter ? tasks.filter((task) => task.id === taskFilter) : tasks;
if (selectedTasks.length === 0) {
  console.error(`Unknown task "${taskFilter}". Known: ${tasks.map((t) => t.id).join(', ')}`);
  process.exit(1);
}
const KNOWN_PROFILES = ['pixy', 'baseline', 'mcp', 'pixy-clean', 'baseline-clean'];
const PROFILE_SETS = {
  both: ['pixy', 'baseline'],
  clean: ['pixy-clean', 'baseline-clean'],
  all: KNOWN_PROFILES,
};
const profiles = PROFILE_SETS[profileFilter] ?? [profileFilter];
if (profiles.some((p) => !KNOWN_PROFILES.includes(p))) {
  console.error(`--profile must be ${KNOWN_PROFILES.join(', ')}, both or all`);
  process.exit(1);
}
function isPixy(profile) {
  return profile === 'mcp' || profile.startsWith('pixy');
}
const isClean = (profile) => profile.endsWith('-clean');

function runStep(argv, cwd) {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(process.execPath, argv, {
      cwd,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), STEP_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ argv, code, stdout, stderr, ms: Math.round(performance.now() - started) });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ argv, code: -1, stdout, stderr: String(error), ms: Math.round(performance.now() - started) });
    });
  });
}

async function dirSize(target) {
  try {
    const stat = await fs.stat(target);
    if (!stat.isDirectory()) return stat.size;
    const entries = await fs.readdir(target, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      total += await dirSize(path.join(target, entry.name));
    }
    return total;
  } catch {
    return 0;
  }
}

const libSizeCache = new Map();
async function libBytes(libs = []) {
  let total = 0;
  for (const lib of libs) {
    if (!libSizeCache.has(lib)) {
      let size = 0;
      for (const alias of LIB_ALIASES[lib] ?? [lib]) {
        size += await dirSize(path.join(ROOT, 'node_modules', ...alias.split('/')));
      }
      libSizeCache.set(lib, size);
    }
    total += libSizeCache.get(lib);
  }
  return total;
}

const describeCache = new Map();
async function describeBytes(tool) {
  if (!tool) return 0;
  if (!describeCache.has(tool)) {
    const probe = await runStep([PIXY, 'describe', tool, '--json'], ROOT);
    describeCache.set(tool, describeCacheRaw(probe));
  }
  return describeCache.get(tool);
}
function describeCacheRaw(probe) {
  return probe.code === 0 ? Buffer.byteLength(probe.stdout) : 0;
}

async function scriptBytes(steps) {
  let total = 0;
  for (const step of steps) {
    if (!String(step[0]).endsWith('.mjs')) continue;
    try {
      total += (await fs.stat(path.join(ROOT, step[0]))).size;
    } catch {
      // ignore missing script
    }
  }
  return total;
}

// Windows can keep a just-written file locked for a moment (AV scanners, sharp
// workers), so retry instead of failing the run on EBUSY/EPERM.
const rmrf = (target) => fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });

async function execute(task, profile, round = 1) {
  // The clean-room profiles run outside the repo, in a directory with no
  // node_modules, to model an agent sandbox that cannot install anything.
  // Each round gets its own directory: Windows keeps freshly written image files
  // locked for a moment, and unlinking them mid-run fails with EBUSY.
  const runDir = isClean(profile)
    ? path.join(os.tmpdir(), 'pixy-bench-clean', `${task.id}-${isPixy(profile) ? 'pixy' : 'baseline'}-r${round}`)
    : path.join(RUNS, `${task.id}-${profile}-r${round}`);
  await rmrf(runDir);
  await fs.mkdir(runDir, { recursive: true });
  await fs.cp(FIXTURES, runDir, { recursive: true });
  await fs.mkdir(path.join(runDir, 'out'), { recursive: true });

  const spec = isPixy(profile) ? task.pixy : task.baseline;
  const steps = [];
  for (const raw of spec.steps) {
    let argv;
    if (!raw[0].endsWith('.mjs')) {
      argv = [PIXY, ...raw];
    } else if (isClean(profile)) {
      const scriptName = path.basename(raw[0]);
      await fs.copyFile(path.join(ROOT, raw[0]), path.join(runDir, scriptName));
      argv = [path.join(runDir, scriptName), ...raw.slice(1)];
    } else {
      argv = [path.join(ROOT, raw[0]), ...raw.slice(1)];
    }
    steps.push(await runStep(argv, runDir));
  }

  return finalize(task, profile, runDir, steps);
}

async function finalize(task, profile, runDir, steps) {
  const toolkit = profile === 'mcp' || isPixy(profile);
  const spec = task.pixy;
  let verify = { ok: false, detail: 'not verified' };
  try {
    verify = await task.verify(runDir, { profile, toolkit, steps });
  } catch (error) {
    verify = { ok: false, detail: `verify threw: ${error.message}` };
  }

  const wallMs = steps.reduce((sum, step) => sum + step.ms, 0);
  const failedSteps = steps.filter((step) => step.code !== 0).length;
  const tools = toolkit ? (spec.tools ?? (spec.tool ? [spec.tool] : [])) : [];
  const docsBytes = (await Promise.all(tools.map((tool) => describeBytes(tool)))).reduce((a, b) => a + b, 0);
  const authoredBytes = toolkit
    ? spec.steps.reduce((sum, step) => sum + Buffer.byteLength(step.join(' ')), 0)
    : await scriptBytes(task.baseline.steps);
  const installBytes = toolkit ? 0 : await libBytes(task.baseline.libs);

  // Documented turn model (not a measurement): authoring a script costs turns,
  // installing a non-trivial library costs a turn, and the toolkit costs one
  // discovery call per task. Execution commands are added on top.
  let installTurns = 0;
  if (!toolkit) {
    for (const lib of task.baseline.libs ?? []) {
      if ((await libBytes([lib])) >= TURN_MODEL.bigLibBytes) installTurns++;
    }
  }
  const authoringTurns = toolkit ? 0 : Math.ceil(authoredBytes / TURN_MODEL.bytesPerAuthoringTurn);
  const discoveryTurns = toolkit ? 1 : 0;
  const modelledTurns = steps.length + authoringTurns + installTurns + discoveryTurns;

  return {
    task: task.id,
    profile,
    steps: steps.length,
    modelledTurns,
    wallMs,
    failedSteps,
    exitCodes: steps.map((step) => step.code),
    verify: { ok: Boolean(verify.ok), detail: String(verify.detail) },
    docsBytes,
    authoredBytes,
    installBytes,
    stdout: steps.map((step) => step.stdout).join('').slice(0, 2000),
    stderr: steps.map((step) => step.stderr).join('').slice(0, 2000),
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

async function coldStart() {
  const sample = async (argv) => {
    const runs = [];
    for (let i = 0; i < 5; i++) runs.push((await runStep(argv, ROOT)).ms);
    return median(runs);
  };
  return {
    pixyMs: await sample([PIXY, '--version']),
    nodeMs: await sample(['-e', '']),
  };
}

const fmtKb = (bytes) => (bytes / 1024).toFixed(1);
const fmtMb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
const tick = (ok) => (ok ? 'PASS' : 'FAIL');

async function main() {
  console.log(`Building fixtures in ${path.relative(ROOT, FIXTURES)} ...`);
  await buildFixtures(FIXTURES);
  // Best effort: a previous crashed run may still hold a handle on Windows.
  await rmrf(RUNS).catch(() => {});
  await rmrf(path.join(os.tmpdir(), 'pixy-bench-clean')).catch(() => {});

  const results = [];
  for (let round = 1; round <= repeat; round++) {
    if (repeat > 1) console.log(`\nRound ${round}/${repeat}`);
    for (const task of selectedTasks) {
      for (const profile of profiles) {
        if (profile === 'mcp') continue;
        const result = await execute(task, profile, round);
        results.push({ round, ...result });
        const line = `${tick(result.verify.ok)} ${task.id.padEnd(16)} ${profile.padEnd(8)} ${String(result.wallMs).padStart(6)} ms  ${result.verify.detail}`;
        console.log(line);
      }
    }
  }

  // MCP is measured differently on purpose: one `pixy mcp` process serves every
  // task, so the process startup is paid once instead of once per command.
  let mcpSetupMs = 0;
  if (profiles.includes('mcp')) {
    const client = await createMcpClient({ pixyPath: PIXY, cwd: BENCH });
    mcpSetupMs = client.setupMs;
    try {
      for (const task of selectedTasks) {
        const runDir = path.join(RUNS, `${task.id}-mcp`);
        await rmrf(runDir);
        await fs.mkdir(runDir, { recursive: true });
        await fs.cp(FIXTURES, runDir, { recursive: true });
        await fs.mkdir(path.join(runDir, 'out'), { recursive: true });
        const steps = [];
        for (const raw of task.pixy.steps) {
          const { toolId, args } = argvToCall(PIXY, raw, runDir);
          steps.push(await client.call(toolId, args));
        }
        const result = await finalize(task, 'mcp', runDir, steps);
        results.push({ round: 1, ...result });
        console.log(
          `${tick(result.verify.ok)} ${task.id.padEnd(16)} ${'mcp'.padEnd(8)} ${String(result.wallMs).padStart(6)} ms  ${result.verify.detail}`
        );
      }
    } finally {
      client.close();
    }
  }

  const startup = await coldStart();
  const generatedAt = new Date().toISOString();
  const environment = {
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpus: os.cpus().length,
    pixyVersion: (await runStep([PIXY, '--version'], ROOT)).stdout.trim(),
    coldStart: startup,
    mcpSetupMs,
  };

  const payload = { generatedAt, environment, repeat, fullRun, results };
  const resultFile = fullRun ? 'results.json' : 'results.partial.json';
  await fs.writeFile(path.join(BENCH, resultFile), JSON.stringify(payload, null, 2) + '\n');

  const wallOf = (runs) => median(runs.map((r) => r.wallMs));
  const rows = selectedTasks.map((task) => {
    const pixy = results.filter((r) => r.task === task.id && r.profile === 'pixy');
    const base = results.filter((r) => r.task === task.id && r.profile === 'baseline');
    const cell = (runs) => {
      if (runs.length === 0) return ['-', '-', '-', '-'];
      return [
        `${runs.every((r) => r.verify.ok) ? 'PASS' : 'FAIL'} ${runs[0].steps}`,
        String(runs[0].modelledTurns),
        `${wallOf(runs)} ms`,
        `${runs[0].authoredBytes} B`,
      ];
    };
    const [pixySteps, pixyTurns, pixyWall, pixyAuthored] = cell(pixy);
    const [baseSteps, baseTurns, baseWall, baseAuthored] = cell(base);
    const baseInstall = base.length ? fmtMb(base[0].installBytes) : '-';
    const pixyDocs = pixy.length ? `${fmtKb(pixy[0].docsBytes)} kB` : '-';
    return `| ${task.id} | ${pixySteps} | ${pixyTurns} | ${pixyWall} | ${pixyAuthored} | ${pixyDocs} | ${baseSteps} | ${baseTurns} | ${baseWall} | ${baseAuthored} | ${baseInstall} MB |`;
  });

  const cleanRuns = results.filter((r) => isClean(r.profile));
  const cleanRows = selectedTasks
    .map((task) => {
      const pixyRun = cleanRuns.find((r) => r.task === task.id && isPixy(r.profile));
      const baseRun = cleanRuns.find((r) => r.task === task.id && !isPixy(r.profile));
      if (!pixyRun && !baseRun) return null;
      const reason = (run) => {
        const notFound = run.stderr.match(/Cannot find package '([^']+)'/);
        if (notFound) return `missing \`${notFound[1]}\``;
        const firstError = (run.stderr.split('\n').find((line) => line.trim().length > 0) ?? '').replace(/\s+/g, ' ').trim();
        return (firstError || run.verify.detail).replace(/\|/g, '\\|').slice(0, 80);
      };
      return `| ${task.id} | ${pixyRun ? tick(pixyRun.verify.ok) : '-'} | ${baseRun ? tick(baseRun.verify.ok) : '-'} | ${baseRun ? `${fmtMb(baseRun.installBytes)} MB` : '-'} | ${baseRun && !baseRun.verify.ok ? reason(baseRun) : 'needs no install'} |`;
    })
    .filter(Boolean);
  const cleanPixy = cleanRuns.filter((r) => isPixy(r.profile));
  const cleanBase = cleanRuns.filter((r) => !isPixy(r.profile));
  const passedTasks = (runs) =>
    selectedTasks.filter((task) => {
      const taskRuns = runs.filter((r) => r.task === task.id);
      return taskRuns.length > 0 && taskRuns.every((r) => r.verify.ok);
    }).length;
  const attemptedTasks = (runs) => selectedTasks.filter((task) => runs.some((r) => r.task === task.id)).length;
  const cleanSection = cleanRows.length
    ? `
## Clean room: no install allowed

Every task re-run outside the repo, in an empty directory with no reachable
\`node_modules\`. This models an agent sandbox that cannot install anything.

| Task | pixy | baseline script | install needed | baseline first error |
|---|---|---|---|---|
${cleanRows.join('\n')}

pixy: **${passedTasks(cleanPixy)}/${attemptedTasks(cleanPixy)} pass** with zero installs.
Baseline scripts: **${passedTasks(cleanBase)}/${attemptedTasks(cleanBase)} pass** — only the ones with no dependency survive.
`
    : '';

  // Totals use one median per task, so --repeat does not multiply them.
  const totals = (profile) => {
    const perTask = selectedTasks.map((task) => results.filter((r) => r.task === task.id && r.profile === profile));
    const present = perTask.filter((runs) => runs.length > 0);
    if (present.length === 0) return null;
    return {
      wallMs: present.reduce((sum, runs) => sum + wallOf(runs), 0),
      steps: present.reduce((sum, runs) => sum + runs[0].steps, 0),
      turns: present.reduce((sum, runs) => sum + runs[0].modelledTurns, 0),
      ok: present.filter((runs) => runs.every((r) => r.verify.ok)).length,
      total: present.length,
    };
  };
  const pixyTotals = totals('pixy');
  const baseTotals = totals('baseline');
  const mcpTotals = totals('mcp');
  const mcpSection =
    mcpTotals && pixyTotals && baseTotals
      ? `
## Execution layer: one process or many

The same ${pixyTotals.steps} tool calls, executed three ways. Startup is isolated
here: the MCP server is spawned once for all ${mcpTotals.total} tasks.

| path | processes | calls | wall |
|---|---|---|---|
| pixy CLI | ${pixyTotals.steps} | ${pixyTotals.steps} | ${pixyTotals.wallMs} ms |
| pixy MCP (one server) | 1 | ${mcpTotals.steps} | ${mcpTotals.wallMs} ms |
| baseline script | ${baseTotals.steps} | ${baseTotals.steps} | ${baseTotals.wallMs} ms |

MCP setup (spawn + initialize): ${mcpSetupMs} ms. Correctness under MCP:
${mcpTotals.ok}/${mcpTotals.total} pass.
`
      : '';

  const unionLibs = [...new Set(selectedTasks.flatMap((task) => task.baseline.libs ?? []))];
  const installUnion = await libBytes(unionLibs);
  const sumOf = (runs, pick) => runs.reduce((sum, run) => sum + pick(run), 0);
  // One run per task for the byte counts; wall time comes from the medians.
  const firstRuns = (profile) =>
    selectedTasks.map((task) => results.find((r) => r.task === task.id && r.profile === profile)).filter(Boolean);
  const pixyRuns = firstRuns('pixy');
  const baseRuns = firstRuns('baseline');
  const summary = [
    pixyTotals
      ? `- pixy: ${pixyTotals.steps} commands, ${pixyTotals.turns} modelled turns, ${pixyTotals.wallMs} ms, ${fmtKb(sumOf(pixyRuns, (r) => r.authoredBytes))} kB of command text, ${fmtKb(sumOf(pixyRuns, (r) => r.docsBytes))} kB of docs to read, 0 MB install`
      : null,
    baseTotals
      ? `- baseline: ${baseTotals.steps} commands, ${baseTotals.turns} modelled turns, ${baseTotals.wallMs} ms, ${fmtKb(sumOf(baseRuns, (r) => r.authoredBytes))} kB of script to author, ${fmtMb(installUnion)} MB of libraries to install`
      : null,
    mcpTotals
      ? `- pixy over MCP: 1 process, ${mcpTotals.steps} tool calls, ${mcpTotals.wallMs} ms (+${mcpSetupMs} ms setup), ${mcpTotals.ok}/${mcpTotals.total} pass`
      : null,
    cleanBase.length
      ? `- clean room (no install): pixy ${passedTasks(cleanPixy)}/${attemptedTasks(cleanPixy)} pass, baseline scripts ${passedTasks(cleanBase)}/${attemptedTasks(cleanBase)} pass`
      : null,
  ]
    .filter(Boolean)
    .join('\n');

  const md = `# Agent toolkit benchmark

Generated: ${generatedAt}
Node ${environment.node} · ${environment.platform} · pixy ${environment.pixyVersion} · ${environment.cpus} CPUs
Cold start (median of 5): pixy \`--version\` ${startup.pixyMs} ms, bare \`node -e ''\` ${startup.nodeMs} ms
Runs per task: ${repeat}. Wall time is the median of those runs; correctness must
hold on every run.

Each task runs in a clean copy of the same fixtures: through the pixy CLI, through
the throwaway script an agent has to author instead, through one shared MCP server,
and CLI vs script again in a clean room with no \`node_modules\` reachable.
"steps" = commands executed (a proxy for tool calls/turns), "turns" = documented
model: steps + one discovery call per pixy task, or steps + authoring + install
turns for the baseline. "wall" = wall-clock of the commands including process
startup, "code" = bytes the agent must produce, "install" = approximate
\`node_modules\` footprint of the libraries the script needs.

| Task | pixy steps | pixy turns | pixy wall | pixy code | docs read (pixy) | script steps | script turns | script wall | script code | script install |
|---|---|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
${pixyTotals && baseTotals ? `| **total** | **${pixyTotals.steps} (${pixyTotals.ok}/${pixyTotals.total} pass)** | **${pixyTotals.turns}** | **${pixyTotals.wallMs} ms** | | | **${baseTotals.steps} (${baseTotals.ok}/${baseTotals.total} pass)** | **${baseTotals.turns}** | **${baseTotals.wallMs} ms** | | |` : ''}
${cleanSection}
${mcpSection}
## Summary

${summary}

Process startup is what decides the CLI numbers: every pixy command pays ~${startup.pixyMs} ms
before doing work, and some commands do extra work on purpose (quality mapping,
schema-aware conversion, entropy scanning). That is why the CLI loses on wall time
and the MCP server wins: one process, ${mcpTotals ? mcpTotals.steps : 0} calls. The real
win is still what the agent does not have to do: author code, install libraries,
and debug them.

## What this does and does not measure

- Measured: correctness on real fixtures, commands executed, wall time, code the
  agent must produce, install footprint, and the bytes of \`pixy describe\` an
  agent must read to learn the flags.
- Not measured: LLM tokens and turns. A human or an agent can run the prompts in
  \`bench/prompts.md\` to add that layer; the runner intentionally stays offline
  and model-free so the numbers are reproducible.
- Baseline scripts are the best case for the baseline: they are short, run with
  libraries already installed in this repo, and the agent is assumed to know the
  APIs. A real agent would first install those libraries and debug them.
`;

  if (fullRun) {
    await fs.writeFile(path.join(BENCH, 'RESULTS.md'), md);
    console.log(`\nWrote bench/${resultFile} and bench/RESULTS.md`);
  } else {
    console.log(`\nWrote bench/${resultFile} (RESULTS.md only updates on a full run)`);
  }
  if (pixyTotals && baseTotals) {
    console.log(
      `pixy: ${pixyTotals.steps} cmds, ${pixyTotals.wallMs} ms, ${pixyTotals.ok}/${pixyTotals.total} pass | baseline: ${baseTotals.steps} cmds, ${baseTotals.wallMs} ms, ${baseTotals.ok}/${baseTotals.total} pass`
    );
  }
  // Clean-room baseline failures are the expected outcome, not a regression.
  process.exitCode = results.some((r) => r.profile !== 'baseline-clean' && !r.verify.ok) ? 1 : 0;
}

await main();
