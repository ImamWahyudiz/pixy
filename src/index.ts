#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { Validator, type Schema } from '@cfworker/json-schema';
import { Command, CommanderError } from 'commander';
import { formatBanner, shouldShowBanner } from './core/banner.js';
import { ExitCode, PixyError } from './core/errors.js';
import { cleanPath, createToolContext, emitError, emitSuccess, isInteractiveTTY, isJsonMode, setStdioGuard } from './core/io.js';
import { createDefaultRegistry } from './core/registry.js';
import { ToolDefinition } from './core/types.js';

const registry = createDefaultRegistry();

async function executeTool(
  tool: ToolDefinition,
  rawArgs: Record<string, unknown>,
  globalOpts: { json?: boolean; verbose?: boolean; clobber?: boolean; autoInstall?: boolean }
): Promise<void> {
  const start = Date.now();
  const collectedWarnings: string[] = [];
  const ctx = createToolContext(registry, {
    json: globalOpts.json,
    verbose: globalOpts.verbose,
    noClobber: globalOpts.clobber === false,
    autoInstall: globalOpts.autoInstall,
    warnings: collectedWarnings,
  });

  try {
    if (ctx.json) setStdioGuard({ blockStdout: true });
    const cleanArgs = Object.fromEntries(Object.entries(rawArgs).filter(([, v]) => v !== undefined));
    const schemaCheck = new Validator(tool.inputSchema as Schema, '2020-12').validate(cleanArgs);
    if (!schemaCheck.valid) {
      const summary = schemaCheck.errors
        .slice(0, 3)
        .map((e) => `${e.instanceLocation}: ${e.error}`)
        .join('; ');
      throw new PixyError(`Invalid options for ${tool.id}: ${summary}`, {
        code: 'INVALID_OPTION',
        exitCode: ExitCode.INPUT_ERROR,
        hint: `Run "pixy describe ${tool.id} --json" to inspect parameter constraints.`,
      });
    }
    const handler = await tool.load();
    const result = await handler(rawArgs, ctx);
    emitSuccess(tool.id, result, {
      json: ctx.json,
      isTTY: ctx.isTTY,
      durationMs: Date.now() - start,
      collectedWarnings,
    });
    process.exit(ExitCode.OK);
  } catch (err) {
    const code = emitError(tool.id, err, {
      json: ctx.json,
      isTTY: ctx.isTTY,
      durationMs: Date.now() - start,
      collectedWarnings,
    });
    process.exit(code);
  } finally {
    setStdioGuard({ blockStdout: false });
  }
}

function registerToolCommand(parent: Command, tool: ToolDefinition, program: Command, jsonMode: boolean): void {
  const cmd = parent.command(tool.action).description(tool.summary).exitOverride();
  if (jsonMode) {
    cmd.configureOutput({ writeErr: () => {}, outputError: () => {} });
  }

  for (const arg of tool.args ?? []) {
    const suffix = arg.variadic ? '...' : '';
    const token = arg.required ? `<${arg.name}${suffix}>` : `[${arg.name}${suffix}]`;
    cmd.argument(token, arg.description);
  }

  for (const opt of tool.options ?? []) {
    if (opt.defaultValue !== undefined && opt.type !== 'boolean') {
      cmd.option(opt.flags, opt.description, String(opt.defaultValue));
    } else {
      cmd.option(opt.flags, opt.description);
    }
  }

  if (tool.examples.length > 0) {
    cmd.addHelpText('after', `\nExamples:\n${tool.examples.map((ex) => `  $ ${ex}`).join('\n')}\n`);
  }

  cmd.action(async (...actionArgs: unknown[]) => {
    // Commander passes positional args, then the Command's local options, then the Command instance
    const argDefs = tool.args ?? [];
    const parsedArgs: Record<string, unknown> = {};
    for (let i = 0; i < argDefs.length; i++) {
      if (actionArgs[i] !== undefined) {
        parsedArgs[argDefs[i].name] = actionArgs[i];
      }
    }
    const localOpts = (actionArgs[argDefs.length] ?? {}) as Record<string, unknown>;
    const globalOpts = program.opts();

    try {
      for (const opt of tool.options ?? []) {
        const noFlagMatch = opt.flags.match(/--no-([a-zA-Z0-9-]+)/);
        if (noFlagMatch) {
          const camelPos = noFlagMatch[1].replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
          if (localOpts[camelPos] === false) {
            parsedArgs[opt.key] = true;
            continue;
          }
        }
        const val = localOpts[opt.key];
        if (val !== undefined) {
          if (opt.type === 'number') {
            const rawStr = String(val).trim();
            const num = rawStr === '' ? NaN : Number(rawStr);
            if (!Number.isFinite(num)) {
              throw new PixyError(`Option "${opt.key}" must be a valid finite number (got "${String(val)}").`, {
                code: 'INVALID_OPTION',
                exitCode: ExitCode.INPUT_ERROR,
              });
            }
            parsedArgs[opt.key] = num;
          } else {
            if (opt.choices && opt.choices.length > 0 && !opt.choices.includes(String(val))) {
              throw new PixyError(
                `Invalid value "${String(val)}" for option "${opt.key}". Expected: ${opt.choices.join(', ')}`,
                {
                  code: 'INVALID_OPTION',
                  exitCode: ExitCode.INPUT_ERROR,
                }
              );
            }
            parsedArgs[opt.key] = val;
          }
        } else if (opt.defaultValue !== undefined) {
          parsedArgs[opt.key] = opt.defaultValue;
        }
      }
    } catch (err) {
      const code = emitError(tool.id, err, {
        json: isJsonMode(Boolean(globalOpts.json)),
        isTTY: isInteractiveTTY(),
        durationMs: 0,
      });
      process.exit(code);
    }

    await executeTool(tool, parsedArgs, globalOpts);
  });
}

