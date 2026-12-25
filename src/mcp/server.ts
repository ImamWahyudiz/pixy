import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Validator, type Schema } from '@cfworker/json-schema';
import { toPixyError } from '../core/errors.js';
import { cleanPath, createToolContext, setStdioGuard } from '../core/io.js';
import { forgetHandedOutPaths } from '../core/output.js';
import { ToolDefinition, ToolRegistryLike } from '../core/types.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, boolean>;
}

// Newest first. Clients of later revisions probe with server/discover and fall back to initialize.
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

function schemaProblem(schema: Record<string, unknown>, args: Record<string, unknown>): string | null {
  const { valid, errors } = new Validator(schema as Schema, '2020-12').validate(args);
  if (valid) return null;
  return errors.slice(0, 3).map((e) => `${e.instanceLocation}: ${e.error}`).join('; ');
}

function writeMessage(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function sendResult(id: string | number | null, result: unknown): void {
  writeMessage({ jsonrpc: '2.0', id, result });
}

function sendError(id: string | number | null, code: number, message: string): void {
  writeMessage({ jsonrpc: '2.0', id, error: { code, message } });
}

function mcpNameForTool(tool: ToolDefinition): string {
  return `pixy_${tool.domain}_${tool.action.replace(/-/g, '_')}`;
}

function buildExposedToolsMap(registry: ToolRegistryLike, expose?: string): Map<string, ToolDefinition> {
  const map = new Map<string, ToolDefinition>();
  if (!expose || !expose.trim()) return map;

  const requested = expose
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const exposeAll = requested.includes('all');

  for (const tool of registry.list()) {
    if (tool.domain === 'meta') continue;
    if (exposeAll || requested.includes(tool.domain.toLowerCase())) {
      map.set(mcpNameForTool(tool), tool);
    }
  }
  return map;
}

function buildMetaTools(registry: ToolRegistryLike): McpToolDescriptor[] {
  const domainsList = registry.domains().join(', ');
  return [
    {
      name: 'pixy_catalog',
      description: 'List available Pixy tools with optional domain or keyword filter.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: `Optional domain filter (available: ${domainsList})` },
          search: { type: 'string', description: 'Optional words describing the task, e.g. "resize photo"' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'pixy_describe',
      description: 'Inspect the full JSON inputSchema, options, and examples for a Pixy tool ID (e.g. img.diff, diagram.render).',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        type: 'object',
        required: ['toolId'],
        properties: {
          toolId: { type: 'string', description: 'Tool identifier from pixy_catalog' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'pixy_run',
      description: 'Execute any Pixy tool by toolId with structured args. Call pixy_describe first if unsure of parameters.',
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      inputSchema: {
        type: 'object',
        required: ['toolId'],
        properties: {
          toolId: { type: 'string', description: 'Tool identifier (e.g. web.color, data.query, diagram.render)' },
          args: { type: 'object', description: 'Tool arguments matching pixy_describe inputSchema', additionalProperties: true },
          noClobber: { type: 'boolean', description: 'Fail instead of replacing an existing output file' },
        },
        additionalProperties: false,
      },
    },
  ];
}

type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

const MAX_MCP_IMAGE_BYTES = 1_048_576;

async function maybeAttachImageBlock(data: unknown, content: McpContentBlock[]): Promise<void> {
  if (!data || typeof data !== 'object') return;
  const rec = data as Record<string, unknown>;
  const output = rec.output ?? rec.diffImage;
  if (typeof output !== 'string' || !output || output === 'stdout') return;
  const ext = path.extname(output).toLowerCase();
  const mimeType = { '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[ext];
  if (!mimeType) return;

  try {
    const stat = await fs.stat(output);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_MCP_IMAGE_BYTES) return;
    const buf = await fs.readFile(output);
    content.push({ type: 'image', data: buf.toString('base64'), mimeType });
  } catch {
    // Do not fail tool response if image attachment read fails
  }
}

type ToolCallResult = { content: McpContentBlock[]; isError: boolean };

interface CallOptions {
  noClobber: boolean;
  maxOutput: number;
  signal?: AbortSignal;
}

function errorResult(
  tool: string,
  error: { code: string; message: string; line?: number; column?: number; hint?: string },
  warnings: string[] = [],
  durationMs = 0
): ToolCallResult {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ ok: false, tool, error, warnings, meta: { durationMs } }) }],
  };
}

