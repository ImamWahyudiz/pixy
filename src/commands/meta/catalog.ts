import { ExitCode, PixyError } from '../../core/errors.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const domain = typeof args.domain === 'string' ? args.domain : undefined;
  const search = typeof args.search === 'string' ? args.search : undefined;
  const domains = ctx.registry.domains();
  if (domain && !domains.includes(domain.toLowerCase())) {
    throw new PixyError(`Unknown domain "${domain}".`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
      hint: `Available domains: ${domains.join(', ')}.`,
    });
  }
  const tools = ctx.registry.list({ domain, search });
  if (tools.length === 0) ctx.warn('No tool matches this search. Try fewer words, or list everything without a filter.');

  const items = tools.map((t) => ({
    id: t.id,
    domain: t.domain,
    action: t.action,
    summary: t.summary,
    pack: t.pack ?? null,
  }));

  const lines = items.map((t) => {
    const cmd = t.domain === 'meta' ? t.action : `${t.domain} ${t.action}`;
    const packTag = t.pack ? ` [pack: ${t.pack}]` : '';
    return `${t.id.padEnd(16)}  pixy ${cmd.padEnd(18)}  ${t.summary}${packTag}`;
  });

  const text =
    items.length === 0
      ? 'No matching tools found.'
      : `Available Pixy tools (${items.length}):\n${lines.join('\n')}`;

  return {
    data: {
      count: items.length,
      domains,
      tools: items,
    },
    text,
  };
};
