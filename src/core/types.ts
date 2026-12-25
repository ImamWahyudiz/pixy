import type { PixyError } from './errors.js';

export interface ToolArgDef {
  name: string;
  description: string;
  required?: boolean;
  type?: 'string' | 'path';
  allowNew?: boolean;
  variadic?: boolean;
}

export interface ToolOptionDef {
  flags: string;
  key: string;
  description: string;
  type: 'string' | 'number' | 'boolean';
  required?: boolean;
  defaultValue?: string | number | boolean;
  choices?: string[];
}

export interface ToolContext {
  json: boolean;
  verbose: boolean;
  noClobber: boolean;
  autoInstall: boolean;
  isTTY: boolean;
  registry: ToolRegistryLike;
  /** Aborted when an MCP client cancels the call. */
  signal?: AbortSignal;
  log: (msg: string) => void;
  warn: (msg: string) => void;
}

export interface ToolResult<T = unknown> {
  data: T;
  text: string;
  warnings?: string[];
  truncated?: boolean;
}

export type ToolHandler<T = unknown> = (
  args: Record<string, unknown>,
  ctx: ToolContext
) => Promise<ToolResult<T>>;

export interface ToolDefinition {
  id: string;
  domain: string;
  action: string;
  summary: string;
  description: string;
  examples: string[];
  args?: ToolArgDef[];
  options?: ToolOptionDef[];
  inputSchema: Record<string, unknown>;
  pack?: string;
  /** Never writes files or changes state. Tools without this flag count as writing. */
  readOnly?: boolean;
  /** Talks to the network or to other processes. */
  openWorld?: boolean;
  load: () => Promise<ToolHandler>;
}

export interface ToolRegistryLike {
  get(id: string): ToolDefinition | undefined;
  list(filter?: { domain?: string; search?: string }): ToolDefinition[];
  domains(): string[];
}

export interface JsonSuccessEnvelope<T = unknown> {
  ok: true;
  tool: string;
  data: T;
  warnings: string[];
  meta: {
    durationMs: number;
    truncated?: boolean;
  };
}

export interface JsonErrorEnvelope {
  ok: false;
  tool: string;
  error: {
    code: string;
    message: string;
    line?: number;
    column?: number;
    hint?: string;
  };
  warnings: string[];
  meta: {
    durationMs: number;
  };
}

export type JsonEnvelope<T = unknown> = JsonSuccessEnvelope<T> | JsonErrorEnvelope;
export type { PixyError };
