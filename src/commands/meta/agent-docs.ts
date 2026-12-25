import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const format = typeof args.format === 'string' ? args.format : 'markdown';
  const tools = ctx.registry.list().filter((t) => t.domain !== 'meta');

  const toolLines = tools.map((t) => {
    const example = t.examples[0] ?? `pixy ${t.domain} ${t.action}`;
    return `- \`${t.id}\`: ${t.summary} (e.g. \`${example}\`)`;
  });

  const markdown = [
    '## Pixy CLI (Agent Reference)',
    '',
    'Pixy is a local, offline-first developer and visual toolkit.',
    '',
    '### Discovery & Contracts',
    '- List tools: `pixy catalog --json`',
    '- Inspect schema: `pixy describe <tool-id> --json`',
    '- MCP server (stdio JSON-RPC 2.0): `pixy mcp` (exposes 3 progressive tools: `pixy_catalog`, `pixy_describe`, `pixy_run`; or `--expose <domain,...>`; also `--cwd <dir>`, `--no-clobber`, `--max-output <chars>`)',
    '- Prefer MCP for multi-step work: keep one `pixy mcp` process alive and call `pixy_run`. One discovery call per tool pays off across commands; each separate CLI call pays ~150 ms of process startup.',
    '- Optional packs: `pixy pack list|install|remove|verify` (`pdf-render`, `video`, `ocr`, `diagram-full`)',
    '- Structured output: pass `--json` (or `PIXY_OUTPUT=json`) for `{ ok, tool, data, warnings, error, meta }` on `stdout`; logs go to `stderr`.',
    '- Exit codes: `0` ok, `1` input/validation/`--no-clobber` error, `2` internal error, `3` missing optional pack.',
    '- Output files: omitting `-o` writes safely with `name (1).ext` numbering; explicit `-o <file>` overwrites unless `--no-clobber`. Use `-` for stdin/stdout where supported.',
    '',
    '### Available Commands',
    ...toolLines,
  ].join('\n');

  if (format === 'json') {
    return {
      data: {
        markdown,
        tools: tools.map((t) => ({ id: t.id, summary: t.summary, example: t.examples[0] ?? null })),
      },
      text: JSON.stringify({ markdown }, null, 2),
    };
  }

  return {
    data: { markdown },
    text: markdown,
  };
};
