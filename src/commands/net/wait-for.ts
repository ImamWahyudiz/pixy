import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkTcp(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

async function checkHttp(
  url: string,
  timeoutMs: number,
  expectedStatus?: number
): Promise<{ ok: boolean; status?: number }> {
  try {
    const res = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(Math.min(3000, Math.max(50, timeoutMs))) });
    if (expectedStatus !== undefined) {
      return { ok: res.status === expectedStatus, status: res.status };
    }
    return { ok: res.status >= 200 && res.status < 300, status: res.status };
  } catch {
    return { ok: false };
  }
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawTarget = String(args.target ?? '').trim();
  if (!rawTarget) {
    throw new PixyError('Missing required argument: target', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Examples: tcp://127.0.0.1:3000, http://localhost:3000/health, file:dist/index.js',
    });
  }

  const timeoutMs = args.timeout !== undefined ? Number(args.timeout) : 30_000;
  const intervalMs = args.interval !== undefined ? Number(args.interval) : 250;
  const expectedStatus = args.status !== undefined ? Number(args.status) : undefined;

  const start = Date.now();
  let attempts = 0;

  while (true) {
    ctx.signal?.throwIfAborted();
    attempts++;
    const remainingMs = Math.max(0, timeoutMs - (Date.now() - start));
    let ready = false;
    let detail = '';

    if (rawTarget.startsWith('http://') || rawTarget.startsWith('https://')) {
      const res = await checkHttp(rawTarget, remainingMs, expectedStatus);
      ready = res.ok;
      detail = res.status !== undefined ? `status ${res.status}` : 'unreachable';
    } else if (rawTarget.startsWith('file:')) {
      const filePath = path.resolve(cleanPath(rawTarget.slice(5)));
      try {
        await fs.access(filePath);
        ready = true;
        detail = filePath;
      } catch {
        ready = false;
      }
    } else {
      const cleaned = rawTarget.replace(/^tcp:\/\//i, '');
      const colonIdx = cleaned.lastIndexOf(':');
      if (colonIdx === -1) {
        throw new PixyError(`Invalid wait-for target: ${rawTarget}`, {
          code: 'INVALID_TARGET',
          exitCode: ExitCode.INPUT_ERROR,
          hint: 'Use host:port, tcp://host:port, http(s)://url, or file:path.',
        });
      }
      const host = cleaned.slice(0, colonIdx).replace(/^\[|\]$/g, '') || '127.0.0.1';
      const port = Number(cleaned.slice(colonIdx + 1));
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new PixyError(`Invalid TCP port in target: ${rawTarget}`, {
          code: 'INVALID_TARGET',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      ready = await checkTcp(host, port, Math.min(2000, Math.max(50, remainingMs)));
      detail = `${host}:${port}`;
    }

    const elapsedMs = Date.now() - start;
    if (ready) {
      return {
        data: { target: rawTarget, ready: true, elapsedMs, attempts, detail },
        text: `Ready: ${rawTarget} (${elapsedMs}ms, ${attempts} attempt(s))`,
      };
    }

    if (elapsedMs >= timeoutMs) {
      throw new PixyError(`Timed out waiting for ${rawTarget} after ${elapsedMs}ms`, {
        code: 'WAIT_TIMEOUT',
        exitCode: ExitCode.INPUT_ERROR,
        hint: `Increase --timeout (currently ${timeoutMs}ms) or check the target service.`,
      });
    }

    const sleepMs = Math.min(intervalMs, Math.max(0, timeoutMs - elapsedMs));
    if (sleepMs > 0) {
      await sleep(sleepMs);
    }
  }
};
