export interface SecretFinding {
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

export function redactSecretsBrowser(
  input: string,
  replacement = '[REDACTED]',
  useEntropy = true
): { redactedText: string; findings: SecretFinding[] } {
  const findings: SecretFinding[] = [];
  const pemSentinels: string[] = [];
  let text = input;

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

  replacePattern(
    'database-url-password',
    /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|mssql):\/\/[^\s:@"'`]+:)([^\s@"'`]+)(@[^\s"'`]+)/gi,
    (_full, prefix, _pass, suffix) => `${prefix}${replacement}${suffix}`
  );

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

  replacePattern('bearer-token', /\b(Bearer\s+)([A-Za-z0-9\-._~+/]{16,}=*)/gi, (_full, prefix) => `${prefix}${replacement}`);

  text = text.replace(
    /\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY|AUTH_KEY)[A-Za-z0-9_]*)\s*([:=])\s*(["']?)([^\s"'`#]+)\3/gi,
    (full, key, sep, quote, val, offset: number) => {
      if (val === replacement || PLACEHOLDER_RE.test(val) || val.length < 4) return full;
      findings.push({ rule: 'env-secret-assignment', line: lineNumberAt(text, offset) });
      return `${key}${sep}${quote}${replacement}${quote}`;
    }
  );

  if (useEntropy) {
    text = text.replace(/(?<![A-Za-z0-9_+/=-])[A-Za-z0-9_+/=-]{20,}(?![A-Za-z0-9_+/=-])/g, (token, offset: number) => {
      if (token.includes(replacement) || UUID_RE.test(token)) return token;
      if (/^(?:https?|localhost|[a-f0-9]{32,64})$/i.test(token)) return token;
      if (token.includes('/') && !/[+=]/.test(token)) return token;
      if (shannonEntropy(token) >= 4.2) {
        findings.push({ rule: 'high-entropy-token', line: lineNumberAt(text, offset) });
        return replacement;
      }
      return token;
    });
  }

  for (let i = 0; i < pemSentinels.length; i++) {
    const nlCount = (pemSentinels[i].match(/\n/g) ?? []).length;
    text = text.replace(pemSentinels[i], replacement + '\n'.repeat(nlCount));
  }

  return { redactedText: text, findings };
}
