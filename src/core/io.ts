import fs from 'node:fs/promises';
import path from 'node:path';
import pc from 'picocolors';
import { ExitCode, type ExitCodeValue, PixyError, toPixyError } from './errors.js';
import type { JsonErrorEnvelope, JsonSuccessEnvelope, ToolContext, ToolRegistryLike, ToolResult } from './types.js';

const stdioGuard = {
  blockStdin: false,
  blockStdout: false,
};

export function setStdioGuard(opts: { blockStdin?: boolean; blockStdout?: boolean }): void {
  if (opts.blockStdin !== undefined) stdioGuard.blockStdin = opts.blockStdin;
  if (opts.blockStdout !== undefined) stdioGuard.blockStdout = opts.blockStdout;
}

/**
 * Strips surrounding whitespace and matching quotes (e.g., Windows Explorer drag-and-drop paths).
 */
export function cleanPath(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function isJsonMode(flag?: boolean): boolean {
  return Boolean(flag) || process.env.PIXY_OUTPUT === 'json' || process.env.PIXY_JSON === '1';
}

export function isInteractiveTTY(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI;
}

export function createToolContext(
  registry: ToolRegistryLike,
  opts: {
    json?: boolean;
    verbose?: boolean;
    noClobber?: boolean;
    autoInstall?: boolean;
    warnings?: string[];
    signal?: AbortSignal;
  } = {}
): ToolContext {
  const json = isJsonMode(opts.json);
  const isTTY = isInteractiveTTY();
  const warnings = opts.warnings ?? [];

  return {
    json,
    verbose: Boolean(opts.verbose),
    noClobber: Boolean(opts.noClobber),
    autoInstall: Boolean(opts.autoInstall) || process.env.PIXY_AUTO_INSTALL === '1',
    isTTY,
    registry,
    signal: opts.signal,
    log(msg: string) {
      if (json) {
        process.stderr.write(`${msg}\n`);
      } else if (opts.verbose) {
        process.stderr.write(`${msg}\n`);
      }
    },
    warn(msg: string) {
      warnings.push(msg);
      if (!json) {
        const formatted = isTTY ? pc.yellow(`Warning: ${msg}`) : `Warning: ${msg}`;
        process.stderr.write(`${formatted}\n`);
      }
    },
  };
}

export async function readStdinBuffer(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function readInputBuffer(inputPath: string): Promise<Buffer> {
  if (inputPath === '-') {
    if (stdioGuard.blockStdin) {
      throw new PixyError('Stdin ("-") is not supported in MCP mode. Provide a file path instead.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    return readStdinBuffer();
  }
  const resolved = path.resolve(cleanPath(inputPath));
  try {
    return await fs.readFile(resolved);
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT') {
      throw new PixyError(`Input file not found: ${resolved}`, {
        code: 'INPUT_NOT_FOUND',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Verify the file path and try again.',
        cause: err,
      });
    }
    throw err;
  }
}

export async function readInputText(inputPath: string): Promise<string> {
  return decodeText(await readInputBuffer(inputPath));
}

/** Decodes UTF-8, or UTF-16 with a byte order mark (what "> file" writes in Windows PowerShell). */
export function decodeText(buf: Buffer): string {
  const encoding = buf[0] === 0xff && buf[1] === 0xfe ? 'utf-16le' : buf[0] === 0xfe && buf[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(buf);
}

export function normalizeUtf8Lf(text: string): string {
  const noBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return noBom.replace(/\r\n/g, '\n');
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function writeOutputBuffer(
  outputPath: string,
  data: Buffer,
  noClobber: boolean
): Promise<string | null> {
  if (outputPath === '-') {
    if (stdioGuard.blockStdout) {
      throw new PixyError('Stdout ("-") cannot be used in --json or MCP mode. Omit output or provide a file path.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    process.stdout.write(data);
    return null;
  }
  const resolved = path.resolve(cleanPath(outputPath));
  if (noClobber && (await fileExists(resolved))) {
    throw new PixyError(`Output file already exists (--no-clobber): ${resolved}`, {
      code: 'OUTPUT_EXISTS',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Omit --no-clobber to overwrite, or specify a different -o path.',
    });
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, data);
  return resolved;
}

export async function writeOutputText(
  outputPath: string,
  text: string,
  noClobber: boolean
): Promise<string | null> {
  const normalized = normalizeUtf8Lf(text);
  return writeOutputBuffer(outputPath, Buffer.from(normalized, 'utf8'), noClobber);
}

export function emitSuccess<T>(
  toolId: string,
  result: ToolResult<T>,
  opts: { json: boolean; isTTY: boolean; durationMs: number; collectedWarnings?: string[] }
): void {
  const warnings = [...(opts.collectedWarnings ?? []), ...(result.warnings ?? [])];
  if (opts.json) {
    const envelope: JsonSuccessEnvelope<T> = {
      ok: true,
      tool: toolId,
      data: result.data,
      warnings,
      meta: {
        durationMs: opts.durationMs,
        ...(result.truncated !== undefined ? { truncated: result.truncated } : {}),
      },
    };
    process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
    return;
  }

  if (result.text.length > 0) {
    process.stdout.write(result.text.endsWith('\n') ? result.text : `${result.text}\n`);
  }
}

export function emitError(
  toolId: string,
  err: unknown,
  opts: { json: boolean; isTTY: boolean; durationMs: number; collectedWarnings?: string[] }
): ExitCodeValue {
  const pixyErr = toPixyError(err);
  const warnings = opts.collectedWarnings ?? [];

  if (opts.json) {
    const envelope: JsonErrorEnvelope = {
      ok: false,
      tool: toolId,
      error: {
        code: pixyErr.code,
        message: pixyErr.message,
        ...(pixyErr.line !== undefined ? { line: pixyErr.line } : {}),
        ...(pixyErr.column !== undefined ? { column: pixyErr.column } : {}),
        ...(pixyErr.hint !== undefined ? { hint: pixyErr.hint } : {}),
      },
      warnings,
      meta: {
        durationMs: opts.durationMs,
      },
    };
    process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
    return pixyErr.exitCode;
  }

  const msg = opts.isTTY ? pc.red(`Error [${pixyErr.code}]: ${pixyErr.message}`) : `Error [${pixyErr.code}]: ${pixyErr.message}`;
  process.stderr.write(`${msg}\n`);
  if (pixyErr.line !== undefined) {
    const loc = pixyErr.column !== undefined ? `line ${pixyErr.line}, column ${pixyErr.column}` : `line ${pixyErr.line}`;
    process.stderr.write(`Location: ${loc}\n`);
  }
  if (pixyErr.hint) {
    const hintText = opts.isTTY ? pc.dim(`Hint: ${pixyErr.hint}`) : `Hint: ${pixyErr.hint}`;
    process.stderr.write(`${hintText}\n`);
  }
  return pixyErr.exitCode;
}
