import path from 'node:path';
import { find as jsonPathFind } from 'padvinder';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { detectDataFormat, parseStructuredData } from './convert.js';

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const expr = String(args.expression ?? '').trim();
  if (!rawInput || !expr) {
    throw new PixyError('Missing required arguments: inputPath and expression.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const rawText = await readInputText(rawInput);
  const from = detectDataFormat(rawInput, rawText, typeof args.from === 'string' ? args.from : 'auto');
  const parsed = parseStructuredData(rawText, from);

  let matches: unknown[];
  try {
    matches = jsonPathFind(expr, parsed);
  } catch (err) {
    throw new PixyError(
      `Invalid RFC 9535 JSONPath expression: ${err instanceof Error ? err.message : String(err)}`,
      { code: 'INVALID_JSONPATH', exitCode: ExitCode.INPUT_ERROR, cause: err }
    );
  }

  const resultVal = args.first ? (matches[0] ?? null) : matches;
  return {
    data: {
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      expression: expr,
      count: matches.length,
      result: resultVal,
    },
    text: JSON.stringify(resultVal, null, 2),
  };
};
