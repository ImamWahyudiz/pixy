import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args, ctx) => {
  const domain = typeof args.domain === 'string' ? args.domain : undefined;
  const search = typeof args.search === 'string' ? args.search : undefined;
  const tools = ctx.registry.list({ domain, search });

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
      domains: ctx.registry.domains(),
      tools: items,
    },
    text,
  };
};
