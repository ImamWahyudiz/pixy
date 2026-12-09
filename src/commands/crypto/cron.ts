import { Cron } from 'croner';
import { ExitCode, PixyError } from '../../core/errors.js';
import { ToolHandler } from '../../core/types.js';
import { explainCron } from '../../lib/cron-explain.js';

export const handler: ToolHandler = async (args) => {
  const expr = String(args.expression ?? '').trim();
  if (!expr) {
    throw new PixyError('Missing required argument: expression', {
      code: 'MISSING_ARGUMENT',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const count = args.next !== undefined ? Number(args.next) : 5;
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    throw new PixyError('--next must be an integer between 1 and 50.', {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  const timezone = typeof args.tz === 'string' ? args.tz : undefined;
  const fromDate = typeof args.from === 'string' ? new Date(args.from) : new Date();
  if (Number.isNaN(fromDate.getTime())) {
    throw new PixyError(`Invalid --from date: "${String(args.from)}"`, {
      code: 'INVALID_OPTION',
      exitCode: ExitCode.INPUT_ERROR,
    });
  }

  let job: Cron;
  try {
    job = new Cron(expr, { timezone, paused: true });
  } catch (err) {
    throw new PixyError(
      `Invalid cron expression "${expr}": ${err instanceof Error ? err.message : String(err)}`,
      { code: 'INVALID_CRON', exitCode: ExitCode.INPUT_ERROR, cause: err }
    );
  }

  const dates = job.nextRuns(count, fromDate);
  const runs = dates.map((d) => ({
    iso: d.toISOString(),
    local: timezone
      ? new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
          timeZoneName: 'shortOffset',
        }).format(d)
      : d.toLocaleString('en-CA', { hour12: false }),
  }));

  const explanation = explainCron(expr);

  return {
    data: {
      expression: expr,
      explanation,
      timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      nextRuns: runs,
    },
    text: [
      `Cron: ${expr}`,
      `Meaning: ${explanation}`,
      `Timezone: ${timezone ?? 'local'}`,
      `Next ${runs.length} run(s):`,
      ...runs.map((r, i) => `  ${i + 1}. ${r.iso} (${r.local})`),
    ].join('\n'),
  };
};
