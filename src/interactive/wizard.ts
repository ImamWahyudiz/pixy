import fs from 'node:fs';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { formatBanner, shouldShowBanner } from '../core/banner.js';
import { cleanPath, createToolContext, emitError } from '../core/io.js';
import { ToolDefinition, ToolRegistryLike } from '../core/types.js';

export async function settleTerminalBetweenPrompts(
  input: {
    isTTY?: boolean;
    setRawMode?: (mode: boolean) => unknown;
    isPaused?: () => boolean;
    resume?: () => unknown;
  } = process.stdin
): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  if (input.isTTY) {
    if (typeof input.setRawMode === 'function') {
      input.setRawMode(false);
    }
    if (input.isPaused?.()) {
      input.resume?.();
    }
  }
}

async function promptToolArgs(tool: ToolDefinition): Promise<Record<string, unknown> | null> {
  const args: Record<string, unknown> = {};
  let prompted = false;

  for (const arg of tool.args ?? []) {
    if (prompted) await settleTerminalBetweenPrompts();
    prompted = true;
    const val = await p.text({
      message: `${arg.name} (${arg.description}):`,
      placeholder: arg.variadic
        ? 'Comma-separated values or paths'
        : arg.type === 'path'
          ? 'Drag & drop or type path'
          : undefined,
      validate: (v) => {
        if (arg.required && (!v || !v.trim())) {
          return `${arg.name} is required.`;
        }
        if (arg.variadic && v && v.trim()) {
          const items = String(v)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (arg.required && items.length === 0) {
            return `${arg.name} is required.`;
          }
          if (!arg.allowNew && arg.type === 'path') {
            for (const item of items) {
              if (item === '-') continue;
              const cleaned = cleanPath(item);
              if (!fs.existsSync(cleaned)) {
                return `Path not found: ${cleaned}`;
              }
            }
          }
          return undefined;
        }
        if (!arg.allowNew && arg.type === 'path' && v && v.trim() && v.trim() !== '-') {
          const cleaned = cleanPath(v);
          if (!fs.existsSync(cleaned)) {
            return `Path not found: ${cleaned}`;
          }
        }
        return undefined;
      },
    });
    if (p.isCancel(val)) return null;
    if (arg.variadic) {
      args[arg.name] = String(val)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (arg.type === 'path' ? cleanPath(s) : s));
    } else {
      args[arg.name] = arg.type === 'path' ? cleanPath(String(val)) : String(val).trim();
    }
  }

  const options = tool.options ?? [];
  const promptSingleOption = async (opt: NonNullable<ToolDefinition['options']>[number]): Promise<boolean> => {
    if (prompted) await settleTerminalBetweenPrompts();
    prompted = true;
    if (opt.choices && opt.choices.length > 0) {
      const choice = await p.select({
        message: `${opt.key} (${opt.description}):`,
        options: opt.choices.map((c) => ({
          value: c,
          label: c === opt.defaultValue ? `${c} (default)` : c,
        })),
        initialValue: typeof opt.defaultValue === 'string' ? opt.defaultValue : opt.choices[0],
      });
      if (p.isCancel(choice)) return false;
      args[opt.key] = choice;
    } else if (opt.type === 'boolean') {
      const boolVal = await p.confirm({
        message: `${opt.key} (${opt.description})?`,
        initialValue: Boolean(opt.defaultValue),
      });
      if (p.isCancel(boolVal)) return false;
      args[opt.key] = boolVal;
    } else {
      const strVal = await p.text({
        message: `${opt.key} (${opt.description})${opt.defaultValue !== undefined ? ` [default: ${opt.defaultValue}]` : ''}:`,
        defaultValue: opt.defaultValue !== undefined ? String(opt.defaultValue) : '',
        validate: (v) => {
          const t = String(v ?? '').trim();
          if (opt.required && t.length === 0) return `${opt.key} is required.`;
          if (opt.type === 'number' && t.length > 0 && !Number.isFinite(Number(t))) {
            return `${opt.key} must be a valid number.`;
          }
          return undefined;
        },
      });
      if (p.isCancel(strVal)) return false;
      const trimmed = String(strVal).trim();
      if (trimmed.length > 0) {
        args[opt.key] = opt.type === 'number' ? Number(trimmed) : trimmed;
      }
    }
    return true;
  };

  const requiredOptions = options.filter((o) => o.required);
  for (const opt of requiredOptions) {
    if (!(await promptSingleOption(opt))) return null;
  }

  const optionalOptions = options.filter((o) => !o.required);
  if (optionalOptions.length > 0) {
    if (prompted) await settleTerminalBetweenPrompts();
    prompted = true;
    const configureMore = await p.confirm({
      message: 'Customize optional flags (or use defaults)?',
      initialValue: false,
    });
    if (p.isCancel(configureMore)) return null;

    if (configureMore) {
      for (const opt of optionalOptions) {
        if (!(await promptSingleOption(opt))) return null;
      }
    }
  }

  return args;
}

export async function runInteractiveWizard(registry: ToolRegistryLike): Promise<void> {
  console.clear();
  if (shouldShowBanner()) {
    process.stdout.write(`\n${formatBanner({ color: true, version: '2.0.0' })}\n\n`);
  }
  p.intro(`${pc.bgCyan(pc.black(' PIXY '))} ${pc.bold('Agent-Native Developer & Visual Toolkit')}`);

  const domains = registry.domains().filter((d) => d !== 'meta');

  while (true) {
    const domainChoice = await p.select({
      message: 'Select a tool domain:',
      options: [
        ...domains.map((d) => ({
          value: d,
          label: d,
          hint: `${registry.list({ domain: d }).length} tools`,
        })),
        { value: 'exit', label: 'Exit' },
      ],
    });

    if (p.isCancel(domainChoice) || domainChoice === 'exit') {
      p.outro(pc.yellow('Goodbye!'));
      process.exit(0);
    }

    const domainTools = registry.list({ domain: String(domainChoice) });
    await settleTerminalBetweenPrompts();
    const toolChoice = await p.select({
      message: `Select ${String(domainChoice)} action:`,
      options: [
        ...domainTools.map((t) => ({
          value: t.id,
          label: t.action,
          hint: t.summary,
        })),
        { value: 'back', label: 'Back' },
      ],
    });

    if (p.isCancel(toolChoice) || toolChoice === 'back') {
      await settleTerminalBetweenPrompts();
      continue;
    }

    const tool = registry.get(String(toolChoice));
    if (!tool) {
      await settleTerminalBetweenPrompts();
      continue;
    }

    await settleTerminalBetweenPrompts();
    const collectedArgs = await promptToolArgs(tool);
    if (!collectedArgs) {
      await settleTerminalBetweenPrompts();
      continue;
    }

    const spinner = p.spinner();
    spinner.start(`Running ${tool.id}...`);

    const start = Date.now();
    const collectedWarnings: string[] = [];
    const ctx = createToolContext(registry, {
      json: false,
      verbose: false,
      warnings: collectedWarnings,
    });

    try {
      const handler = await tool.load();
      const result = await handler(collectedArgs, ctx);
      spinner.stop(`Completed ${tool.id} in ${Date.now() - start}ms`);
      if (result.text) {
        p.note(result.text, 'Result');
      }
    } catch (err) {
      spinner.stop(pc.red(`Failed ${tool.id}`));
      emitError(tool.id, err, {
        json: false,
        isTTY: true,
        durationMs: Date.now() - start,
        collectedWarnings,
      });
    }
  }
}
