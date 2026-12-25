import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp, { type OverlayOptions } from 'sharp';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { assertWritable, getDefaultOutputDir, resolveFileOutput } from '../../core/output.js';
import { ensurePackInstalled } from '../../core/packs.js';
import { ToolHandler } from '../../core/types.js';

const execFileAsync = promisify(execFile);

function getVideoBins(packDir: string): { ffmpeg: string; ffprobe: string } {
  const ext = process.platform === 'win32' ? '.exe' : '';
  return {
    ffmpeg: path.join(packDir, 'bin', `ffmpeg${ext}`),
    ffprobe: path.join(packDir, 'bin', `ffprobe${ext}`),
  };
}

function formatTimestamp(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.floor(sec % 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const handler: ToolHandler = async (args, ctx) => {
  const action = String(args.action ?? '').trim().toLowerCase();
  const rawInput = String(args.inputPath ?? '').trim();
  if (!action || !rawInput) {
    throw new PixyError('Missing required arguments: <action> and <inputPath>', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const validActions = ['probe', 'frames', 'contact-sheet', 'trim', 'compress', 'to-gif', 'to-webp'];
  if (!validActions.includes(action)) {
    throw new PixyError(`Unknown video action "${action}". Expected: ${validActions.join(', ')}`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const packDir = await ensurePackInstalled('video', ctx);
  const { ffmpeg, ffprobe } = getVideoBins(packDir);
  const inputPath = path.resolve(cleanPath(rawInput));

  const runProbe = async () => {
    const { stdout } = await execFileAsync(ffprobe, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      inputPath,
    ]);
    return JSON.parse(stdout) as { format?: { duration?: string; size?: string; bit_rate?: string }; streams?: unknown[] };
  };

  if (action === 'probe') {
    const info = await runProbe();
    return {
      data: { input: inputPath, ...info },
      text: `Video: ${inputPath} | duration: ${info.format?.duration ?? '?'}s | streams: ${info.streams?.length ?? 0}`,
    };
  }

  const baseName = path.parse(inputPath).name;

  if (action === 'frames' || action === 'contact-sheet') {
    const info = await runProbe();
    const duration = Number(info.format?.duration ?? 0);
    const count = args.count !== undefined ? Number(args.count) : action === 'contact-sheet' ? 9 : 5;
    const cols = args.cols !== undefined ? Number(args.cols) : 3;
    const thumbWidth = args.thumbWidth !== undefined ? Number(args.thumbWidth) : 320;
    if (!Number.isInteger(count) || count < 1) {
      throw new PixyError('--count must be an integer >= 1.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    if (!Number.isInteger(cols) || cols < 1) {
      throw new PixyError('--cols must be an integer >= 1.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    if (!Number.isFinite(thumbWidth) || thumbWidth < 16) {
      throw new PixyError('--thumb-width must be a number >= 16.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    const explicitDir = typeof args.output === 'string' ? cleanPath(args.output).trim() : undefined;
    if (action === 'frames' && explicitDir === '-') {
      throw new PixyError('Stdout ("-") is not supported for directory outputs. Provide a directory path.', {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }
    const workDir =
      action === 'frames'
        ? explicitDir
          ? path.resolve(explicitDir)
          : getDefaultOutputDir(inputPath, false, 'media', 'frames')
        : await fs.mkdtemp(path.join(os.tmpdir(), 'pixy-sheet-'));

    await fs.mkdir(workDir, { recursive: true });

    try {
      const framePaths: { path: string; timeSec: number }[] = [];
      for (let i = 0; i < count; i++) {
        const t = duration > 0 ? ((i + 0.5) / count) * duration : i;
        const frameFile = path.join(workDir, `${baseName}_frame_${String(i + 1).padStart(2, '0')}.png`);
        await assertWritable(frameFile, ctx.noClobber);
        await execFileAsync(ffmpeg, [
          '-y',
          '-ss', t.toFixed(3),
          '-i', inputPath,
          '-frames:v', '1',
          '-vf', `scale=${thumbWidth}:-1`,
          frameFile,
        ]);
        framePaths.push({ path: frameFile, timeSec: t });
      }

      if (framePaths.length === 0) {
        throw new PixyError('No frames could be extracted from the video.', {
          code: 'VIDEO_NO_FRAMES',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }

      if (action === 'frames') {
        return {
          data: { input: inputPath, outputDir: workDir, frames: framePaths },
          text: [`Extracted ${framePaths.length} frame(s) to ${workDir}:`, ...framePaths.map((f) => ` - ${f.path}`)].join('\n'),
        };
      }

      // Build contact-sheet grid via Sharp
      const firstMeta = await sharp(framePaths[0].path).metadata();
      const cellW = firstMeta.width ?? thumbWidth;
      const cellH = firstMeta.height ?? Math.round((thumbWidth * 9) / 16);
      const labelH = 22;
      const pad = 8;
      const rows = Math.ceil(framePaths.length / cols);
      const canvasW = cols * cellW + (cols + 1) * pad;
      const canvasH = rows * (cellH + labelH) + (rows + 1) * pad;

      const composites: OverlayOptions[] = [];
      for (let i = 0; i < framePaths.length; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const left = pad + c * (cellW + pad);
        const top = pad + r * (cellH + labelH + pad);
        const labelSvg = Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${cellW}" height="${labelH}"><rect width="${cellW}" height="${labelH}" fill="#0f172a"/><text x="6" y="15" font-family="Consolas, monospace" font-size="12" fill="#f8fafc">#${i + 1} ${formatTimestamp(framePaths[i].timeSec)}</text></svg>`
        );
        composites.push({ input: labelSvg, left, top });
        composites.push({ input: framePaths[i].path, left, top: top + labelH });
      }

      const sheetOut = await resolveFileOutput({
        inputPath,
        domain: 'media',
        action: 'contact-sheet',
        defaultFilename: `${baseName}_contact_sheet.png`,
        explicitOutput: typeof args.output === 'string' ? args.output : undefined,
        noClobber: ctx.noClobber,
        allowStdout: false,
      });

      const infoOut = await sharp({
        create: { width: canvasW, height: canvasH, channels: 4, background: '#020617' },
      })
        .composite(composites)
        .png({ compressionLevel: 8 })
        .toFile(sheetOut);

      return {
        data: {
          input: inputPath,
          output: sheetOut,
          frames: framePaths.length,
          width: infoOut.width,
          height: infoOut.height,
        },
        text: `Generated contact sheet (${framePaths.length} frames): ${sheetOut}`,
      };
    } finally {
      if (action === 'contact-sheet') {
        await fs.rm(workDir, { recursive: true, force: true });
      }
    }
  }

  // trim / compress / to-gif / to-webp
  const outExt = action === 'to-gif' ? '.gif' : action === 'to-webp' ? '.webp' : path.extname(inputPath) || '.mp4';
  const outPath = await resolveFileOutput({
    inputPath,
    domain: 'media',
    action,
    defaultFilename: `${baseName}_${action}${outExt}`,
    explicitOutput: typeof args.output === 'string' ? args.output : undefined,
    noClobber: ctx.noClobber,
    allowStdout: false,
  });

  const ffArgs: string[] = ['-y'];
  if (typeof args.start === 'string') ffArgs.push('-ss', args.start);
  if (typeof args.end === 'string' && typeof args.duration !== 'string') ffArgs.push('-to', args.end);
  ffArgs.push('-i', inputPath);
  if (typeof args.duration === 'string') ffArgs.push('-t', args.duration);

  if (action === 'trim') {
    ffArgs.push('-c', 'copy');
  } else if (action === 'compress') {
    const crf = args.crf !== undefined ? String(args.crf) : '28';
    ffArgs.push('-c:v', 'libx264', '-crf', crf, '-preset', 'medium', '-c:a', 'aac');
  } else if (action === 'to-gif') {
    const fps = args.fps !== undefined ? String(args.fps) : '12';
    const w = args.width !== undefined ? String(args.width) : '480';
    ffArgs.push(
      '-vf',
      `fps=${fps},scale=${w}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`
    );
  } else if (action === 'to-webp') {
    const fps = args.fps !== undefined ? String(args.fps) : '12';
    const w = args.width !== undefined ? String(args.width) : '480';
    ffArgs.push('-vf', `fps=${fps},scale=${w}:-1:flags=lanczos`, '-loop', '0');
  }

  ffArgs.push(outPath);
  await execFileAsync(ffmpeg, ffArgs, { signal: ctx.signal });
  const stat = await fs.stat(outPath);

  return {
    data: { input: inputPath, output: outPath, action, sizeBytes: stat.size },
    text: `Saved ${action} output: ${outPath} (${stat.size} bytes)`,
  };
};