/** Copies a value with long strings, arrays and objects cut to `limit` entries. */
function preview(value: unknown, limit: number): unknown {
  if (typeof value === 'string') {
    const max = limit * 40;
    return value.length > max ? `${value.slice(0, max)}... [${value.length - max} more characters]` : value;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, limit).map((item) => preview(item, limit));
    return value.length > limit ? [...items, `[${value.length - limit} more items]`] : items;
  }
  // Dates and raw numbers have no entries of their own worth cutting
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value) && !(value instanceof Date)) {
    const entries = Object.entries(value);
    const kept = entries.slice(0, limit).map(([k, v]) => [k, preview(v, limit)]);
    if (entries.length > limit) kept.push(['...', `[${entries.length - limit} more keys]`]);
    return Object.fromEntries(kept);
  }
  return value;
}

let overflowDir: Promise<string> | undefined;
let overflowCount = 0;

/** Removes the result files of servers that were killed before they could clean up. */
async function removeStaleOverflow(): Promise<void> {
  const isRunning = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code !== 'ESRCH';
    }
  };
  for (const name of await fs.readdir(os.tmpdir())) {
    const pid = /^pixy-mcp-(\d+)-[A-Za-z0-9]{6}$/.exec(name)?.[1];
    if (!pid || isRunning(Number(pid))) continue;
    await fs.rm(path.join(os.tmpdir(), name), { recursive: true, force: true }).catch(() => {});
  }
}

/** Returns `data` when it fits. Otherwise returns a preview and saves the full value to a file. */
async function limitData(tool: string, data: unknown, maxOutput: number, warnings: string[]) {
  const full = JSON.stringify(data) ?? 'null';
  if (full.length <= maxOutput) return { data, truncated: false };

  overflowDir ??= fs.mkdtemp(path.join(os.tmpdir(), `pixy-mcp-${process.pid}-`));
  const file = path.join(await overflowDir, `${tool}-${++overflowCount}.json`);
  await fs.writeFile(file, full, { mode: 0o600 });
  warnings.push(
    `The result has ${full.length} characters, over the limit of ${maxOutput}. This is a preview; the full result is in ${file} until the server stops. Narrow the request, or read parts of that file.`
  );
  for (let limit = 200; limit >= 1; limit = Math.floor(limit / 2)) {
    const short = preview(data, limit);
    if (JSON.stringify(short).length <= maxOutput) return { data: short, truncated: true };
  }
  return { data: `${full.slice(0, Math.floor(maxOutput / 2))}...`, truncated: true };
}

