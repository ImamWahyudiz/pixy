import { explainCron } from '@pixy-lib/cron-explain';
import { Cron } from 'croner';
import { useEffect, useMemo, useState } from 'react';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

const PRESETS = [
  { label: 'Every 5 min', expr: '*/5 * * * *' },
  { label: 'Weekdays 09:00', expr: '0 9 * * 1-5' },
  { label: 'Daily midnight', expr: '0 0 * * *' },
  { label: '1st of month', expr: '0 0 1 * *' },
];

export default function CronExplainerTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [expr, setExpr] = useState('0 9 * * 1-5');
  const [tz, setTz] = useState('Asia/Jakarta');

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.text) setExpr(h.text);
  }, [consumeHandoff]);

  const result = useMemo(() => {
    try {
      const explanation = explainCron(expr);
      const job = new Cron(expr, { timezone: tz });
      const runs: string[] = [];
      let cur = new Date();
      for (let i = 0; i < 8; i++) {
        const next = job.nextRun(cur);
        if (!next) break;
        runs.push(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: tz,
            dateStyle: 'medium',
            timeStyle: 'medium',
          }).format(next)
        );
        cur = new Date(next.getTime() + 1000);
      }
      return { explanation, runs, error: '' };
    } catch (e) {
      return { explanation: '', runs: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [expr, tz]);

  return (
    <SplitPane
      left={
        <>
          <div>
            <label htmlFor="cron-explainer-field-1" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
              {lang === 'id' ? 'Ekspresi Cron (5 kolom)' : 'Cron Expression (5 fields)'}
            </label>
            <input id="cron-explainer-field-1"
              value={expr}
              onChange={(e) => setExpr(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-base font-mono outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label htmlFor="cron-explainer-field-2" className="text-xs font-medium text-[var(--text-muted)] block mb-1">Timezone</label>
            <select id="cron-explainer-field-2"
              value={tz}
              onChange={(e) => setTz(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none"
            >
              <option value="Asia/Jakarta">Asia/Jakarta (WIB)</option>
              <option value="UTC">UTC</option>
              <option value="Asia/Singapore">Asia/Singapore</option>
              <option value="Asia/Tokyo">Asia/Tokyo</option>
              <option value="America/New_York">America/New_York</option>
              <option value="Europe/London">Europe/London</option>
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[var(--border)]">
            {PRESETS.map((p) => (
              <button
                key={p.expr}
                type="button"
                onClick={() => setExpr(p.expr)}
                className="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-xs hover:border-[var(--accent)] cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </>
      }
      right={
        result.error ? (
          <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono">{result.error}</div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="p-3 rounded-lg border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-sm font-medium text-[var(--accent-text)]">
              {result.explanation}
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                {lang === 'id' ? 'Jadwal Jalan Berikutnya' : 'Next Scheduled Runs'} ({tz})
              </div>
              <div className="flex flex-col gap-1 font-mono text-xs">
                {result.runs.map((r, i) => (
                  <div key={i} className="px-3 py-1.5 rounded border border-[var(--border)] bg-[var(--surface-subtle)]/50">
                    {r}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )
      }
    />
  );
}
