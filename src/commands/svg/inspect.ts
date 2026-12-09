import path from 'node:path';
import { SaxesParser } from 'saxes';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const svgText = await readInputText(rawInput);
  const sizeBytes = Buffer.byteLength(svgText, 'utf8');

  let viewBox: string | null = null;
  let width: string | null = null;
  let height: string | null = null;
  let elementCount = 0;
  let pathCount = 0;
  let gradientCount = 0;
  let idsCount = 0;
  let hasScript = false;
  let hasStyle = false;
  let hasExternalImages = false;
  let foundSvgRoot = false;

  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', (err) => {
    throw new PixyError(err.message || 'Invalid SVG input.', {
      code: 'SVG_PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  });
  parser.on('opentag', (node) => {
    elementCount++;
    if (node.name === 'svg') {
      foundSvgRoot = true;
      viewBox = node.attributes.viewBox ?? null;
      width = node.attributes.width ?? null;
      height = node.attributes.height ?? null;
    }
    if (node.name === 'path') pathCount++;
    if (node.name === 'linearGradient' || node.name === 'radialGradient') gradientCount++;
    if (node.attributes.id) idsCount++;
    if (node.name === 'script') hasScript = true;
    if (node.name === 'style') hasStyle = true;
    if (node.name === 'image') {
      const href = node.attributes.href ?? node.attributes['xlink:href'] ?? '';
      if (href && !href.startsWith('data:')) {
        hasExternalImages = true;
      }
    }
  });

  try {
    parser.write(svgText).close();
  } catch (err) {
    if (err instanceof PixyError) throw err;
    throw new PixyError(err instanceof Error ? err.message : 'Invalid SVG input.', {
      code: 'SVG_PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      cause: err,
    });
  }

  if (!foundSvgRoot) {
    throw new PixyError('Invalid SVG input: missing <svg> root element.', {
      code: 'SVG_PARSE_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const warnings: string[] = [];
  if (!viewBox) warnings.push('Missing viewBox attribute (may not scale cleanly).');
  if (hasScript) warnings.push('Contains <script> element.');
  if (hasExternalImages) warnings.push('Contains external <image> href.');

  const data = {
    path: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
    sizeBytes,
    viewBox,
    width,
    height,
    elementCount,
    pathCount,
    gradientCount,
    idsCount,
    hasScript,
    hasStyle,
    hasExternalImages,
  };

  const text = [
    `SVG: ${data.path} (${sizeBytes} bytes)`,
    `viewBox: ${viewBox ?? 'none'} | width: ${width ?? 'auto'} | height: ${height ?? 'auto'}`,
    `Elements: ${elementCount} | Paths: ${pathCount} | Gradients: ${gradientCount} | IDs: ${idsCount}`,
    `Script: ${hasScript} | Style: ${hasStyle} | External images: ${hasExternalImages}`,
    ...(warnings.length > 0 ? [`Warnings: ${warnings.join(' ')}`] : []),
  ].join('\n');

  return { data, text, warnings };
};
