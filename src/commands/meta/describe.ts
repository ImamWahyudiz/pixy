import { ExitCode, PixyError } from '../../core/errors.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const toolId = String(args.toolId ?? '').trim();
  if (!toolId) {
    throw new PixyError('Missing required argument: toolId', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Run "pixy catalog" to list available tool IDs.',
    });
  }

  const tool = ctx.registry.get(toolId);
  if (!tool) {
    const suggestions = ctx.registry
      .list({ search: toolId.split('.').pop() })
      .slice(0, 5)
      .map((t) => t.id);
    throw new PixyError(`Unknown tool: ${toolId}`, {
      code: 'TOOL_NOT_FOUND',
      exitCode: ExitCode.INPUT_ERROR,
      hint:
        suggestions.length > 0
          ? `Did you mean: ${suggestions.join(', ')}? Run "pixy catalog" for all tools.`
          : 'Run "pixy catalog" to list all available tools.',
    });
  }

  const info = {
    id: tool.id,
    domain: tool.domain,
    action: tool.action,
    summary: tool.summary,
    description: tool.description,
    pack: tool.pack ?? null,
    readOnly: Boolean(tool.readOnly),
    args: tool.args ?? [],
    options: tool.options ?? [],
    examples: tool.examples,
    inputSchema: tool.inputSchema,
  };

  const lines = [
    `Tool: ${info.id}`,
    `Summary: ${info.summary}`,
    `Description: ${info.description}`,
    ...(info.pack ? [`Requires Pack: ${info.pack}`] : []),
    '',
    'Examples:',
    ...info.examples.map((ex) => `  ${ex}`),
    '',
    'Input Schema:',
    JSON.stringify(info.inputSchema, null, 2),
  ];

  return {
    data: info,
    text: lines.join('\n'),
  };
};
