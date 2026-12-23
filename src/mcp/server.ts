import fs from 'node:fs/promises';
import path from 'node:path';
import { Validator, type Schema } from '@cfworker/json-schema';
import { toPixyError } from '../core/errors.js';
import { cleanPath, createToolContext, setStdioGuard } from '../core/io.js';
import { ToolDefinition, ToolRegistryLike } from '../core/types.js';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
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
      inputSchema: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: `Optional domain filter (available: ${domainsList})` },
          search: { type: 'string', description: 'Optional keyword filter' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'pixy_describe',
      description: 'Inspect the full JSON inputSchema, options, and examples for a Pixy tool ID (e.g. img.diff, diagram.render).',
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
      inputSchema: {
        type: 'object',
        required: ['toolId'],
        properties: {
          toolId: { type: 'string', description: 'Tool identifier (e.g. web.color, data.query, diagram.render)' },
          args: { type: 'object', description: 'Tool arguments matching pixy_describe inputSchema', additionalProperties: true },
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
  const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : null;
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

async function invokeRegistryTool(
  registry: ToolRegistryLike,
  toolId: string,
  args: Record<string, unknown>
): Promise<{ content: McpContentBlock[]; isError: boolean }> {
  const start = Date.now();
  const warnings: string[] = [];
  const tool = registry.get(toolId);

  if (!tool) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: false,
            tool: toolId,
            error: {
              code: 'TOOL_NOT_FOUND',
              message: `Unknown tool: ${toolId}`,
              hint: 'Call pixy_catalog to list available tools.',
            },
            warnings,
            meta: { durationMs: Date.now() - start },
          }),
        },
      ],
    };
  }

  // Defense-in-depth: block '-' stdin/stdout tokens (including whitespace/quote variants)
  for (const key of ['output', 'inputPath', 'fileA', 'fileB', 'schemaPath']) {
    const val = args[key];
    if (typeof val === 'string' && cleanPath(val).trim() === '-') {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              ok: false,
              tool: tool.id,
              error: {
                code: 'INVALID_OPTION',
                message: `Argument "${key}" cannot be "-" in MCP mode.`,
                hint: 'Provide a file path or omit output.',
              },
              warnings,
              meta: { durationMs: Date.now() - start },
            }),
          },
        ],
      };
    }
  }

  // Validate args against tool.inputSchema before invoking handler
  const validator = new Validator(tool.inputSchema as Schema, '2020-12');
  const validation = validator.validate(args);
  if (!validation.valid) {
    const summary = validation.errors
      .slice(0, 3)
      .map((e) => `${e.instanceLocation}: ${e.error}`)
      .join('; ');
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: false,
            tool: tool.id,
            error: {
              code: 'INVALID_ARGUMENTS',
              message: `Invalid arguments for ${tool.id}: ${summary}`,
              hint: 'Call pixy_describe to inspect the required inputSchema.',
            },
            warnings,
            meta: { durationMs: Date.now() - start },
          }),
        },
      ],
    };
  }

  const ctx = createToolContext(registry, { json: true, verbose: false, warnings });
  try {
    const handler = await tool.load();
    const res = await handler(args, ctx);
    const content: McpContentBlock[] = [
      {
        type: 'text',
        text: JSON.stringify({
          ok: true,
          tool: tool.id,
          data: res.data,
          warnings: [...warnings, ...(res.warnings ?? [])],
          meta: {
            durationMs: Date.now() - start,
            ...(res.truncated !== undefined ? { truncated: res.truncated } : {}),
          },
        }),
      },
    ];
    await maybeAttachImageBlock(res.data, content);
    return {
      isError: false,
      content,
    };
  } catch (err) {
    const pixyErr = toPixyError(err);
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            ok: false,
            tool: tool.id,
            error: {
              code: pixyErr.code,
              message: pixyErr.message,
              ...(pixyErr.line !== undefined ? { line: pixyErr.line } : {}),
              ...(pixyErr.column !== undefined ? { column: pixyErr.column } : {}),
              ...(pixyErr.hint !== undefined ? { hint: pixyErr.hint } : {}),
            },
            warnings,
            meta: { durationMs: Date.now() - start },
          }),
        },
      ],
    };
  }
}

