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
import { tasks } from './tasks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BENCH = path.join(ROOT, 'bench');
const WORK = path.join(BENCH, '.work');
const FIXTURES = path.join(WORK, 'fixtures');
const RUNS = path.join(WORK, 'runs');
const PIXY = path.join(ROOT, 'dist', 'index.js');
const STEP_TIMEOUT_MS = 180_000;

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
const profileFilter = option('profile', 'both');
const taskFilter = option('task', '');
const repeat = Math.max(1, Number(option('repeat', '1')) || 1);
const fullRun = !taskFilter && profileFilter === 'both';

const selectedTasks = taskFilter ? tasks.filter((task) => task.id === taskFilter) : tasks;
if (selectedTasks.length === 0) {
  console.error(`Unknown task "${taskFilter}". Known: ${tasks.map((t) => t.id).join(', ')}`);
  process.exit(1);
}
const profiles = profileFilter === 'both' ? ['pixy', 'baseline'] : [profileFilter];
if (profiles.some((p) => p !== 'pixy' && p !== 'baseline')) {
  console.error('--profile must be pixy, baseline or both');
  process.exit(1);
}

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

async function execute(task, profile) {
  const runDir = path.join(RUNS, `${task.id}-${profile}`);
  await fs.rm(runDir, { recursive: true, force: true });
  await fs.mkdir(runDir, { recursive: true });
  await fs.cp(FIXTURES, runDir, { recursive: true });
  await fs.mkdir(path.join(runDir, 'out'), { recursive: true });

  const spec = profile === 'pixy' ? task.pixy : task.baseline;
  const steps = [];
  for (const raw of spec.steps) {
    const argv = raw[0].endsWith('.mjs') ? [path.join(ROOT, raw[0]), ...raw.slice(1)] : [PIXY, ...raw];
    steps.push(await runStep(argv, runDir));
  }

  let verify = { ok: false, detail: 'not verified' };
  try {
    verify = await task.verify(runDir, { profile, steps });
  } catch (error) {
    verify = { ok: false, detail: `verify threw: ${error.message}` };
  }

  const wallMs = steps.reduce((sum, step) => sum + step.ms, 0);
  const failedSteps = steps.filter((step) => step.code !== 0).length;
  return {
    task: task.id,
    profile,
    steps: steps.length,
    wallMs,
    failedSteps,
    exitCodes: steps.map((step) => step.code),
    verify: { ok: Boolean(verify.ok), detail: String(verify.detail) },
    // Cost paid outside the measured execution: docs to read vs code to author.
    docsBytes: profile === 'pixy' ? await describeBytes(spec.tool) : 0,
    authoredBytes:
      profile === 'pixy'
        ? spec.steps.reduce((sum, step) => sum + Buffer.byteLength(step.join(' ')), 0)
        : await scriptBytes(spec.steps),
    installBytes: profile === 'baseline' ? await libBytes(task.baseline.libs) : 0,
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
  await fs.rm(RUNS, { recursive: true, force: true });

  const results = [];
  for (let round = 1; round <= repeat; round++) {
    if (repeat > 1) console.log(`\nRound ${round}/${repeat}`);
    for (const task of selectedTasks) {
      for (const profile of profiles) {
        const result = await execute(task, profile);
        results.push({ round, ...result });
        const line = `${tick(result.verify.ok)} ${task.id.padEnd(16)} ${profile.padEnd(8)} ${String(result.wallMs).padStart(6)} ms  ${result.verify.detail}`;
        console.log(line);
      }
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
  };

  const payload = { generatedAt, environment, repeat, fullRun, results };
  const resultFile = fullRun ? 'results.json' : 'results.partial.json';
  await fs.writeFile(path.join(BENCH, resultFile), JSON.stringify(payload, null, 2) + '\n');

  const rows = selectedTasks.map((task) => {
    const pixy = results.filter((r) => r.task === task.id && r.profile === 'pixy');
    const base = results.filter((r) => r.task === task.id && r.profile === 'baseline');
    const cell = (runs) => {
      if (runs.length === 0) return ['-', '-', '-'];
      const average = Math.round(runs.reduce((s, r) => s + r.wallMs, 0) / runs.length);
      return [
        runs.map((r) => `${tick(r.verify.ok)} ${r.steps}`).join(' / '),
        `${average} ms`,
        runs.map((r) => `${r.authoredBytes} B`).join(' / '),
      ];
    };
    const [pixySteps, pixyWall, pixyAuthored] = cell(pixy);
    const [baseSteps, baseWall, baseAuthored] = cell(base);
    const baseInstall = base.length ? fmtMb(base.reduce((s, r) => s + r.installBytes, 0) / base.length) : '-';
    const pixyDocs = pixy.length ? `${fmtKb(pixy[0].docsBytes)} kB` : '-';
    return `| ${task.id} | ${pixySteps} | ${pixyWall} | ${pixyAuthored} | ${pixyDocs} | ${baseSteps} | ${baseWall} | ${baseAuthored} | ${baseInstall} MB |`;
  });

  const totals = (profile) => {
    const runs = results.filter((r) => r.profile === profile);
    if (runs.length === 0) return null;
    return {
      wallMs: runs.reduce((s, r) => s + r.wallMs, 0),
      steps: runs.reduce((s, r) => s + r.steps, 0),
      ok: runs.filter((r) => r.verify.ok).length,
      total: runs.length,
    };
  };
  const pixyTotals = totals('pixy');
  const baseTotals = totals('baseline');

  const unionLibs = [...new Set(selectedTasks.flatMap((task) => task.baseline.libs ?? []))];
  const installUnion = await libBytes(unionLibs);
  const sumOf = (runs, pick) => runs.reduce((sum, run) => sum + pick(run), 0);
  const pixyRuns = results.filter((r) => r.profile === 'pixy');
  const baseRuns = results.filter((r) => r.profile === 'baseline');
  const summary = [
    pixyRuns.length
      ? `- pixy: ${sumOf(pixyRuns, (r) => r.steps)} commands, ${sumOf(pixyRuns, (r) => r.wallMs)} ms, ${fmtKb(sumOf(pixyRuns, (r) => r.authoredBytes))} kB of command text, ${fmtKb(sumOf(pixyRuns, (r) => r.docsBytes))} kB of docs to read, 0 MB install`
      : null,
    baseRuns.length
      ? `- baseline: ${sumOf(baseRuns, (r) => r.steps)} commands, ${sumOf(baseRuns, (r) => r.wallMs)} ms, ${fmtKb(sumOf(baseRuns, (r) => r.authoredBytes))} kB of script to author, ${fmtMb(installUnion)} MB of libraries to install`
      : null,
  ]
    .filter(Boolean)
    .join('\n');

  const md = `# Agent toolkit benchmark

Generated: ${generatedAt}
Node ${environment.node} · ${environment.platform} · pixy ${environment.pixyVersion} · ${environment.cpus} CPUs
Cold start (median of 5): pixy \`--version\` ${startup.pixyMs} ms, bare \`node -e ''\` ${startup.nodeMs} ms

Each task runs twice in a clean copy of the same fixtures: once through pixy, once
through the throwaway script an agent has to author and run instead.
"steps" = commands executed (a proxy for tool calls/turns), "wall" = wall-clock
time of those commands including process startup, "script" = bytes the agent must
write, "install" = approximate node_modules footprint of the library the script
needs.

| Task | pixy steps | pixy wall | pixy code | docs read (pixy) | script steps | script wall | script code | script install |
|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
${pixyTotals && baseTotals ? `| **total** | **${pixyTotals.steps} (${pixyTotals.ok}/${pixyTotals.total} pass)** | **${pixyTotals.wallMs} ms** | | | **${baseTotals.steps} (${baseTotals.ok}/${baseTotals.total} pass)** | **${baseTotals.wallMs} ms** | | |` : ''}

## Summary

${summary}

Wall time is the one metric where the toolkit does not win: every pixy command pays
~${startup.pixyMs} ms of Node process startup before doing work, and some commands do
extra work on purpose (quality mapping, schema-aware conversion, entropy scanning).
The win is in what the agent does not have to do: author code, install libraries,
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
  process.exitCode = results.some((r) => !r.verify.ok) ? 1 : 0;
}

await main();
