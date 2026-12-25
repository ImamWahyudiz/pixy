import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { structuralDiff } from '../../lib/json-diff.js';
import { detectDataFormat } from '../../lib/data-format.js';
import { parseStructuredData } from '../../lib/structured-data.js';

export const handler: ToolHandler = async (args) => {
  const rawA = String(args.fileA ?? '').trim();
  const rawB = String(args.fileB ?? '').trim();
  if (!rawA || !rawB) {
    throw new PixyError('Missing required arguments: fileA and fileB.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const [textA, textB] = await Promise.all([readInputText(rawA), readInputText(rawB)]);
  const fmtArg = typeof args.from === 'string' ? args.from : 'auto';
  const fmtA = detectDataFormat(rawA, textA, fmtArg);
  const fmtB = detectDataFormat(rawB, textB, fmtArg);

  const objA = parseStructuredData(textA, fmtA, { exactIntegers: true });
  const objB = parseStructuredData(textB, fmtB, { exactIntegers: true });
  const ops = structuralDiff(objA, objB);

  const lines =
    ops.length === 0
      ? ['Identical (no structural differences).']
      : [
          `Found ${ops.length} structural difference(s):`,
          ...ops.map((o) => {
            if (o.op === 'add') return `  + ${o.path} = ${JSON.stringify(o.value)}`;
            if (o.op === 'remove') return `  - ${o.path} (was ${JSON.stringify(o.oldValue)})`;
            return `  ~ ${o.path}: ${JSON.stringify(o.oldValue)} -> ${JSON.stringify(o.value)}`;
          }),
        ];

  return {
    data: {
      fileA: path.resolve(rawA),
      fileB: path.resolve(rawB),
      identical: ops.length === 0,
      changeCount: ops.length,
      ops,
    },
    text: lines.join('\n'),
  };
};
