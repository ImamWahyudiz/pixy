import pc from 'picocolors';
import { formatBanner } from './core/banner.js';
import { createDefaultRegistry } from './core/registry.js';

function main(): void {
  if (process.env.CI || process.env.PIXY_NO_BANNER === '1' || process.env.npm_config_loglevel === 'silent') {
    return;
  }

  const toolCount = createDefaultRegistry().list().length;
  const useColor = Boolean(process.stdout.isTTY);
  const banner = formatBanner({
    color: useColor,
    version: '2.0.0',
    subtitle: 'Agent-native local developer & visual CLI toolkit',
  });

  const hint = (cmd: string, desc: string) =>
    useColor ? `  ${pc.cyan(cmd.padEnd(22))} ${pc.dim(desc)}` : `  ${cmd.padEnd(22)} ${desc}`;

  const output = [
    '',
    banner,
    '',
    hint('pixy', 'Launch interactive wizard (TTY)'),
    hint('pixy catalog --json', `Discover all ${toolCount} tools`),
    hint('pixy mcp', 'Start progressive MCP server'),
    '',
  ].join('\n');

  process.stdout.write(output);
}

try {
  main();
} catch {
  // Never fail npm install because of banner output
}
