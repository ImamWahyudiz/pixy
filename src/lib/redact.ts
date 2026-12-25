// Shared by the CLI and the web app, so this file must stay free of Node APIs.

export interface SecretFinding {
  rule: string;
  line: number;
}

export interface RedactOptions {
  replacement?: string;
  /** Also mask long random-looking values under names that only hint at a secret. */
  entropy?: boolean;
  /** Also mask long random-looking tokens that have no name next to them. */
  bareTokens?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLACEHOLDER_RE =
  /^(?:changeme|change[_-]me|example|your[_-][\w-]+|dummy|placeholder|test[_-]?secret|x{4,}|0{6,}|\*{3,}|\.{3,}|<[^>]*>|\[[A-Z _-]+\])$/i;
const LITERAL_RE = /^(?:true|false|null|none|nil|undefined|yes|no|string|number|boolean|str|int|any|unknown|required|optional)$/i;
const VARIABLE_RE = /^(?:\$\{[^}]*\}|\$\([^)]*\)|\$[A-Za-z_]\w*|%[A-Za-z_]\w*%|\{\{.*\}\})$/;
const PATH_RE = /^(?:\.{1,2}[\\/]|~[\\/]|[A-Za-z]:\\|\/(?:run|var|etc|home|root|usr|tmp|opt|mnt|app|srv|Users)\/)/;
const CODE_RE = /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\(|^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)+$/;

const RANDOM_RE = /\d[A-Za-z]|[a-z][A-Z][a-z][A-Z]/;

/**
 * True for source code such as `token = req.headers.auth`. Many tokens also have dots between their
 * parts, so anything that looks random counts as a secret, and so does a plain dotted value in a
 * .env line (NAME=a.b) or a YAML line (name: a.b).
 */
