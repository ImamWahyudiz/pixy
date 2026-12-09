import { ExitCode, PixyError } from '../core/errors.js';
import { installPack, listPacks, removePack, verifyPack } from '../core/packs.js';
import { ToolHandler } from '../core/types.js';

export const listHandler: ToolHandler = async () => {
  const packs = await listPacks();
  const lines = [
    'Optional Pixy Packs:',
    ...packs.map((p) => {
      const status = p.installed ? `installed (${(p.sizeBytes / (1024 * 1024)).toFixed(1)} MB)` : 'not installed';
      return `  ${p.name.padEnd(14)} v${p.version.padEnd(8)} [${status}]  ${p.description}`;
    }),
  ];
  return { data: { packs }, text: lines.join('\n') };
};

export const installHandler: ToolHandler = async (args, ctx) => {
  const name = String(args.name ?? '').trim();
  if (!name) {
    throw new PixyError('Missing required argument: name', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const lang = typeof args.lang === 'string' ? args.lang : undefined;
  const res = await installPack(name, { lang }, (msg) => ctx.log(msg));
  return {
    data: res,
    text: `Installed pack '${res.name}' v${res.version} at ${res.path} (${res.filesCount} tracked file(s))`,
  };
};

export const removeHandler: ToolHandler = async (args) => {
  const name = String(args.name ?? '').trim();
  if (!name) {
    throw new PixyError('Missing required argument: name', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const res = await removePack(name);
  return {
    data: res,
    text: res.removed ? `Removed pack '${name}' from ${res.path}` : `Pack '${name}' was not installed.`,
  };
};

export const verifyHandler: ToolHandler = async (args) => {
  const name = String(args.name ?? '').trim();
  if (!name) {
    throw new PixyError('Missing required argument: name', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }
  const res = await verifyPack(name);
  if (!res.ok) {
    throw new PixyError(
      `Pack '${name}' checksum verification failed for: ${res.mismatched.join(', ')}`,
      {
        code: 'PACK_CHECKSUM_MISMATCH',
        exitCode: ExitCode.INPUT_ERROR,
        hint: `Reinstall with: pixy pack install ${name}`,
      }
    );
  }
  return {
    data: res,
    text: `Verified pack '${res.name}' v${res.version} (${res.checkedFiles} file(s) OK)`,
  };
};
