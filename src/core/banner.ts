import pc from 'picocolors';
import { isInteractiveTTY, isJsonMode } from './io.js';

export const PIXY_BANNER_LINES: readonly string[] = [
  '     ▀           ',
  '█▀▀█ █ ▀▄▄▀ █  █ ',
  '█  █ █ ▄▀▀▄ █  █ ',
  '█▀▀▀ ▀ ▀  ▀ ▀▀▀█ ',
  '▀           ▀▀▀  ',
];

export interface FormatBannerOptions {
  color?: boolean;
  version?: string;
  subtitle?: string;
}

export function formatBanner(options: FormatBannerOptions = {}): string {
  const useColor = options.color ?? false;
  const lines = PIXY_BANNER_LINES.map((line) => (useColor ? pc.bold(pc.white(line)) : line));

  if (options.version || options.subtitle) {
    const metaParts: string[] = [];
    if (options.version) metaParts.push(`v${options.version}`);
    if (options.subtitle) metaParts.push(options.subtitle);
    const metaLine = metaParts.join(' — ');
    lines.push(useColor ? pc.dim(metaLine) : metaLine);
  }

  return lines.join('\n');
}

export function shouldShowBanner(): boolean {
  if (process.env.PIXY_NO_BANNER === '1') return false;
  if (process.env.CI) return false;
  if (isJsonMode()) return false;
  return isInteractiveTTY();
}
