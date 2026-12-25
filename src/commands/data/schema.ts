import path from 'node:path';
import { Validator, type Schema, type SchemaDraft } from '@cfworker/json-schema';
import YAML, { LineCounter } from 'yaml';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { detectDataFormat } from '../../lib/data-format.js';
import { parseStructuredData } from '../../lib/structured-data.js';

function pointerToSegments(instanceLocation: string): (string | number)[] {
  const cleaned = instanceLocation.replace(/^#/, '');
  if (!cleaned || cleaned === '/') return [];
  return cleaned
    .slice(1)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'))
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

function detectSchemaDraft(schemaObj: Record<string, unknown>, draftArg: string): SchemaDraft {
  if (draftArg === '4' || draftArg === '7' || draftArg === '2019-09' || draftArg === '2020-12') {
    return draftArg;
  }
  const ref = typeof schemaObj.$schema === 'string' ? schemaObj.$schema.toLowerCase() : '';
  if (ref.includes('draft-04') || ref.includes('draft/04')) return '4';
  if (ref.includes('draft-07') || ref.includes('draft/07')) return '7';
  if (ref.includes('2019-09')) return '2019-09';
  return '2020-12';
}

function locateErrorPosition(
  rawText: string,
  instanceLocation: string,
  dataFmt: string
): { line?: number; column?: number } {
  if (dataFmt === 'toml') {
    const parts = instanceLocation
      .replace(/^#/, '')
      .split('/')
      .filter(Boolean)
      .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    const leaf = parts[parts.length - 1];
    if (leaf) {
      const lines = rawText.replace(/\r\n/g, '\n').split('\n');
      const escaped = leaf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const keyRe = new RegExp(`^\\s*${escaped}\\s*=`);
      const tableRe = new RegExp(`^\\s*\\[${escaped}\\]`);
      for (let i = 0; i < lines.length; i++) {
        if (keyRe.test(lines[i]) || tableRe.test(lines[i])) {
          return { line: i + 1, column: 1 };
        }
      }
    }
    return {};
  }
  try {
    const lineCounter = new LineCounter();
    const doc = YAML.parseDocument(rawText, { lineCounter });
    const segments = pointerToSegments(instanceLocation);
    let node: unknown = segments.length === 0 ? doc.contents : doc.getIn(segments, true);
    if (!node && segments.length > 0) {
      node = doc.getIn(segments.slice(0, -1), true);
    }
    const range = (node as { range?: [number, number, number] } | null)?.range;
    if (range && typeof range[0] === 'number') {
      const pos = lineCounter.linePos(range[0]);
      return { line: pos.line, column: pos.col };
    }
  } catch {
    // ignore location lookup failure
  }
  return {};
}

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  const rawSchema = String(args.schemaPath ?? '').trim();
  if (!rawInput || !rawSchema) {
    throw new PixyError('Missing required arguments: inputPath and schemaPath.', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const [dataText, schemaText] = await Promise.all([readInputText(rawInput), readInputText(rawSchema)]);
  const dataFmt = detectDataFormat(rawInput, dataText, 'auto');
  const schemaFmt = detectDataFormat(rawSchema, schemaText, 'auto');

  const instance = parseStructuredData(dataText, dataFmt);
  const schemaObj = parseStructuredData(schemaText, schemaFmt) as Schema;

  const draftArg = typeof args.draft === 'string' ? args.draft : 'auto';
  const draft = detectSchemaDraft(schemaObj as Record<string, unknown>, draftArg);

  const validator = new Validator(schemaObj, draft);
  const res = validator.validate(instance);

  if (!res.valid) {
    const enriched = res.errors
      .map((e) => {
        const pos = locateErrorPosition(dataText, e.instanceLocation, dataFmt);
        return {
          path: e.instanceLocation,
          keyword: e.keyword,
          message: e.error,
          ...pos,
        };
      })
      .sort((a, b) => b.path.length - a.path.length);
    const first = enriched[0];
    const summaryList = enriched
      .slice(0, 5)
      .map((e) => `${e.path}${e.line ? ` (line ${e.line})` : ''}: ${e.message}`)
      .join(' | ');
    throw new PixyError(
      `Schema validation failed (${enriched.length} error(s)): ${first.path} - ${first.message}`,
      {
        code: 'SCHEMA_VALIDATION_FAILED',
        exitCode: ExitCode.INPUT_ERROR,
        line: first.line,
        column: first.column,
        hint: enriched.length > 1 ? `Errors: ${summaryList}` : `First error at ${first.path} (${first.keyword})`,
      }
    );
  }

  return {
    data: {
      valid: true,
      input: rawInput === '-' ? 'stdin' : path.resolve(rawInput),
      schema: path.resolve(rawSchema),
      draft,
      errors: [],
    },
    text: `Valid against JSON Schema (${draft}): ${rawInput === '-' ? 'stdin' : path.resolve(rawInput)}`,
  };
};
