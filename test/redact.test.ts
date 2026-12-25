import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets } from '../src/lib/redact.js';

const R = '[REDACTED]';

// Built at run time so that secret scanners do not flag this file.
const chars = (n: number) => 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'.repeat(3).slice(0, n);
const b64 = (s: string) => Buffer.from(s).toString('base64');

describe('redactSecrets', () => {
  const masked: [string, string][] = [
    ['PASSWORD=hunter2', `PASSWORD=${R}`],
    ['export DB_PASSWORD="two words" # note', `export DB_PASSWORD="${R}" # note`],
    ['DB_PASS=pa ss&word # note', `DB_PASS=${R} # note`],
    ['API_KEY_2=abc\r', `API_KEY_2=${R}\r`],
    ['SECRET=ab$cd', `SECRET=${R}`],
    ['  password: hunter2', `  password: ${R}`],
    ['aws_secret_access_key = wJalrXUtnFEMI/K7MDENG', `aws_secret_access_key = ${R}`],
    ['{"user":"a","password":"hun\\"ter2","id":1}', `{"user":"a","password":"${R}","id":1}`],
    ['msg="{\\"password\\":\\"hunter2\\"}"', `msg="{\\"password\\":\\"${R}\\"}"`],
    ["clientSecret: 'abc123',", `clientSecret: '${R}',`],
    ['GET /cb?access_token=abc123&state=1', `GET /cb?access_token=${R}&state=1`],
    ['login failed password=hunter2 user=bob', `login failed password=${R} user=bob`],
    ['mysqldump --password hunter2 db', `mysqldump --password ${R} db`],
    ['<password>hunter2</password>', `<password>${R}</password>`],
    [`Authorization: Basic ${b64('user:pw')}`, `Authorization: Basic ${R}`],
    [`{"Authorization": "Basic ${b64('user:pw')}"}`, `{"Authorization": "Basic ${R}"}`],
    ['curl -s -u admin:hunter2 https://h', `curl -s -u admin:${R} https://h`],
    ['git clone https://bob:pw@github.com/a/b', `git clone https://bob:${R}@github.com/a/b`],
    ['redis://:p%40ss@cache:6379/0', `redis://:${R}@cache:6379/0`],
    ['postgres://u:p@ss/w@db:5432/app', `postgres://u:${R}@db:5432/app`],
    [`see glpat-${chars(20)} ok`, `see ${R} ok`],
    [`see npm_${chars(36)} ok`, `see ${R} ok`],
    [`see hf_${chars(34)} ok`, `see ${R} ok`],
    [`see sk-ant-api03-${chars(90)} ok`, `see ${R} ok`],
    ['-----BEGIN PGP PRIVATE KEY BLOCK-----\nabc\n-----END PGP PRIVATE KEY BLOCK-----', R],
    [`-----BEGIN PRIVATE KEY-----\n${chars(64)}\n${chars(64)}\nnext line`, `${R}\nnext line`],
  ];
  for (const [input, expected] of masked) {
    it(`masks ${JSON.stringify(input.slice(0, 48))}`, () => {
      const once = redactSecrets(input);
      assert.equal(once.redactedText, expected);
      assert.equal(once.findings.length, 1);
      const twice = redactSecrets(once.redactedText);
      assert.equal(twice.redactedText, expected);
      assert.equal(twice.findings.length, 0);
    });
  }

  it('leaves text that holds no secret unchanged', () => {
    const clean = [
      'request_id=550e8400-e29b-41d4-a716-446655440000',
      'max_tokens: 4096',
      'PASSWORD_MIN_LENGTH=8',
      'PASSWORD=${DB_PASSWORD}',
      'password: string;',
      'const token = getToken(req);',
      'token = req.headers.auth',
      'API_KEY=your-api-key',
      'SECRET_KEY=/run/secrets/key',
      'PWD=/home/me/work',
      'token_type: bearer',
      'https://example.com:8080/path?mail=a@b.com',
      'Bearer authentication is required',
      'secrets:',
      '  - name: db',
    ].join('\n');
    const res = redactSecrets(clean);
    assert.equal(res.redactedText, clean);
    assert.deepEqual(res.findings, []);
  });

  it('masks tokens and passwords that look like code', () => {
    const dotted = 'aB3xYz9QwErTyUi.k7LmN0p.QrStUv4wXyZ1';
    for (const text of [
      `BOT_TOKEN=${dotted}`,
      `token: ${dotted}`,
      `token = ${dotted}`,
      `run?token=${dotted}`,
      'API_KEY=aB3xYz9QwErTy.kLmN0pQrStUv',
      'PASSWORD=Xk9(fT7qLmZ2pW8vRb4)',
      'PASSWORD=correct.horse',
      'password: correct.horse',
    ]) {
      const { redactedText } = redactSecrets(text);
      assert.ok(redactedText.endsWith(R) && !/horse|QrSt|kLmN|fT7q/.test(redactedText), redactedText);
    }
    const code = 'token = getToken(req)\n  password=config.password,\n  token: req.headers.auth,\n  apiKey: loadKey(),';
    assert.equal(redactSecrets(code).redactedText, code);
  });

  it('handles one long line quickly', () => {
    const parts = ['aZ3-x_', 'a-', 'token-', 'a.', 'password', 'token=', 'eyJ-', 'https://a:'];
    for (const part of parts) {
      const start = Date.now();
      redactSecrets(`{"payload":"${part.repeat(200_000 / part.length)}"}`, { bareTokens: true });
      assert.ok(Date.now() - start < 3000, `${part}: ${Date.now() - start} ms`);
    }
  });

  it('keeps line numbers, a "$" in the mask, and an empty mask exact', () => {
    const text = 'a\n-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\nPASSWORD=one\nb\nTOKEN=two';
    const res = redactSecrets(text, { replacement: '$&' });
    assert.equal(res.redactedText, 'a\n$&\nPASSWORD=$&\nb\nTOKEN=$&');
    assert.deepEqual(res.findings.map((f) => f.line), [2, 5, 7]);
    assert.equal(redactSecrets(text, { replacement: '' }).redactedText, 'a\n\nPASSWORD=\nb\nTOKEN=');
  });

  it('masks tokens without a name only when asked', () => {
    const token = 'zX9kQ2mL7vR4wN8bT3cY6dF1gH5jP0sA';
    assert.equal(redactSecrets(`id ${token}`).redactedText, `id ${token}`);
    assert.equal(redactSecrets(`id ${token}`, { bareTokens: true }).redactedText, `id ${R}`);
  });

  it('handles a large log quickly', () => {
    const start = Date.now();
    const res = redactSecrets('2026-01-01 INFO user logged in password=hunter2 from 10.0.0.1\n'.repeat(50_000));
    assert.equal(res.findings.length, 50_000);
    assert.equal(res.findings[49_999].line, 50_000);
    assert.ok(Date.now() - start < 10_000);
  });
});

describe('redact with a custom replacement', () => {
  it('does not mistake a character of the key for text that is already redacted', () => {
    const token = 'ghp_1234567890abXdef1234567890abcdef1234';
    for (const replacement of ['X', '-', '*', '***', 'a', '=', ' ', '[X]', '$&']) {
      const input = `API_KEY=9fXk2-LmQ8sVt4Rz\n{"password": "aa X -bb"}\ntoken ${token}\n`;
      const { redactedText } = redactSecrets(input, { replacement });
      for (const secret of ['LmQ8sVt4Rz', '-bb', 'def1234567890']) {
        assert.ok(!redactedText.includes(secret), `${replacement}: ${redactedText}`);
      }
    }
  });

  it('leaves text that is already redacted alone', () => {
    for (const replacement of ['X', '[REDACTED]', '***']) {
      const input = `API_KEY=9fXk2LmQ8sVt4Rz\nAuthorization: Bearer abcDEF123456ghiJKL789\n"password": "hunter22"\n`;
      const once = redactSecrets(input, { replacement }).redactedText;
      const twice = redactSecrets(once, { replacement });
      assert.equal(twice.redactedText, once);
      assert.equal(twice.findings.length, 0);
    }
  });
});
