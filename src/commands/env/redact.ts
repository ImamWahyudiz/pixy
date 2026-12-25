import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';
import { redactSecrets } from '../../lib/redact.js';

export const handler: ToolHandler = async (args, ctx) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const input = await readInputText(rawInput);
  const replacement = typeof args.replacement === 'string' ? args.replacement : '[REDACTED]';
  const { redactedText, findings } = redactSecrets(input, { replacement, entropy: !args.noEntropy });

  let savedPath: string | null = null;
  let wroteStdout = false;
  if (typeof args.output === 'string') {
    const outPath = await resolveFileOutput({
      inputPath: rawInput,
      domain: 'env',
      action: 'redact',
      defaultFilename: rawInput === '-' ? 'redacted.log' : path.basename(rawInput),
      explicitOutput: args.output,
      noClobber: ctx.noClobber,
    });
    wroteStdout = outPath === '-';
    savedPath = await writeOutputText(outPath, redactedText, ctx.noClobber);
  }

  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      output: savedPath ?? (wroteStdout ? 'stdout' : null),
      findingsCount: findings.length,
      findings,
      redactedText: savedPath || wroteStdout ? undefined : redactedText,
    },
    text: wroteStdout
      ? ''
      : savedPath
        ? `Redacted ${findings.length} secret(s) -> ${savedPath}`
        : redactedText,
  };
};
