import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { readInputText, writeOutputText } from '../../core/io.js';
import { resolveFileOutput } from '../../core/output.js';
import { ToolHandler } from '../../core/types.js';

interface Finding {
  rule: string;
  line: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER_RE = /^(?:changeme|example|your[_-]?api[_-]?key|dummy|placeholder|test[_-]?secret|x{6,}|0{6,})$/i;

function shannonEntropy(str: string): number {
  if (!str) return 0;
  const counts = new Map<string, number>();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let h = 0;
  for (const count of counts.values()) {
    const p = count / str.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

export function redactSecrets(
  input: string,
  replacement = '[REDACTED]',
  useEntropy = true
): { redactedText: string; findings: Finding[] } {
  const findings: Finding[] = [];
  const pemSentinels: string[] = [];
  let text = input;

  // 1. PEM Private Keys (multi-line): replace with newline-preserving sentinels so line numbers stay exact
  text = text.replace(
    /-----BEGIN (?:RSA |DSA |EC |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |DSA |EC |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
    (match, offset: number) => {
      findings.push({ rule: 'pem-private-key', line: lineNumberAt(text, offset) });
      const nlCount = (match.match(/\n/g) ?? []).length;
      const sentinel = `\0PIXY_PEM_${pemSentinels.length}\0${'\n'.repeat(nlCount)}`;
      pemSentinels.push(sentinel);
      return sentinel;
    }
  );

  const replacePattern = (rule: string, regex: RegExp, replacer: (...args: string[]) => string) => {
    text = text.replace(regex, (...args) => {
      const offset = Number(args[args.length - 2]);
      findings.push({ rule, line: lineNumberAt(text, offset) });
      return replacer(...args);
    });
  };

  // 2. DB Connection URLs (preserve scheme/user/host, redact password only)
  replacePattern(
    'database-url-password',
    /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|mssql):\/\/[^\s:@"'`]+:)([^\s@"'`]+)(@[^\s"'`]+)/gi,
    (_full, prefix, _pass, suffix) => `${prefix}${replacement}${suffix}`
  );

  // 3. Structured provider tokens
  const prefixRules: { rule: string; regex: RegExp }[] = [
    { rule: 'aws-access-key', regex: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/g },
    { rule: 'github-token', regex: /\b(?:gh[pousr]_[A-Za-z0-9_]{36,255}|github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59})\b/g },
    { rule: 'openai-key', regex: /\b(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20})\b/g },
    { rule: 'anthropic-key', regex: /\bsk-ant-(?:api|admin)[0-9]{2}-[A-Za-z0-9_-]{80,110}AA\b/g },
    { rule: 'google-api-key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g },
    { rule: 'stripe-secret-key', regex: /\b[rs]k_(?:live|test)_[0-9a-zA-Z]{24,99}\b/g },
    { rule: 'slack-token', regex: /\b(?:xox[baprs]-[0-9]{10,13}-[0-9]{10,13}-[a-zA-Z0-9]{24,34}|xoxe\.xox[bp]-[0-9]-[A-Za-z0-9-]+)\b/g },
    { rule: 'slack-webhook', regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g },
    { rule: 'jwt', regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  ];

  for (const { rule, regex } of prefixRules) {
    replacePattern(rule, regex, () => replacement);
  }

  // 4. Bearer headers
  text = text.replace(/(authorization["']?\s*[:=]\s*["']?bearer\s+)([A-Za-z0-9._~+/=-]{20,})/gi, (full, prefix: string, token: string, offset: number) => {
    if (token === replacement) return full;
    if (useEntropy && shannonEntropy(token) < 3.5) return full;
    findings.push({ rule: 'bearer-token', line: lineNumberAt(text, offset) });
    return `${prefix}${replacement}`;
  });

  // 5. Context-gated generic secret assignment with Shannon entropy filter (supports env/YAML/JSON)
  if (useEntropy) {
    text = text.replace(
      /(["']?\b[A-Za-z0-9_]*(?:secret|token|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_]*["']?\s*[:=]\s*["']?)([^\s"'`<>]{16,})(["']?)/gi,
      (full, prefix: string, val: string, suffix: string, offset: number) => {
        if (val === replacement || UUID_RE.test(val) || PLACEHOLDER_RE.test(val)) return full;
        if (val.includes('://') || val.startsWith('/') || /^[A-Za-z]:\\/.test(val)) return full;
        if (shannonEntropy(val) < 3.5) return full;
        findings.push({ rule: 'generic-high-entropy-secret', line: lineNumberAt(text, offset) });
        return `${prefix}${replacement}${suffix}`;
      }
    );
  }

  // Restore multi-line PEM sentinels to exact replacement string
  for (const sentinel of pemSentinels) {
    text = text.replace(sentinel, replacement);
  }

  return { redactedText: text, findings };
}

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
  const useEntropy = !args.noEntropy;

  const { redactedText, findings } = redactSecrets(input, replacement, useEntropy);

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
