import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';
import { lintMermaid, stripMermaidFrontmatter } from '../../lib/mermaid-lint.js';
import { detectDiagramType } from './render.js';

export const handler: ToolHandler = async (args) => {
  const rawInput = String(args.inputPath ?? '').trim();
  if (!rawInput) {
    throw new PixyError('Missing required argument: inputPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const source = await readInputText(rawInput);
  const type = detectDiagramType(source, rawInput, typeof args.type === 'string' ? args.type : 'auto');

  if (type === 'mermaid') {
    const lint = lintMermaid(source);
    if (lint.unsupported) {
      const first = lint.errors[0];
      throw new PixyError(first.message, {
        code: 'UNSUPPORTED_DIAGRAM',
        exitCode: ExitCode.MISSING_PACK,
        line: first.line,
        hint: first.hint,
      });
    }
    if (!lint.valid) {
      const first = lint.errors[0];
      throw new PixyError(
        `${first.message}${lint.errors.length > 1 ? ` (+${lint.errors.length - 1} more error(s))` : ''}`,
        {
          code: 'MERMAID_SYNTAX_ERROR',
          exitCode: ExitCode.INPUT_ERROR,
          line: first.line,
          column: first.column,
          hint: first.hint,
        }
      );
    }

    try {
      const { renderMermaidSVG } = await import('beautiful-mermaid');
      renderMermaidSVG(stripMermaidFrontmatter(source));
    } catch (err) {
      throw new PixyError(err instanceof Error ? err.message : 'Mermaid render validation failed.', {
        code: 'MERMAID_SYNTAX_ERROR',
        exitCode: ExitCode.INPUT_ERROR,
      });
    }

    return {
      data: {
        valid: true,
        type: 'mermaid',
        diagramType: lint.diagramType,
        errors: [],
        warnings: lint.warnings,
      },
      text: `Valid Mermaid (${lint.diagramType}): ${rawInput === '-' ? 'stdin' : path.resolve(rawInput)}`,
      warnings: lint.warnings,
    };
  }

  const { instance } = await import('@viz-js/viz');
  const viz = await instance();
  const res = viz.render(source, { format: 'svg' });
  if (res.status === 'failure') {
    const firstErr = res.errors.find((e) => e.level === 'error') ?? res.errors[0];
    const msg = firstErr?.message ?? 'Graphviz DOT syntax error.';
    const lineMatch = msg.match(/line\s+(\d+)/i);
    throw new PixyError(msg, {
      code: 'DOT_SYNTAX_ERROR',
      exitCode: ExitCode.INPUT_ERROR,
      line: lineMatch ? Number(lineMatch[1]) : undefined,
    });
  }

  const warnings = res.errors.filter((e) => e.level === 'warning').map((e) => e.message);
  return {
    data: {
      valid: true,
      type: 'dot',
      diagramType: 'dot',
      errors: [],
      warnings,
    },
    text: `Valid Graphviz DOT: ${rawInput === '-' ? 'stdin' : path.resolve(rawInput)}`,
    warnings,
  };
};
