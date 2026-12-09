import { ExitCode, PixyError } from '../../core/errors.js';
import { ToolHandler } from '../../core/types.js';
import { fixContrast, formatColorAll, generatePaletteScale, parseCssColor, wcagContrast } from '../../lib/color.js';

export const handler: ToolHandler = async (args) => {
  const rawColor = String(args.color ?? '').trim();
  if (!rawColor) {
    throw new PixyError('Missing required argument: color', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const parsed = parseCssColor(rawColor);
  if (!parsed) {
    throw new PixyError(`Unable to parse CSS color "${rawColor}".`, {
      code: 'INVALID_COLOR',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Supported formats: #hex, rgb(...), hsl(...), oklch(...), black, white.',
    });
  }

  const formatted = formatColorAll(parsed);
  const level = typeof args.level === 'string' ? args.level : 'AA';
  const targetRatio = level === 'AAA' ? 7.0 : level === 'AA-large' ? 3.0 : 4.5;

  let contrastInfo: Record<string, unknown> | undefined;
  if (typeof args.contrast === 'string') {
    const bg = parseCssColor(args.contrast);
    if (!bg) {
      throw new PixyError(`Invalid --contrast background color "${args.contrast}".`, {
        code: 'INVALID_COLOR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const ratio = wcagContrast(parsed, bg);
    contrastInfo = {
      background: formatColorAll(bg).hex,
      ratio,
      aa: ratio >= 4.5,
      aaLarge: ratio >= 3.0,
      aaa: ratio >= 7.0,
    };
  }

  let fixInfo: Record<string, unknown> | undefined;
  if (typeof args.fixContrast === 'string') {
    const bg = parseCssColor(args.fixContrast);
    if (!bg) {
      throw new PixyError(`Invalid --fix-contrast background color "${args.fixContrast}".`, {
        code: 'INVALID_COLOR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const before = wcagContrast(parsed, bg);
    const fixed = fixContrast(parsed, bg, targetRatio);
    fixInfo = {
      background: formatColorAll(bg).hex,
      level,
      targetRatio,
      beforeRatio: before,
      afterRatio: fixed.contrast,
      changed: fixed.changed,
      fixed: formatColorAll(fixed.fixed),
    };
  }

  const palette = args.palette ? generatePaletteScale(parsed) : undefined;

  const lines = [
    `HEX:   ${formatted.hex}`,
    `RGB:   ${formatted.rgb}`,
    `HSL:   ${formatted.hsl}`,
    `OKLCH: ${formatted.oklch}`,
  ];
  if (contrastInfo) {
    lines.push(
      `WCAG Contrast vs ${contrastInfo.background}: ${contrastInfo.ratio}:1 (AA: ${contrastInfo.aa}, AAA: ${contrastInfo.aaa})`
    );
  }
  if (fixInfo) {
    const fx = fixInfo.fixed as { hex: string; oklch: string };
    lines.push(
      `Auto-fix (${level} >= ${targetRatio}:1 vs ${fixInfo.background}): ${fx.hex} [${fx.oklch}] (${fixInfo.beforeRatio}:1 -> ${fixInfo.afterRatio}:1)`
    );
  }
  if (palette) {
    lines.push('Palette (50-950): ' + Object.entries(palette).map(([k, v]) => `${k}:${v}`).join(' '));
  }

  return {
    data: {
      input: rawColor,
      ...formatted,
      ...(contrastInfo ? { contrast: contrastInfo } : {}),
      ...(fixInfo ? { fixedContrast: fixInfo } : {}),
      ...(palette ? { palette } : {}),
    },
    text: lines.join('\n'),
  };
};
