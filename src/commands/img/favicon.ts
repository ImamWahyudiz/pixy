import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, writeOutputBuffer, writeOutputText } from '../../core/io.js';
import { getDefaultOutputDir } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { IcoFrame, packIco } from '../../lib/ico.js';

async function renderSquarePng(inputPath: string, size: number): Promise<Buffer> {
  return sharp(inputPath)
    .autoOrient()
    .resize(size, size, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const inputPath = path.resolve(cleanPath(rawInput));
  const explicitOut = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
  if (explicitOut === '-') {
    throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const outDir = explicitOut
    ? path.resolve(explicitOut)
    : getDefaultOutputDir(inputPath, false, 'img', 'favicon');

  await fs.mkdir(outDir, { recursive: true });

  const name = typeof args.name === 'string' ? args.name : 'App';
  const themeColor = typeof args.themeColor === 'string' ? args.themeColor : '#ffffff';
  const bgColor = typeof args.bgColor === 'string' ? args.bgColor : '#ffffff';

  const sizes = [16, 32, 48, 180, 192, 512];
  const pngs = new Map<number, Buffer>();
  for (const size of sizes) {
    pngs.set(size, await renderSquarePng(inputPath, size));
  }

  const icoFrames: IcoFrame[] = [16, 32, 48].map((s) => ({
    width: s,
    height: s,
    png: pngs.get(s)!,
  }));
  const icoBuffer = packIco(icoFrames);

  const written: Record<string, string> = {};
  const writeAsset = async (filename: string, buf: Buffer) => {
    const p = await writeOutputBuffer(path.join(outDir, filename), buf, ctx.noClobber);
    if (p) written[filename] = p;
  };

  await writeAsset('favicon.ico', icoBuffer);
  await writeAsset('favicon-16x16.png', pngs.get(16)!);
  await writeAsset('favicon-32x32.png', pngs.get(32)!);
  await writeAsset('apple-touch-icon.png', pngs.get(180)!);
  await writeAsset('icon-192.png', pngs.get(192)!);
  await writeAsset('icon-512.png', pngs.get(512)!);

  const manifest = JSON.stringify(
    {
      name,
      short_name: name,
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
      theme_color: themeColor,
      background_color: bgColor,
      display: 'standalone',
    },
    null,
    2
  );
  const manifestPath = await writeOutputText(path.join(outDir, 'site.webmanifest'), manifest + '\n', ctx.noClobber);
  if (manifestPath) written['site.webmanifest'] = manifestPath;

  const htmlTags = [
    '<link rel="icon" href="/favicon.ico" sizes="any">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
  ];

  return {
    data: {
      outputDir: outDir,
      files: written,
      htmlTags,
    },
    text: [
      `Generated favicon bundle in ${outDir}:`,
      ...Object.values(written).map((f) => ` - ${f}`),
      '',
      'HTML <head> tags:',
      ...htmlTags,
    ].join('\n'),
  };
};