export async function startMcpServer(
  registry: ToolRegistryLike,
  options: { expose?: string } = {}
): Promise<void> {
  setStdioGuard({ blockStdin: true, blockStdout: true });
  const exposedMap = buildExposedToolsMap(registry, options.expose);
  const metaTools = buildMetaTools(registry);

  const handleRequest = async (req: JsonRpcRequest) => {
    const isNotification = req.id === undefined || req.id === null;
    if (req.method === 'notifications/initialized' || isNotification) {
      return;
    }

    const id = req.id!;
    try {
      if (req.method === 'initialize') {
        const params = req.params ?? {};
        const protocolVersion =
          typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
        sendResult(id, {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'pixy-cli', version: '2.0.0' },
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
          })),
        ];
        sendResult(id, { tools });
        return;
      }

      if (req.method === 'tools/call') {
        const params = req.params ?? {};
        const name = String(params.name ?? '');
        const rawArguments = params.arguments;
        if (rawArguments !== undefined && (typeof rawArguments !== 'object' || rawArguments === null || Array.isArray(rawArguments))) {
          sendError(id, -32602, 'tools/call arguments must be a JSON object.');
          return;
        }
        const callArgs = (rawArguments ?? {}) as Record<string, unknown>;

        const metaSchema = metaTools.find((m) => m.name === name)?.inputSchema;
        if (metaSchema) {
          const metaCheck = new Validator(metaSchema as Schema, '2020-12').validate(callArgs);
          if (!metaCheck.valid) {
            const summary = metaCheck.errors.slice(0, 3).map((e) => `${e.instanceLocation}: ${e.error}`).join('; ');
            sendResult(id, {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: false,
                    tool: name,
                    error: { code: 'INVALID_ARGUMENTS', message: `Invalid arguments for ${name}: ${summary}` },
                    warnings: [],
                    meta: { durationMs: 0 },
                  }),
                },
              ],
            });
            return;
          }
        }

        if (name === 'pixy_catalog') {
          sendResult(id, await invokeRegistryTool(registry, 'meta.catalog', callArgs));
          return;
        }
        if (name === 'pixy_describe') {
          sendResult(id, await invokeRegistryTool(registry, 'meta.describe', callArgs));
          return;
        }
        if (name === 'pixy_run') {
          const targetId = String(callArgs.toolId ?? '');
          const innerArgs = (callArgs.args ?? {}) as Record<string, unknown>;
          if (typeof innerArgs !== 'object' || innerArgs === null || Array.isArray(innerArgs)) {
            sendResult(id, {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: false,
                    tool: targetId || 'pixy_run',
                    error: { code: 'INVALID_ARGUMENTS', message: 'pixy_run "args" must be a JSON object.' },
                    warnings: [],
                    meta: { durationMs: 0 },
                  }),
                },
              ],
            });
            return;
          }
          sendResult(id, await invokeRegistryTool(registry, targetId, innerArgs));
          return;
        }

        const directTool = exposedMap.get(name);
        if (directTool) {
          sendResult(id, await invokeRegistryTool(registry, directTool.id, callArgs));
          return;
        }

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
    let pending = Promise.resolve();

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
      if (Array.isArray(parsed)) {
        if (parsed.length === 0) {
          sendError(null, -32600, 'Invalid Request');
          return;
        }
        for (const item of parsed) {
          pending = pending
            .then(() => handleRequest(item as JsonRpcRequest))
            .catch((err) => {
              process.stderr.write(`[pixy mcp] internal error: ${err instanceof Error ? err.message : String(err)}\n`);
            });
        }
        return;
      }
      pending = pending
        .then(() => handleRequest(parsed as JsonRpcRequest))
        .catch((err) => {
          process.stderr.write(`[pixy mcp] internal error: ${err instanceof Error ? err.message : String(err)}\n`);
        });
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
      pending.then(resolve, resolve);
    });
  });
}