async function invokeRegistryTool(
  registry: ToolRegistryLike,
  toolId: string,
  args: Record<string, unknown>,
  options: CallOptions
): Promise<ToolCallResult> {
  const start = Date.now();
  const warnings: string[] = [];
  const tool = registry.get(toolId);

  if (!tool) {
    return errorResult(toolId, {
      code: 'TOOL_NOT_FOUND',
      message: `Unknown tool: ${toolId}`,
      hint: 'Call pixy_catalog to list available tools.',
    });
  }

  // Defense-in-depth: block '-' stdin/stdout tokens (including whitespace/quote variants)
  for (const key of ['output', 'inputPath', 'fileA', 'fileB', 'schemaPath']) {
    const val = args[key];
    if (typeof val === 'string' && cleanPath(val).trim() === '-') {
      return errorResult(tool.id, {
        code: 'INVALID_OPTION',
        message: `Argument "${key}" cannot be "-" in MCP mode.`,
        hint: 'Provide a file path or omit output.',
      });
    }
  }

  // Validate args against tool.inputSchema before invoking handler
  const problem = schemaProblem(tool.inputSchema, args);
  if (problem) {
    return errorResult(tool.id, {
      code: 'INVALID_ARGUMENTS',
      message: `Invalid arguments for ${tool.id}: ${problem}`,
      hint: 'Call pixy_describe to inspect the required inputSchema.',
    });
  }

  const ctx = createToolContext(registry, {
    json: true,
    verbose: false,
    noClobber: options.noClobber,
    signal: options.signal,
    warnings,
  });
  try {
    const handler = await tool.load();
    const res = await handler(args, ctx);
    warnings.push(...(res.warnings ?? []));
    const { data, truncated } = await limitData(tool.id, res.data, options.maxOutput, warnings);
    const meta = {
      durationMs: Date.now() - start,
      ...(truncated || res.truncated !== undefined ? { truncated: truncated || res.truncated } : {}),
    };
    const content: McpContentBlock[] = [
      { type: 'text', text: JSON.stringify({ ok: true, tool: tool.id, data, warnings, meta }) },
    ];
    await maybeAttachImageBlock(res.data, content);
    return { isError: false, content };
  } catch (err) {
    const { code, message, line, column, hint } = toPixyError(err);
    // JSON.stringify leaves out the fields that are undefined
    return errorResult(tool.id, { code, message, line, column, hint }, warnings, Date.now() - start);
  }
}

/**
 * Runs tool calls side by side where that is safe. Reads may overlap each other; a write waits for
 * the calls before it and holds back the calls after it, so "write, then read" gives the new
 * content even when the client does not wait for the first answer. Tools that touch no files, such
 * as net.wait-for, never hold anything up.
 */
class CallScheduler {
  private lastWrite: Promise<unknown> = Promise.resolve();
  private reads: Promise<unknown>[] = [];
  private running = 0;

  run<T>(kind: 'read' | 'write' | 'independent', task: () => Promise<T>): Promise<T> {
    this.running++;
    let result: Promise<T>;
    if (kind === 'independent') {
      result = task();
    } else if (kind === 'read') {
      result = this.lastWrite.then(task);
      this.reads.push(result.catch(() => {}));
    } else {
      result = Promise.all([this.lastWrite, ...this.reads]).then(task);
      this.lastWrite = result.catch(() => {});
      this.reads = [];
    }
    return result.finally(() => {
      if (--this.running === 0) {
        this.reads = [];
        forgetHandedOutPaths();
      }
    });
  }
}

