import path from 'node:path';
import iconv from 'iconv-lite';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath, readInputBuffer, writeOutputBuffer } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

export type DetectedEncoding = 'utf8' | 'utf8-bom' | 'utf16le' | 'utf16be' | 'utf32le' | 'utf32be' | 'windows-1252';

function detectEncoding(buf: Buffer): { encoding: DetectedEncoding; bom: boolean; iconvName: string } {
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xfe && buf[2] === 0x00 && buf[3] === 0x00) {
    return { encoding: 'utf32le', bom: true, iconvName: 'utf-32le' };
  }
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0xfe && buf[3] === 0xff) {
    return { encoding: 'utf32be', bom: true, iconvName: 'utf-32be' };
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { encoding: 'utf8-bom', bom: true, iconvName: 'utf-8' };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { encoding: 'utf16le', bom: true, iconvName: 'utf-16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { encoding: 'utf16be', bom: true, iconvName: 'utf-16be' };
  }

  // BOM-less UTF-16 heuristic (common with Windows PowerShell 5.1 Out-File / >)
  if (buf.length >= 4 && buf.length % 2 === 0) {
    let evenZeros = 0;
    let oddZeros = 0;
    const sampleLen = Math.min(buf.length, 512);
    for (let i = 0; i < sampleLen; i += 2) {
      if (buf[i] === 0) evenZeros++;
      if (buf[i + 1] === 0) oddZeros++;
    }
    const pairs = sampleLen / 2;
    if (oddZeros > pairs * 0.4 && evenZeros < pairs * 0.1) {
      return { encoding: 'utf16le', bom: false, iconvName: 'utf-16le' };
    }
    if (evenZeros > pairs * 0.4 && oddZeros < pairs * 0.1) {
      return { encoding: 'utf16be', bom: false, iconvName: 'utf-16be' };
    }
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return { encoding: 'utf8', bom: false, iconvName: 'utf-8' };
  } catch {
    return { encoding: 'windows-1252', bom: false, iconvName: 'windows-1252' };
  }
}

function analyzeLineEndings(text: string): { lf: number; crlf: number; lineEndings: 'lf' | 'crlf' | 'mixed' | 'none' } {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const withoutCrlf = text.replace(/\r\n/g, '');
  const lf = (withoutCrlf.match(/\n/g) ?? []).length;
  const lineEndings =
    crlf > 0 && lf > 0 ? 'mixed' : crlf > 0 ? 'crlf' : lf > 0 ? 'lf' : 'none';
  return { lf, crlf, lineEndings };
}

function encodeTarget(text: string, target: string): Buffer {
  switch (target) {
    case 'utf8':
      return iconv.encode(text, 'utf-8', { addBOM: false });
    case 'utf8-bom':
      return iconv.encode(text, 'utf-8', { addBOM: true });
    case 'utf16le':
      return iconv.encode(text, 'utf-16le', { addBOM: true });
    case 'utf16be':
      return iconv.encode(text, 'utf-16be', { addBOM: true });
    case 'windows-1252':
      return iconv.encode(text, 'windows-1252');
    default:
      throw new PixyError(`Unsupported target encoding: ${target}`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
        hint: 'Supported: utf8, utf8-bom, utf16le, utf16be, windows-1252.',
      });
  }
}

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const buf = await readInputBuffer(rawInput);
  const detected = detectEncoding(buf);
  const decoded = iconv.decode(buf, detected.iconvName, { stripBOM: true });
  const eolStats = analyzeLineEndings(decoded);

  const toEnc = typeof args.to === 'string' ? args.to : undefined;
  const targetEol = typeof args.eol === 'string' ? args.eol : undefined;

  if (targetEol && !['lf', 'crlf'].includes(targetEol)) {
    throw new PixyError('--eol must be lf or crlf.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let outputPath: string | null = null;
  let outputBytes: number | null = null;
  let wroteStdout = false;

  if (toEnc || targetEol) {
    let converted = decoded;
    if (targetEol === 'lf') {
      converted = converted.replace(/\r\n/g, '\n');
    } else if (targetEol === 'crlf') {
      converted = converted.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    }

    const finalEnc = toEnc ?? (detected.encoding.startsWith('utf32') ? 'utf8' : detected.encoding);
    const outBuf = encodeTarget(converted, finalEnc);

    let dest: string;
    if (args.inPlace) {
      if (rawInput === '-') {
        throw new PixyError('Cannot use --in-place with stdin (-).', {
          code: 'INVALID_OPTION',
          exitCode: ExitCode.INPUT_ERROR,
        });
      }
      dest = path.resolve(cleanPath(rawInput));
    } else {
      const base = rawInput === '-' ? 'stdin.txt' : path.basename(rawInput);
      dest = await resolveFileOutput({
        inputPath: rawInput,
        domain: 'text',
        action: 'encoding',
        defaultFilename: base,
        explicitOutput: typeof args.output === 'string' ? args.output : undefined,
        noClobber: ctx.noClobber,
      });
    }

    wroteStdout = dest === '-';
    outputPath = await writeOutputBuffer(dest, outBuf, Boolean(args.inPlace) ? false : ctx.noClobber);
    outputBytes = outBuf.length;
  }

  const data = {
    input: rawInput === '-' ? 'stdin' : path.resolve(cleanPath(rawInput)),
    sizeBytes: buf.length,
    encoding: detected.encoding,
    bom: detected.bom,
    lineEndings: eolStats.lineEndings,
    lfCount: eolStats.lf,
    crlfCount: eolStats.crlf,
    convertedTo: toEnc ?? null,
    targetEol: targetEol ?? null,
    output: outputPath ?? (wroteStdout ? 'stdout' : null),
    outputBytes,
  };

  const text = wroteStdout
    ? ''
    : [
        `File: ${data.input} (${data.sizeBytes} bytes)`,
        `Encoding: ${data.encoding} (BOM: ${data.bom}) | Line endings: ${data.lineEndings} (LF: ${data.lfCount}, CRLF: ${data.crlfCount})`,
        ...(data.output ? [`Converted output: ${data.output} (${outputBytes} bytes)`] : []),
      ].join('\n');

  return { data, text };
};
