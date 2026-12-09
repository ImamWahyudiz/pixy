// Minimal MCP client for the benchmark: one long-lived `pixy mcp` process,
// newline-delimited JSON-RPC on stdio. Measures the agent path where the
// toolkit is loaded once and every task is just a tool call.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { FIXTURE_NAMES } from './fixtures.mjs';

const FIXTURE_SET = new Set(FIXTURE_NAMES);

export async function createMcpClient({ pixyPath, cwd }) {
  const child = spawn(process.execPath, [pixyPath, 'mcp'], {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const pending = new Map();
  let nextId = 1;
  let buffer = '';
  let stderr = '';

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => (stderr += chunk));
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const waiter = message.id !== undefined ? pending.get(message.id) : undefined;
      if (waiter) {
        pending.delete(message.id);
        waiter(message);
      }
    }
  });

  const request = (method, params, timeoutMs = 180_000) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP request timed out: ${method}`));
      }, timeoutMs);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  const setupStart = performance.now();
  await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'pixy-bench', version: '1.0.0' },
  });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const setupMs = Math.round(performance.now() - setupStart);

  return {
    setupMs,
    stderr: () => stderr,
    async call(toolId, args) {
      const started = performance.now();
      const message = await request('tools/call', { name: 'pixy_run', arguments: { toolId, args } });
      const ms = Math.round(performance.now() - started);
      const result = message.result ?? {};
      const text = (result.content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
      let ok = !result.isError;
      try {
        const envelope = JSON.parse(text);
        if (envelope && envelope.ok === false) ok = false;
      } catch {
        // non-JSON text is fine
      }
      return { code: ok ? 0 : 1, stdout: text, stderr: '', ms };
    },
    close() {
      child.stdin.end();
      setTimeout(() => child.kill(), 500).unref?.();
    },
  };
}

const describeCache = new Map();

/** Positional arg names + option flag→key mapping, from `pixy describe`. */
function describe(pixyPath, toolId) {
  if (!describeCache.has(toolId)) {
    const probe = spawnSync(process.execPath, [pixyPath, 'describe', toolId, '--json'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (probe.status !== 0) throw new Error(`describe ${toolId} failed: ${probe.stderr}`);
    describeCache.set(toolId, JSON.parse(probe.stdout).data);
  }
  return describeCache.get(toolId);
}

const toAbsolute = (value, dir) => {
  if (typeof value !== 'string' || value === '-' || path.isAbsolute(value)) return value;
  if (value.startsWith('out/') || value.startsWith('out\\')) return path.join(dir, value);
  if (!value.includes('/') && !value.includes('\\') && FIXTURE_SET.has(value)) return path.join(dir, value);
  return value;
};

/** Turn `['img','compress','photo.png','-f','webp',...]` into a tool call. */
export function argvToCall(pixyPath, argv, dir) {
  const toolId = `${argv[0]}.${argv[1]}`;
  const meta = describe(pixyPath, toolId);
  const args = {};
  let positional = 0;
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('-')) {
      // Global flags: MCP always answers with the JSON envelope.
      if (token === '--json' || token === '--verbose') continue;
      const option = (meta.options ?? []).find((opt) => opt.flags.split(/[\s,]+/).includes(token));
      if (!option) throw new Error(`Unknown flag ${token} for ${toolId}`);
      if (option.type === 'boolean') {
        args[option.key] = true;
        continue;
      }
      const value = argv[++i];
      args[option.key] = option.type === 'number' ? Number(value) : toAbsolute(value, dir);
    } else {
      const arg = (meta.args ?? [])[positional++];
      if (!arg) throw new Error(`Unexpected positional ${token} for ${toolId}`);
      args[arg.name] = toAbsolute(token, dir);
    }
  }
  return { toolId, args };
}
