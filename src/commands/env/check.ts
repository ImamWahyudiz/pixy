import fs from 'node:fs/promises';
import path from 'node:path';
import { ExitCode, PixyError } from '../../core/errors.js';
import { cleanPath } from '../../core/io.js';
import { ToolHandler } from '../../core/types.js';

// Returns key -> hasNonEmptyValue. Values are never stored or returned.
function parseEnvKeys(text: string): Map<string, boolean> {
  const keys = new Map<string, boolean>();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const line = trimmed.startsWith('export ') ? trimmed.slice(7).trimStart() : trimmed;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(key)) continue;

    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1).trim();
    } else {
      const commentIdx = val.indexOf(' #');
      if (commentIdx >= 0) val = val.slice(0, commentIdx).trim();
    }
    keys.set(key, val.length > 0);
  }
  return keys;
}

export const handler: ToolHandler = async (args) => {
  const rawEnv = String(args.envPath ?? '').trim();
  if (!rawEnv) {
    throw new PixyError('Missing required argument: envPath', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const envPath = path.resolve(cleanPath(rawEnv));
  const rawExample = typeof args.examplePath === 'string' ? args.examplePath.trim() : '';
  const examplePath = rawExample
    ? path.resolve(cleanPath(rawExample))
    : path.join(path.dirname(envPath), '.env.example');

  const [envText, exampleText] = await Promise.all([
    fs.readFile(envPath, 'utf8'),
    fs.readFile(examplePath, 'utf8'),
  ]);

  const envKeys = parseEnvKeys(envText);
  const exampleKeys = parseEnvKeys(exampleText);

  const missing: string[] = [];
  const empty: string[] = [];
  const extra: string[] = [];

  for (const key of exampleKeys.keys()) {
    if (!envKeys.has(key)) {
      missing.push(key);
    } else if (!envKeys.get(key)) {
      empty.push(key);
    }
  }

  for (const key of envKeys.keys()) {
    if (!exampleKeys.has(key)) {
      extra.push(key);
    }
  }

  missing.sort();
  empty.sort();
  extra.sort();

  const strict = Boolean(args.strict);
  const failed = missing.length > 0 || (strict && (empty.length > 0 || extra.length > 0));

  if (failed) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing (${missing.length}): ${missing.join(', ')}`);
    if (empty.length > 0) parts.push(`empty (${empty.length}): ${empty.join(', ')}`);
    if (strict && extra.length > 0) parts.push(`extra (${extra.length}): ${extra.join(', ')}`);

    throw new PixyError(`Environment check failed: ${parts.join('; ')}`, {
      code: 'ENV_CHECK_FAILED',
      exitCode: ExitCode.INPUT_ERROR,
      hint: `Compared ${envPath} against ${examplePath} (secret values are never printed).`,
    });
  }

  return {
    data: {
      valid: true,
      envPath,
      examplePath,
      requiredCount: exampleKeys.size,
      presentCount: envKeys.size,
      missing,
      empty,
      extra,
    },
    text: `Environment OK: ${exampleKeys.size} required key(s) present (${empty.length} empty, ${extra.length} extra)`,
  };
};