export async function startMcpServer(
  registry: ToolRegistryLike,
  options: { expose?: string; noClobber?: boolean; maxOutput?: number } = {}
): Promise<void> {
  removeStaleOverflow().catch(() => {});
  setStdioGuard({ blockStdin: true, blockStdout: true });
  const exposedMap = buildExposedToolsMap(registry, options.expose);
  const metaTools = buildMetaTools(registry);
  const { noClobber = false, maxOutput = 40_000 } = options;

  const scheduler = new CallScheduler();
  const inFlight = new Map<string | number, AbortController>();

  const callTool = async (id: string | number, toolId: string, args: Record<string, unknown>, keepExisting = false) => {
    const controller = new AbortController();
    inFlight.set(id, controller);
    const { signal } = controller;
    const tool = registry.get(toolId);
    const kind = !tool?.readOnly ? 'write' : tool.openWorld ? 'independent' : 'read';
    try {
      const result = await scheduler.run(kind, async () =>
        signal.aborted
          ? undefined
          : invokeRegistryTool(registry, toolId, args, { noClobber: noClobber || keepExisting, maxOutput, signal })
      );
      // A cancelled request gets no answer
      if (result && !signal.aborted) sendResult(id, result);
    } finally {
      inFlight.delete(id);
    }
  };

  const handleRequest = async (req: JsonRpcRequest) => {
    if (req.id === undefined) {
      const requestId = req.params?.requestId;
      if (req.method === 'notifications/cancelled' && (typeof requestId === 'string' || typeof requestId === 'number')) {
        inFlight.get(requestId)?.abort();
      }
      return;
    }

    const id = req.id;
    try {
      if (req.method === 'initialize') {
        const requested = String(req.params?.protocolVersion ?? '');
        sendResult(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'pixy-cli', version: '2.0.0' },
          instructions:
            'Local file, image, document and data tools. Find a tool with pixy_catalog (search by task), read its arguments with pixy_describe, and call it with pixy_run. Prefer absolute paths.',
        });
        return;
      }

      if (req.method === 'ping') {
        sendResult(id, {});
        return;
      }

      if (req.method === 'tools/list') {
        const tools: McpToolDescriptor[] = [
          ...metaTools,
          ...Array.from(exposedMap.entries()).map(([name, def]) => ({
            name,
            description: `${def.id}: ${def.summary}`,
            inputSchema: def.inputSchema,
            annotations: {
              readOnlyHint: Boolean(def.readOnly),
              // An explicit output path replaces an existing file unless the server runs with --no-clobber
              ...(def.readOnly ? {} : { destructiveHint: !noClobber || Boolean(def.openWorld) }),
              openWorldHint: Boolean(def.openWorld),
            },
          })),
        ];
        sendResult(id, { tools });
        return;
      }

      if (req.method === 'tools/call') {
        const params = req.params ?? {};
        const name = String(params.name ?? '');
        const rawArguments = params.arguments ?? {};
        if (typeof rawArguments !== 'object' || Array.isArray(rawArguments)) {
          sendError(id, -32602, 'tools/call arguments must be a JSON object.');
          return;
        }
        const callArgs = rawArguments as Record<string, unknown>;

        const metaSchema = metaTools.find((m) => m.name === name)?.inputSchema;
        const problem = metaSchema && schemaProblem(metaSchema, callArgs);
        if (problem) {
          sendResult(id, errorResult(name, { code: 'INVALID_ARGUMENTS', message: `Invalid arguments for ${name}: ${problem}` }));
          return;
        }

        if (name === 'pixy_catalog') return await callTool(id, 'meta.catalog', callArgs);
        if (name === 'pixy_describe') return await callTool(id, 'meta.describe', callArgs);
        if (name === 'pixy_run') {
          const innerArgs = (callArgs.args ?? {}) as Record<string, unknown>;
          return await callTool(id, String(callArgs.toolId), innerArgs, callArgs.noClobber === true);
        }

        const directTool = exposedMap.get(name);
        if (directTool) return await callTool(id, directTool.id, callArgs);

        sendError(id, -32602, `Unknown MCP tool: ${name}`);
        return;
      }

      sendError(id, -32601, `Method not found: ${req.method}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[pixy mcp] error: ${msg}\n`);
      sendError(id, -32603, msg);
    }
  };

  let buffer = '';
  process.stdin.setEncoding('utf8');

  await new Promise<void>((resolve) => {
    const pending = new Set<Promise<void>>();

    const accept = (message: unknown) => {
      const req = message as Partial<JsonRpcRequest> | null;
      const isObject = typeof req === 'object' && req !== null && !Array.isArray(req);
      // Answers to requests this server never sends
      if (isObject && req.method === undefined && ('result' in req || 'error' in req)) return;
      const validId = isObject && (req.id === undefined || typeof req.id === 'string' || typeof req.id === 'number');
      if (!validId || typeof req.method !== 'string') {
        sendError(validId ? (req.id ?? null) : null, -32600, 'Invalid Request');
        return;
      }
      const work = handleRequest(req as JsonRpcRequest).finally(() => pending.delete(work));
      pending.add(work);
    };

    const enqueueLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        sendError(null, -32700, 'Parse error');
        return;
      }
      if (Array.isArray(parsed) && parsed.length > 0) parsed.forEach(accept);
      else accept(parsed);
    };

    process.stdin.on('data', (chunk: string) => {
      buffer += chunk;
      let idx: number;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        enqueueLine(line);
      }
    });

    process.stdin.on('end', () => {
      if (buffer.trim()) {
        enqueueLine(buffer);
        buffer = '';
      }
      void Promise.allSettled(pending).then(() => resolve());
    });
  });

  if (overflowDir) await fs.rm(await overflowDir, { recursive: true, force: true });
}
