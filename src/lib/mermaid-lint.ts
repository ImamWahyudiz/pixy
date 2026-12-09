export interface MermaidLintIssue {
  line: number;
  column?: number;
  message: string;
  hint?: string;
}

export interface MermaidLintResult {
  valid: boolean;
  diagramType: string | null;
  unsupported: boolean;
  errors: MermaidLintIssue[];
  warnings: string[];
}

const UNSUPPORTED_TYPES = new Set([
  'gantt',
  'pie',
  'mindmap',
  'gitgraph',
  'timeline',
  'journey',
  'quadrantchart',
  'sankey-beta',
  'requirementdiagram',
  'c4context',
  'c4container',
  'c4component',
  'c4dynamic',
  'c4deployment',
  'packet-beta',
  'kanban',
  'architecture-beta',
  'block-beta',
  'zenuml',
  'radar-beta',
]);

const FLOWCHART_DIRS = new Set(['TD', 'TB', 'LR', 'BT', 'RL']);

function checkBalancedPairs(line: string, diagramType: string | null): { ok: boolean; col?: number; message?: string } {
  let target = line;
  if (diagramType === 'sequenceDiagram') {
    const colonIdx = target.indexOf(':');
    if (colonIdx !== -1) {
      target = target.slice(0, colonIdx);
    }
    target = target.replace(/<<?--?>>?|--?>>?|--?[x)]/g, ' ');
  }

  const stack: { ch: string; col: number }[] = [];
  const pairs: Record<string, string> = { '[': ']', '(': ')', '{': '}' };
  const closing: Record<string, string> = { ']': '[', ')': '(', '}': '{' };
  let inQuote = false;

  for (let i = 0; i < target.length; i++) {
    const c = target[i];
    if (c === '"' && (i === 0 || target[i - 1] !== '\\')) {
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;

    // Flowchart asymmetric flag node: `id>label]` (only after identifier char, never '-' or '.')
    if (
      diagramType === 'flowchart' &&
      c === '>' &&
      i > 0 &&
      /[A-Za-z0-9_]/.test(target[i - 1]) &&
      target.indexOf(']', i + 1) !== -1
    ) {
      stack.push({ ch: '[', col: i + 1 });
      continue;
    }

    if (pairs[c]) {
      stack.push({ ch: c, col: i + 1 });
    } else if (closing[c]) {
      if (stack.length === 0) {
        return { ok: false, col: i + 1, message: `Unexpected closing "${c}"` };
      }
      const top = stack[stack.length - 1];
      if (top.ch !== closing[c]) {
        return { ok: false, col: i + 1, message: `Mismatched "${c}" (expected closing for "${top.ch}")` };
      }
      stack.pop();
    }
  }

  if (inQuote) {
    return { ok: false, message: 'Unclosed string literal (missing closing `"`) ' };
  }
  if (stack.length > 0) {
    const top = stack[stack.length - 1];
    return { ok: false, col: top.col, message: `Unclosed "${top.ch}"` };
  }
  return { ok: true };
}

const FLOWCHART_DIRECTIVE_RE =
  /^(?:subgraph|end|direction|classDef|class|style|linkStyle|click|accTitle|accDescr)\b/i;
const FLOWCHART_CONNECTOR_RE =
  /(?:-->|<--|---|-\.->|-\.-|==>|===|<-->|o--o|x--x|--o|--x|o--|x--|~~~|&|--\s|\s-->|==\s|\s==>|\.-)/;
const FLOWCHART_STANDALONE_NODE_RE =
  /^[A-Za-z0-9_.-]+(?:\s*(?:\[[\s\S]*\]|\([\s\S]*\)|\{[\s\S]*\}|>[\s\S]*\]|@\{[\s\S]*\}))?(?::::[A-zA-Z0-9_-]+)?$/;

const SEQUENCE_DIRECTIVE_RE =
  /^(?:participant|actor|create|destroy|note|loop|alt|else|opt|par|and|critical|option|break|rect|end|activate|deactivate|autonumber|box|link|links|title|properties|details|accTitle|accDescr)\b/i;
const SEQUENCE_ARROW_RE = /(?:<<?--?>>?|--?>>?|--?[x)])/;

const STATE_STATEMENT_RE =
  /^(?:state\b|note\b|end\s+note\b|direction\b|classDef\b|class\b|style\b|\[\*\]|accTitle\b|accDescr\b|.*(?:-->|:|\{|\}|--)$|.*-->.*)/i;
