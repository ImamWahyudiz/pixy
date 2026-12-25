import path from 'node:path';
import sharp from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { diffRgbaBuffers } from '../../lib/pixel-diff.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawA = String(args.imageA ?? '').trim();
  const rawB = String(args.imageB ?? '').trim();
  if (!rawA || !rawB) {
    throw new PixyError('Missing required arguments: imageA and imageB', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const pathA = path.resolve(cleanPath(rawA));
  const pathB = path.resolve(cleanPath(rawB));
  const threshold = args.threshold !== undefined ? Number(args.threshold) : 0.1;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new PixyError('--threshold must be between 0 and 1.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const bufA = await sharp(pathA).autoOrient().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let sharpB = sharp(pathB).autoOrient();
  const { autoOrient: metaB } = await sharpB.metadata();

  if (
    (metaB.width !== bufA.info.width || metaB.height !== bufA.info.height) &&
    !args.resize
  ) {
    throw new PixyError(
      `Image dimensions do not match: ${bufA.info.width}x${bufA.info.height} vs ${metaB.width}x${metaB.height}`,
      {
        code: 'DIMENSION_MISMATCH',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Pass --resize to resize imageB to match imageA before comparing.',
      }
    );
  }

  if (metaB.width !== bufA.info.width || metaB.height !== bufA.info.height) {
    sharpB = sharpB.resize(bufA.info.width, bufA.info.height, { fit: 'fill' });
  }

  const bufB = await sharpB.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const result = diffRgbaBuffers(
    new Uint8Array(bufA.data),
    new Uint8Array(bufB.data),
    bufA.info.width,
    bufA.info.height,
    {
      threshold,
      includeAA: Boolean(args.includeAA),
    }
  );

  let diffImagePath: string | null = null;
  if (!args.noImage) {
    const nameA = path.parse(pathA).name;
    const nameB = path.parse(pathB).name;
    diffImagePath = await resolveFileOutput({
      inputPath: pathA,
      domain: 'img',
      action: 'diff',
      defaultFilename: `${nameA}_vs_${nameB}_diff.png`,
      explicitOutput: typeof args.output === 'string' ? args.output : undefined,
      noClobber: ctx.noClobber,
      allowStdout: false,
    });

    await sharp(Buffer.from(result.diffBuffer), {
      raw: {
        width: bufA.info.width,
        height: bufA.info.height,
        channels: 4,
      },
    })
      .png({ compressionLevel: 8 })
      .toFile(diffImagePath);
  }

  const data = {
    imageA: pathA,
    imageB: pathB,
    width: bufA.info.width,
    height: bufA.info.height,
    mismatchPixels: result.mismatchPixels,
    totalPixels: result.totalPixels,
    mismatchPercent: result.mismatchPercent,
    identical: result.identical,
    diffImage: diffImagePath,
  };

  const text = [
    `Diff: ${result.identical ? 'IDENTICAL' : `${result.mismatchPercent}% different`} (${result.mismatchPixels}/${result.totalPixels} pixels)`,
    ...(diffImagePath ? [`Highlight image: ${diffImagePath}`] : []),
  ].join('\n');

  return { data, text };
};
