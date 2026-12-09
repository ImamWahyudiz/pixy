/**
 * Lightweight English cron expression explainer for 5-field and 6-field (seconds) crons.
 */

const ALIASES: Record<string, string> = {
  '@yearly': 'Once a year at midnight on January 1',
  '@annually': 'Once a year at midnight on January 1',
  '@monthly': 'Once a month at midnight on the 1st',
  '@weekly': 'Once a week at midnight on Sunday',
  '@daily': 'Once a day at midnight (00:00)',
  '@midnight': 'Once a day at midnight (00:00)',
  '@hourly': 'Once an hour at minute 0',
};

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function describeField(field: string, unit: string, names?: string[]): string {
  if (field === '*') return `every ${unit}`;
  if (field.startsWith('*/')) {
    return `every ${field.slice(2)} ${unit}(s)`;
  }
  const mapVal = (v: string) => {
    const n = Number(v);
    if (names && Number.isInteger(n)) {
      if (unit === 'month' && n >= 1 && n <= 12) return names[n - 1];
      if (unit === 'day of week' && n >= 0 && n <= 7) return names[n % 7];
    }
    return v;
  };
  if (field.includes('-') && !field.includes(',')) {
    const [a, b] = field.split('-');
    return `${unit === 'day of week' ? 'days of week' : `${unit}s`} ${mapVal(a)} through ${mapVal(b)}`;
  }
  if (field.includes(',')) {
    return `${unit === 'day of week' ? 'days of week' : `${unit}s`} ${field.split(',').map(mapVal).join(', ')}`;
  }
  return `${unit} ${mapVal(field)}`;
}

export function explainCron(expression: string): string {
  const trimmed = expression.trim();
  const alias = ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;

  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5 && parts.length !== 6) {
    return `Cron expression (${trimmed})`;
  }

  const hasSec = parts.length === 6;
  const sec = hasSec ? parts[0] : null;
  const min = parts[hasSec ? 1 : 0];
  const hour = parts[hasSec ? 2 : 1];
  const dom = parts[hasSec ? 3 : 2];
  const mon = parts[hasSec ? 4 : 3];
  const dow = parts[hasSec ? 5 : 4];

  const clauses: string[] = [];

  if (min !== '*' && hour !== '*' && !min.includes('/') && !hour.includes('/') && !min.includes(',') && !hour.includes(',') && !hour.includes('-')) {
    const hh = hour.padStart(2, '0');
    const mm = min.padStart(2, '0');
    clauses.push(sec && sec !== '0' ? `At ${hh}:${mm}:${sec.padStart(2, '0')}` : `At ${hh}:${mm}`);
  } else {
    if (sec && sec !== '0' && sec !== '*') clauses.push(`At ${describeField(sec, 'second')}`);
    clauses.push(`At ${describeField(min, 'minute')}`);
    if (hour !== '*') clauses.push(`during ${describeField(hour, 'hour')}`);
  }

  if (dom !== '*') clauses.push(`on ${describeField(dom, 'day of month')}`);
  if (mon !== '*') clauses.push(`in ${describeField(mon, 'month', MONTHS)}`);
  if (dow !== '*') clauses.push(`on ${describeField(dow, 'day of week', DAYS)}`);

  return clauses.join(', ');
}