const CLASS_STATEMENT_RE =
  /^(?:class\b|interface\b|namespace\b|direction\b|note\b|link\b|callback\b|cssClass\b|style\b|classDef\b|accTitle\b|accDescr\b|\}|\{|[+~#-]|.+:\s*.+|.+?(?:<\|--|--\|>|\*--|--\*|o--|--o|<--|-->|\.\.\|>|<\|\.\.|\.\.|--)\s*\S+)/i;
const ER_STATEMENT_RE =
  /^(?:direction\b|accTitle\b|accDescr\b|\}|\{|[A-Za-z0-9_-]+\s*\{|[A-Za-z0-9_"-]+\s+[|o}{]+(?:--|\.\.)[|o}{]+\s+[A-Za-z0-9_"-]+)/i;
const XY_STATEMENT_RE =
  /^(?:title\b|x-axis\b|y-axis\b|bar\b|line\b|accTitle\b|accDescr\b)/i;

export function stripMermaidFrontmatter(source: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('%%'))) {
    i++;
  }
  if (i < lines.length && lines[i].trim() === '---') {
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() === '---') {
        return [...lines.slice(0, i), ...lines.slice(j + 1)].join('\n');
      }
    }
  }
  return source;
}

export function lintMermaid(source: string): MermaidLintResult {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const errors: MermaidLintIssue[] = [];
  const warnings: string[] = [];

  // Skip optional YAML frontmatter (`--- ... ---`) at top of file
  let scanStart = 0;
  while (scanStart < lines.length && (!lines[scanStart].trim() || lines[scanStart].trim().startsWith('%%'))) {
    scanStart++;
  }
  if (scanStart < lines.length && lines[scanStart].trim() === '---') {
    let closedFrontmatter = -1;
    for (let i = scanStart + 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        closedFrontmatter = i;
        break;
      }
    }
    if (closedFrontmatter !== -1) {
      scanStart = closedFrontmatter + 1;
    }
  }

  let headerLineIdx = -1;
  let headerText = '';
  for (let i = scanStart; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    headerLineIdx = i;
    headerText = trimmed;
    break;
  }

  if (headerLineIdx === -1) {
    return {
      valid: false,
      diagramType: null,
      unsupported: false,
      errors: [{ line: 1, message: 'Empty Mermaid diagram.', hint: 'Start with a diagram header such as "flowchart TD" or "sequenceDiagram".' }],
      warnings: [],
    };
  }

  const headerTokens = headerText.split(/\s+/);
  const firstWord = headerTokens[0];
  const lowerHeader = firstWord.toLowerCase();

  if (UNSUPPORTED_TYPES.has(lowerHeader)) {
    return {
      valid: false,
      diagramType: firstWord,
      unsupported: true,
      errors: [
        {
          line: headerLineIdx + 1,
          message: `Diagram type "${firstWord}" is not supported in zero-Chromium core.`,
          hint: 'Run: pixy pack install diagram-full',
        },
      ],
      warnings: [],
    };
  }

  let diagramType: string | null = null;
  if (lowerHeader === 'flowchart' || lowerHeader === 'graph') {
    diagramType = 'flowchart';
    if (headerTokens[1] && !FLOWCHART_DIRS.has(headerTokens[1].toUpperCase())) {
      errors.push({
        line: headerLineIdx + 1,
        column: headerText.indexOf(headerTokens[1]) + 1,
        message: `Invalid flowchart direction "${headerTokens[1]}".`,
        hint: 'Use one of: TD, TB, LR, BT, RL.',
      });
    }
  } else if (firstWord === 'sequenceDiagram') {
    diagramType = 'sequenceDiagram';
  } else if (firstWord === 'stateDiagram' || firstWord === 'stateDiagram-v2') {
    diagramType = firstWord;
  } else if (firstWord === 'classDiagram') {
    diagramType = 'classDiagram';
  } else if (firstWord === 'erDiagram') {
    diagramType = 'erDiagram';
  } else if (lowerHeader === 'xychart' || lowerHeader === 'xychart-beta') {
    diagramType = 'xychart-beta';
  } else {
    return {
      valid: false,
      diagramType: null,
      unsupported: false,
      errors: [
        {
          line: headerLineIdx + 1,
          message: `Unrecognized Mermaid header "${headerText}".`,
          hint: 'Supported headers: flowchart, graph, sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram, xychart-beta.',
        },
      ],
      warnings: [],
    };
  }

  // Body validation
  let bodyLineCount = 0;
  const blockStack: { kind: string; line: number }[] = [];
  let braceDepth = 0;

  for (let i = headerLineIdx + 1; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    bodyLineCount++;

    // Dangling arrow check (e.g. `A -->` or `A -.->` with nothing on the right)
    if (/(?:-->|---|-\.-|-\.->|==>|-->>|->>)\s*$/.test(trimmed)) {
      errors.push({
        line: lineNum,
        column: trimmed.length,
        message: 'Dangling edge/arrow with missing target node.',
        hint: 'Provide a target node after the arrow (e.g. A --> B).',
      });
      continue;
    }

    // Track block keywords scoped by diagramType
    if (diagramType === 'flowchart') {
      if (/^subgraph\b/i.test(trimmed)) {
        blockStack.push({ kind: 'subgraph', line: lineNum });
      } else if (/^end$/i.test(trimmed)) {
        if (blockStack.length === 0) {
          errors.push({ line: lineNum, message: 'Unexpected "end" without a matching opening block.' });
        } else {
          blockStack.pop();
        }
      }
    } else if (diagramType === 'sequenceDiagram') {
      if (/^(?:loop|alt|opt|par|critical|break|rect|box)\b/i.test(trimmed)) {
        const kw = trimmed.split(/\s+/)[0].toLowerCase();
        blockStack.push({ kind: kw, line: lineNum });
      } else if (/^note\b/i.test(trimmed) && !trimmed.includes(':')) {
        blockStack.push({ kind: 'note', line: lineNum });
      } else if (/^end(?:\s+note)?$/i.test(trimmed)) {
        if (blockStack.length === 0) {
          errors.push({ line: lineNum, message: 'Unexpected "end" without a matching opening block.' });
        } else {
          blockStack.pop();
        }
      }
    }

    // Track multi-line braces for classDiagram/erDiagram/stateDiagram blocks
    if (diagramType === 'erDiagram') {
      if (trimmed.endsWith('{')) {
        braceDepth++;
      } else if (trimmed === '}') {
        if (braceDepth <= 0) {
          errors.push({
            line: lineNum,
            message: 'Unexpected closing "}" without matching "{".',
          });
        } else {
          braceDepth--;
        }
      } else if (braceDepth === 0 && !ER_STATEMENT_RE.test(trimmed)) {
        errors.push({
          line: lineNum,
          message: `Invalid erDiagram statement "${trimmed}".`,
        });
      }
    } else {
      const opens = (trimmed.match(/\{/g) ?? []).length;
      const closes = (trimmed.match(/\}/g) ?? []).length;
      if (opens === closes) {
        const bal = checkBalancedPairs(trimmed, diagramType);
        if (!bal.ok) {
          errors.push({
            line: lineNum,
            column: bal.col,
            message: bal.message ?? 'Unbalanced brackets or quotes.',
          });
          continue;
        }
      } else {
        braceDepth += opens - closes;
        if (braceDepth < 0) {
          errors.push({
            line: lineNum,
            message: 'Unexpected closing "}" without matching "{".',
          });
          braceDepth = 0;
          continue;
        }
      }

      if (diagramType === 'flowchart') {
        const noSemi = trimmed.replace(/;\s*$/, '');
        if (
          !FLOWCHART_DIRECTIVE_RE.test(noSemi) &&
          !FLOWCHART_CONNECTOR_RE.test(noSemi) &&
          !FLOWCHART_STANDALONE_NODE_RE.test(noSemi)
        ) {
          errors.push({
            line: lineNum,
            message: `Invalid flowchart statement "${trimmed}".`,
            hint: 'Use a valid node/edge statement (e.g. A[Start] --> B[End]) or directive.',
          });
        }
      } else if (diagramType === 'sequenceDiagram') {
        if (!SEQUENCE_DIRECTIVE_RE.test(trimmed) && !SEQUENCE_ARROW_RE.test(trimmed)) {
          errors.push({
            line: lineNum,
            message: `Invalid sequenceDiagram statement "${trimmed}".`,
            hint: 'Use a valid message arrow (e.g. Alice->>Bob: Hello) or participant/block keyword.',
          });
        }
      } else if (diagramType === 'stateDiagram' || diagramType === 'stateDiagram-v2') {
        if (!STATE_STATEMENT_RE.test(trimmed)) {
          errors.push({
            line: lineNum,
            message: `Invalid stateDiagram statement "${trimmed}".`,
          });
        }
      } else if (diagramType === 'classDiagram' && braceDepth === 0) {
        if (!CLASS_STATEMENT_RE.test(trimmed)) {
          errors.push({
            line: lineNum,
            message: `Invalid classDiagram statement "${trimmed}".`,
          });
        }
      } else if (diagramType === 'xychart-beta') {
        if (!XY_STATEMENT_RE.test(trimmed)) {
          errors.push({
            line: lineNum,
            message: `Invalid xychart-beta statement "${trimmed}".`,
          });
        }
      }
    }
  }

  if (bodyLineCount === 0) {
    errors.push({
      line: headerLineIdx + 1,
      message: `Diagram "${diagramType}" has no body statements.`,
      hint: 'Add at least one node, edge, or series after the header.',
    });
  }

  for (const unclosed of blockStack) {
    errors.push({
      line: unclosed.line,
      message: `Unclosed "${unclosed.kind}" block (missing "end").`,
    });
  }

  if (braceDepth > 0) {
    errors.push({
      line: lines.length,
      message: `Unclosed "{" block (${braceDepth} remaining).`,
    });
  }

  return {
    valid: errors.length === 0,
    diagramType,
    unsupported: false,
    errors,
    warnings,
  };
}
