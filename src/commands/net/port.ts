import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import { ExitCode, PixyError } from '../../core/errors.js';
import { ToolHandler } from '../../core/types.js';

const execFileAsync = promisify(execFile);

export interface PortEntry {
  port: number;
  address: string;
  pid: number;
  processName: string;
}

function findFreePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen({ port: 0, host }, () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Failed to determine free port.')));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function resolveWindowsProcessNames(pids: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>();
  const unique = Array.from(new Set(pids.filter((p) => p > 0)));
  if (unique.length === 0) return map;

  const parseCsv = (csv: string) => {
    for (const line of csv.replace(/\r\n/g, '\n').split('\n')) {
      const m = line.match(/^"([^"]+)","(\d+)"/);
      if (m) {
        map.set(Number(m[2]), m[1]);
      }
    }
  };

  if (unique.length <= 5) {
    await Promise.all(
      unique.map(async (pid) => {
        try {
          const { stdout } = await execFileAsync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
            encoding: 'utf8',
          });
          parseCsv(stdout);
        } catch {
          // ignore
        }
      })
    );
  } else {
    try {
      const { stdout } = await execFileAsync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      parseCsv(stdout);
    } catch {
      // ignore
    }
  }
  return map;
}

async function listListeningPorts(targetPort?: number): Promise<PortEntry[]> {
  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
    const rawEntries: { port: number; address: string; pid: number }[] = [];

    for (const rawLine of stdout.replace(/\r\n/g, '\n').split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('TCP')) continue;
      const parts = line.split(/\s+/);
      if (parts.length < 5) continue;
      if (parts[3] !== 'LISTENING' && parts[2] !== '0.0.0.0:0' && parts[2] !== '[::]:0') continue;

      const localAddr = parts[1];
      const colonIdx = localAddr.lastIndexOf(':');
      if (colonIdx === -1) continue;
      const port = Number(localAddr.slice(colonIdx + 1));
      const pid = Number(parts[4]);
      if (!Number.isFinite(port) || !Number.isFinite(pid)) continue;
      if (targetPort !== undefined && port !== targetPort) continue;

      rawEntries.push({ port, address: localAddr, pid });
    }

    const names = await resolveWindowsProcessNames(rawEntries.map((e) => e.pid));
    return rawEntries.map((e) => ({
      ...e,
      processName: names.get(e.pid) ?? 'unknown',
    }));
  }

  if (process.platform === 'linux') {
    try {
      const { stdout } = await execFileAsync('ss', ['-H', '-ltnp'], { encoding: 'utf8' });
      const results: PortEntry[] = [];
      for (const line of stdout.split('\n')) {
        if (!line.trim()) continue;
        const parts = line.trim().split(/\s+/);
        const localAddr = parts[3] ?? '';
        const colonIdx = localAddr.lastIndexOf(':');
        if (colonIdx === -1) continue;
        const port = Number(localAddr.slice(colonIdx + 1));
        if (targetPort !== undefined && port !== targetPort) continue;
        const usersCol = parts.slice(5).join(' ');
        const m = usersCol.match(/\("([^"]+)",pid=(\d+)/);
        results.push({
          port,
          address: localAddr,
          pid: m ? Number(m[2]) : 0,
          processName: m ? m[1] : 'unknown',
        });
      }
      return results;
    } catch {
      // Fallback to lsof below
    }
  }

  // macOS or Linux fallback via lsof -F pcn
  const lsofArgs = targetPort !== undefined
    ? ['-nP', `-iTCP:${targetPort}`, '-sTCP:LISTEN', '-F', 'pcn']
    : ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn'];

  try {
    const { stdout } = await execFileAsync('lsof', lsofArgs, { encoding: 'utf8' });
    const results: PortEntry[] = [];
    let curPid = 0;
    let curCmd = 'unknown';

    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const tag = line[0];
      const val = line.slice(1);
      if (tag === 'p') curPid = Number(val);
      else if (tag === 'c') curCmd = val;
      else if (tag === 'n') {
        const colonIdx = val.lastIndexOf(':');
        const port = colonIdx !== -1 ? Number(val.slice(colonIdx + 1)) : NaN;
        if (Number.isFinite(port) && (targetPort === undefined || port === targetPort)) {
          results.push({ port, address: val, pid: curPid, processName: curCmd });
        }
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function killPid(pid: number, force: boolean, tree: boolean): Promise<void> {
  const minSafePid = process.platform === 'win32' ? 5 : 2;
  if (pid < minSafePid) {
    throw new PixyError(`Refusing to kill protected system PID ${pid}.`, {
      code: 'FORBIDDEN_PID',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  if (process.platform === 'win32') {
    const args = ['/PID', String(pid)];
    if (force) args.push('/F');
    if (tree) args.push('/T');
    await execFileAsync('taskkill', args, { encoding: 'utf8' });
    return;
  }

  process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
}

export const handler: ToolHandler = async (args) => {
  if (args.free) {
    const host = typeof args.host === 'string' ? args.host : '127.0.0.1';
    const port = await findFreePort(host);
    return {
      data: { port, host },
      text: `Free port: ${port} (${host})`,
    };
  }

  const targetPort = args.port !== undefined && args.port !== '' ? Number(args.port) : undefined;
  if (targetPort !== undefined && (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535)) {
    throw new PixyError('Port must be an integer between 1 and 65535.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const listeners = await listListeningPorts(targetPort);

  if (args.kill) {
    if (targetPort === undefined) {
      throw new PixyError('Specify a <port> to use --kill.', {
        code: 'MISSING_ARGUMENT',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const pids = Array.from(new Set(listeners.map((l) => l.pid).filter((p) => p > 0)));
    if (pids.length === 0) {
      return {
        data: { port: targetPort, killedPids: [], found: false },
        text: `No listening process found on port ${targetPort}.`,
      };
    }
    for (const pid of pids) {
      await killPid(pid, Boolean(args.force), Boolean(args.tree));
    }
    return {
      data: { port: targetPort, killedPids: pids, found: true },
      text: `Killed process(es) on port ${targetPort}: PID ${pids.join(', ')}`,
    };
  }

  const lines =
    listeners.length === 0
      ? [targetPort !== undefined ? `Port ${targetPort} is free (not listening).` : 'No listening TCP ports found.']
      : [
          `Listening TCP ports (${listeners.length}):`,
          ...listeners.map(
            (l) => `  :${String(l.port).padEnd(6)} PID ${String(l.pid).padEnd(7)} ${l.processName.padEnd(20)} (${l.address})`
          ),
        ];

  return {
    data: {
      port: targetPort ?? null,
      inUse: listeners.length > 0,
      listeners,
    },
    text: lines.join('\n'),
  };
};