function isCode(assignment: string, value: string): boolean {
  if (!CODE_RE.test(value.replace(/[,;]$/, '')) || RANDOM_RE.test(value)) return false;
  if (/[A-Z][^=]*=$/.test(assignment)) return false;
  return !/:\s*$/.test(assignment) || /[(,;]/.test(value);
}

// A name that says its value is a secret, with an optional suffix such as DB_PASSWORD_PROD or API_KEY_2.
const SECRET_NAME =
  '(?:(?:[A-Za-z0-9_.-]*(?:secret|token|password|passwd|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|auth[_-]?key|secret[_-]?key|encryption[_-]?key)' +
  '|[A-Za-z0-9_.-]*[_-](?:pass|pwd)|pass|pwd)' +
  '(?:[_-]?(?:\\d+|prod|production|dev|staging|test|old|new|live|backup|primary|secondary|base64|b64))?)';

const MASK = '\0mask\0';

const PEM_LABEL = '(?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?';

const TOKEN_RULES: { rule: string; regex: RegExp }[] = [
  { rule: 'aws-access-key', regex: /\b(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16}\b/g },
  { rule: 'github-token', regex: /\b(?:gh[pousr]_[A-Za-z0-9_]{36,255}|github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59})\b/g },
  { rule: 'gitlab-token', regex: /\bgl(?:pat|dt|rt|cbt|ptt|ft|imt|agent|oas|soat)-[A-Za-z0-9_.-]{20,}/g },
  { rule: 'npm-token', regex: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { rule: 'pypi-token', regex: /\bpypi-[A-Za-z0-9_-]{50,}/g },
  { rule: 'huggingface-token', regex: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { rule: 'anthropic-key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { rule: 'openai-key', regex: /\bsk-(?:(?:proj|svcacct|admin|or-v1)-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{32,})/g },
  { rule: 'google-api-key', regex: /\bAIza[0-9A-Za-z\-_]{35}(?![0-9A-Za-z\-_])/g },
  { rule: 'google-oauth-token', regex: /\b(?:ya29\.[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{28})/g },
  { rule: 'stripe-secret-key', regex: /\b[rs]k_(?:live|test)_[0-9a-zA-Z]{24,99}\b/g },
  { rule: 'slack-token', regex: /\bxox[abeoprs](?:\.xox[bp])?-[A-Za-z0-9-]{10,}/g },
  { rule: 'slack-webhook', regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g },
  { rule: 'sendgrid-key', regex: /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{16,64}/g },
  { rule: 'digitalocean-token', regex: /\bdo[opr]_v1_[a-f0-9]{64}\b/g },
  { rule: 'telegram-bot-token', regex: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])/g },
  { rule: 'jwt', regex: /\beyJ[A-Za-z0-9_-]{10,2000}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
];

const OLD = '\0old\0';
const OLD_VALUE_RE = new RegExp(`^(?:(?:basic|bearer|token|apikey)\\s+)?${OLD}$`, 'i');

function shannonEntropy(str: string): number {
  const counts = new Map<string, number>();
  for (const ch of str) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const count of counts.values()) {
    const p = count / str.length;
    h -= p * Math.log2(p);
  }
  return h;
}

export function redactSecrets(
  input: string,
  options: RedactOptions = {}
): { redactedText: string; findings: SecretFinding[] } {
  const { replacement = '[REDACTED]', entropy = true, bareTokens = false } = options;
  const findings: SecretFinding[] = [];
  // Every masked value is MASK until the end, so that no later rule can match part of the replacement
  // text. Text that was already redacted becomes OLD, but only where it stands alone: with "X" as the
  // replacement, the X inside a key must not make that key look redacted.
  const old = replacement.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let text = /[^\s=:"'<>{}()[\],;&@/]/.test(replacement)
    ? input.replace(new RegExp(`(?<![\\w.+/~*-])${old}(?![\\w.+/~*-])`, 'g'), OLD)
    : input;

  // `replacer` returns null to leave a match alone.
  const replaceAll = (rule: string, regex: RegExp, replacer: (match: RegExpMatchArray) => string | null) => {
    const source = text;
    let line = 1;
    let counted = 0;
    let out = '';
    let copied = 0;
    for (const match of source.matchAll(regex)) {
      const masked = replacer(match);
      if (masked === null) continue;
      for (; counted < match.index; counted++) if (source.charCodeAt(counted) === 10) line++;
      findings.push({ rule, line });
      out += source.slice(copied, match.index) + masked;
      copied = match.index + match[0].length;
    }
    if (copied > 0) text = out + source.slice(copied);
  };

  const isMasked = (value: string) => value.includes(MASK) || value.includes('\0pem') || OLD_VALUE_RE.test(value);
  const isHarmless = (value: string) =>
    !value.trim() ||
    isMasked(value) ||
    PLACEHOLDER_RE.test(value) ||
    LITERAL_RE.test(value) ||
    VARIABLE_RE.test(value) ||
    PATH_RE.test(value) ||
    value.includes('://');

  // Private keys: a stand-in with the same number of newlines keeps later line numbers exact.
  const maskPem = (match: RegExpMatchArray) => {
    const newlines = match[0].split('\n').length - 1;
    return `\0pem${newlines}\0${'\n'.repeat(newlines)}`;
  };
  replaceAll('pem-private-key', new RegExp(`-----BEGIN ${PEM_LABEL}-----[\\s\\S]*?-----END ${PEM_LABEL}-----`, 'g'), maskPem);
  // A log cut off before the END line still holds key material.
  replaceAll('pem-private-key', new RegExp(`-----BEGIN ${PEM_LABEL}-----(?:(?:\\s|\\\\[rn])*[A-Za-z0-9+/=]{16,})*`, 'g'), maskPem);

  // Passwords in URLs. Database URLs often carry an unescaped "/" in the password; other URLs must
  // not, or "https://host:8080/a@b" would match.
  const maskUrl = (m: RegExpMatchArray) => (isMasked(m[2]) || VARIABLE_RE.test(m[2]) ? null : `${m[1]}${MASK}@`);
  replaceAll(
    'database-url-password',
    /\b((?:postgres(?:ql)?|mysql2?|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql|sqlserver|clickhouse)(?:\+\w+)?:\/\/[^\s:@/"'`]*:)([^\s"'`]+)@(?=[^\s"'`@])/gi,
    maskUrl
  );
  replaceAll('url-password', /\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/?#"'`]*:)([^\s/?#"'`]+)@(?=[^\s"'`@])/gi, maskUrl);

  for (const { rule, regex } of TOKEN_RULES) replaceAll(rule, regex, () => MASK);

  replaceAll(
    'authorization-header',
    /(\b(?:proxy-)?authorization\\?["']?\s*[:=]\s*\\?["']?(?:basic|bearer|token|apikey)\s+)([^\s"'\\,;]+)/gi,
    (m) => (isHarmless(m[2]) ? null : `${m[1]}${MASK}`)
  );
  replaceAll('bearer-token', /\b(bearer\s+)([A-Za-z0-9._~+/-]{16,}=*)/gi, (m) =>
    isHarmless(m[2]) || shannonEntropy(m[2]) < 3.5 ? null : `${m[1]}${MASK}`
  );
  replaceAll('curl-user-password', /(\bcurl\b[^\n]*?\s(?:-u|--user)[\s=]+["']?[^\s:"']+:)([^\s"']+)/g, (m) =>
    isHarmless(m[2]) ? null : `${m[1]}${MASK}`
  );

  const maskAssignment = (m: RegExpMatchArray) => (isHarmless(m[2]) ? null : `${m[1]}${MASK}${m[3] ?? ''}`);

  // name = "value", "name": "value", and the same inside an escaped JSON string
  replaceAll(
    'secret-assignment',
    new RegExp(`((?<![\\w.-])${SECRET_NAME}\\\\?["']?[ \\t]*(?::=|=>|[:=])[ \\t]*")((?:[^"\\\\\\n]|\\\\.)+)(")`, 'gi'),
    maskAssignment
  );
  replaceAll(
    'secret-assignment',
    new RegExp(`((?<![\\w.-])${SECRET_NAME}\\\\?["']?[ \\t]*(?::=|=>|[:=])[ \\t]*')((?:[^'\\\\\\n]|\\\\.)+)(')`, 'gi'),
    maskAssignment
  );
  replaceAll(
    'secret-assignment',
    new RegExp(`((?<![\\w.-])${SECRET_NAME}\\\\"[ \\t]*:[ \\t]*\\\\")((?:(?!\\\\")[^\\n])+)(\\\\")`, 'gi'),
    maskAssignment
  );
  // <password>value</password>
  replaceAll('secret-assignment', new RegExp(`(<(?:\\w+:)?${SECRET_NAME}>)([^<\\n]+)(</)`, 'gi'), maskAssignment);
  // NAME=value on a line of its own: the value runs to the end of the line
  replaceAll(
    'secret-assignment',
    new RegExp(`(^[ \\t]*(?:export[ \\t]+|set[ \\t]+)?${SECRET_NAME}=)([^\\s"'][^\\r\\n]*?)((?:[ \\t]+#[^\\r\\n]*)?[ \\t]*\\r?)$`, 'gim'),
    (m) => (/^(?:old)?pwd=$/i.test(m[1].trim()) || isCode(m[1], m[2]) ? null : maskAssignment(m))
  );
  // name: value (YAML) or name = value (INI) on a line of its own
  replaceAll(
    'secret-assignment',
    new RegExp(`(^[ \\t]*(?:-[ \\t]+)?${SECRET_NAME}[ \\t]*(?::|[ \\t]=)[ \\t]+)([^\\s"'{\\[|>&*!][^\\s]*)([^\\r\\n]*)$`, 'gim'),
    (m) => {
      const value = m[2].replace(/[;,]$/, '');
      if (isHarmless(value) || isCode(m[1], m[2])) return null;
      return `${m[1]}${MASK}${m[2].slice(value.length)}${m[3]}`;
    }
  );
  // name=value in the middle of a line, such as a query string or a log message
  replaceAll('secret-assignment', new RegExp(`((?<![\\w.-])(?:--)?${SECRET_NAME}=)(\\$\\{[^}\\n]*\\}|[^\\s"'\`&,;<>)}\\]]+)`, 'gi'), (m) =>
    /^(?:old)?pwd=$/i.test(m[1]) || isCode(m[1], m[2]) ? null : maskAssignment(m)
  );
  // --password value
  replaceAll('secret-assignment', new RegExp(`((?<!\\S)--${SECRET_NAME}[ \\t]+)([^\\s"'-][^\\s"']*)`, 'gi'), maskAssignment);

  if (entropy) {
    // Names that only contain a secret word, or "name: value" inside prose, need a random-looking value.
    replaceAll(
      'generic-high-entropy-secret',
      /((?<![\w-])[\w-]*(?:secret|token|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key)[\w-]{0,64}\\?["']?\s*[:=]\s*\\?["']?)([^\s"'`<>\\]{16,})/gi,
      (m) => (isHarmless(m[2]) || UUID_RE.test(m[2]) || isCode(m[1], m[2]) || shannonEntropy(m[2]) < 3.5 ? null : `${m[1]}${MASK}`)
    );
  }

  if (bareTokens) {
    replaceAll('high-entropy-token', /(?<![A-Za-z0-9_+/=-])[A-Za-z0-9_+/=-]{20,}(?![A-Za-z0-9_+/=-])/g, (m) => {
      const token = m[0];
      if (UUID_RE.test(token) || /^[a-f0-9]{32,}$/i.test(token) || /^sha\d+-/.test(token)) return null;
      if (token.includes('/') && !/[+=]/.test(token)) return null;
      return shannonEntropy(token) >= 4.2 ? MASK : null;
    });
  }

  text = text
    .replace(/\0pem(\d+)\0(\n*)/g, (_, n: string, newlines: string) => MASK + newlines.slice(Number(n)))
    .replaceAll(MASK, () => replacement)
    .replaceAll(OLD, () => replacement);
  findings.sort((a, b) => a.line - b.line);
  return { redactedText: text, findings };
}