async function main(): Promise<void> {
  const rawArgv = process.argv.slice(2);
  const jsonFlag = isJsonMode(rawArgv.includes('--json'));

  // 1. Zero-argument behavior: interactive wizard ONLY in TTY; fail fast in non-TTY
  if (rawArgv.length === 0) {
    if (isInteractiveTTY()) {
      const { runInteractiveWizard } = await import('./interactive/wizard.js');
      await runInteractiveWizard(registry);
      return;
    }

    const err = new PixyError('No command specified in non-interactive mode.', {
      code: 'NO_COMMAND',
      exitCode: ExitCode.INPUT_ERROR,
      hint: 'Run "pixy catalog --json" or "pixy --help" to see available commands.',
    });
    const exitCode = emitError('pixy', err, { json: jsonFlag, isTTY: false, durationMs: 0 });
    process.exit(exitCode);
  }

  // 2. Legacy shorthand detection: `pixy <path> [options]` or `webpc <path> [options]`
  const invokedBin = path.basename(process.argv[1] ?? 'pixy').toLowerCase();
  const isWebpcAlias = invokedBin.startsWith('webpc');
  const LEGACY_VALUE_FLAGS = new Set(['-q', '--quality', '-c', '--colors', '-f', '--format', '-o', '--output']);
  const GLOBAL_BOOL_FLAGS = new Set(['--json', '--verbose', '--no-clobber', '--auto-install']);
  let firstPositionalIdx = -1;
  for (let i = 0; i < rawArgv.length; i++) {
    const token = rawArgv[i];
    if (token.startsWith('-')) {
      if (LEGACY_VALUE_FLAGS.has(token) && !token.includes('=')) {
        i++; // skip flag's value argument
      }
      continue;
    }
    firstPositionalIdx = i;
    break;
  }
  const firstPositional = firstPositionalIdx !== -1 ? rawArgv[firstPositionalIdx] : undefined;
  const knownTopLevel = new Set([
    ...registry.domains().filter((d) => d !== 'meta'),
    'catalog',
    'describe',
    'agent-docs',
    'mcp',
    'help',
  ]);

  let normalizedArgv = process.argv;
  if (
    firstPositional &&
    !knownTopLevel.has(firstPositional) &&
    (isWebpcAlias || fs.existsSync(cleanPath(firstPositional)))
  ) {
    const globalFlags = rawArgv.filter((t) => GLOBAL_BOOL_FLAGS.has(t));
    const cmdArgs = rawArgv.filter((t) => !GLOBAL_BOOL_FLAGS.has(t));
    normalizedArgv = [process.argv[0], process.argv[1], ...globalFlags, 'img', 'compress', ...cmdArgs];
  }

  const program = new Command();
  program
    .name('pixy')
    .version('2.0.0')
    .description('Pixy - Agent-native local developer, image, SVG, and utility CLI toolkit')
    .exitOverride()
    .option('--json', 'Emit strict JSON envelope on stdout (logs on stderr)')
    .option('--verbose', 'Enable verbose diagnostic logging on stderr')
    .option('--no-clobber', 'Fail with exit code 1 instead of overwriting explicit -o targets')
    .option('--auto-install', 'Automatically install missing on-demand packs');

  if (jsonFlag) {
    program.configureOutput({ writeErr: () => {}, outputError: () => {} });
  } else {
    program.showHelpAfterError('(Run "pixy catalog" or "pixy --help" for usage)');
  }

  if (shouldShowBanner()) {
    program.addHelpText(
      'before',
      `\n${formatBanner({ color: true, version: '2.0.0', subtitle: 'Agent-native local developer & visual CLI toolkit' })}\n`
    );
  }

  // Register top-level meta commands
  for (const tool of registry.list({ domain: 'meta' })) {
    registerToolCommand(program, tool, program, jsonFlag);
  }

  // Register top-level MCP server command
  const mcpCmd = program
    .command('mcp')
    .description('Start progressive MCP stdio JSON-RPC 2.0 server (default: 3 low-context meta-tools)')
    .exitOverride()
    .option('--expose <domains>', 'Comma-separated domains to expose directly (or "all")')
    .option('--cwd <dir>', 'Folder that relative paths in tool arguments start from')
    .option('--max-output <chars>', 'Longest tool result to return in full; larger ones are previewed and saved to a file', '40000')
    .action(async (opts: { expose?: string; cwd?: string; maxOutput: string }) => {
      const maxOutput = Number(opts.maxOutput);
      if (!Number.isInteger(maxOutput) || maxOutput < 1000) {
        throw new PixyError(`--max-output must be a whole number of at least 1000 (got "${opts.maxOutput}").`, {
          code: 'INVALID_OPTION',
        });
      }
      if (opts.cwd) process.chdir(cleanPath(opts.cwd));
      const { startMcpServer } = await import('./mcp/server.js');
      await startMcpServer(registry, { expose: opts.expose, maxOutput, noClobber: program.opts().clobber === false });
    });
  if (jsonFlag) {
    mcpCmd.configureOutput({ writeErr: () => {}, outputError: () => {} });
  }

  // Register domain subcommands
  for (const domain of registry.domains()) {
    if (domain === 'meta') continue;
    const domainCmd = program.command(domain).description(`${domain} tools`).exitOverride();
    if (jsonFlag) {
      domainCmd.configureOutput({ writeErr: () => {}, outputError: () => {} });
    }
    for (const tool of registry.list({ domain })) {
      registerToolCommand(domainCmd, tool, program, jsonFlag);
    }
  }

  try {
    await program.parseAsync(normalizedArgv);
  } catch (err) {
    if (err instanceof CommanderError) {
      if (err.code === 'commander.helpDisplayed' || err.code === 'commander.version') {
        process.exit(ExitCode.OK);
      }
      if (jsonFlag) {
        const rawMsg = err.message.replace(/^error:\s*/i, '').trim();
        const cleanMsg = rawMsg === '(outputHelp)' ? 'No subcommand specified.' : rawMsg;
        const exitCode = emitError(
          'pixy',
          new PixyError(cleanMsg || 'Invalid CLI arguments.', {
            code: 'CLI_PARSE_ERROR',
            exitCode: ExitCode.INPUT_ERROR,
            hint: 'Run "pixy catalog --json" or "pixy describe <toolId> --json" for usage.',
          }),
          { json: true, isTTY: false, durationMs: 0 }
        );
        process.exit(exitCode);
      }
      process.exit(err.exitCode || ExitCode.INPUT_ERROR);
    }
    throw err;
  }
}

main().catch((err) => {
  const jsonFlag = isJsonMode(process.argv.includes('--json'));
  const exitCode = emitError('pixy', err, {
    json: jsonFlag,
    isTTY: isInteractiveTTY(),
    durationMs: 0,
  });
  process.exit(exitCode);
});
