import path from 'node:path';
import { find as jsonPathFind } from 'padvinder';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { parseJsonText } from '../../lib/lossless-json.js';
import { detectDataFormat, type DataFormat } from '../../lib/data-format.js';

/**
 * Parse without importing the YAML/TOML/XML parsers when the input is JSON.
 * Loading those parsers costs ~200 ms at startup for a plain JSON query.
 */
async function parseInput(raw: string, format: DataFormat): Promise<unknown> {
  if (format === 'json') {
    try {
      return parseJsonText(raw, 'exact-integers').value;
    } catch (err) {
      throw new PixyError(`Failed to parse JSON: ${err instanceof Error ? err.message : String(err)}`, {
        code: 'PARSE_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
        cause: err,
      });
    }
  }
  const { parseStructuredData } = await import('../../lib/structured-data.js');
  return parseStructuredData(raw, format, { exactIntegers: true });
}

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
  const parsed = await parseInput(rawText, from);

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
