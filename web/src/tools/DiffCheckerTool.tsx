import { structuralDiff } from '@pixy-lib/json-diff';
import { useMemo, useState } from 'react';
import { useI18n } from '../i18n/context';

function computeLineDiff(a: string, b: string): { type: 'same' | 'add' | 'del'; line: string }[] {
  const la = a.split('\n');
  const lb = b.split('\n');
  const out: { type: 'same' | 'add' | 'del'; line: string }[] = [];
  const max = Math.max(la.length, lb.length);
  for (let i = 0; i < max; i++) {
    if (la[i] === lb[i]) {
      if (la[i] !== undefined) out.push({ type: 'same', line: la[i] });
    } else {
      if (la[i] !== undefined) out.push({ type: 'del', line: la[i] });
      if (lb[i] !== undefined) out.push({ type: 'add', line: lb[i] });
    }
  }
  return out;
}

export default function DiffCheckerTool() {
  const { lang } = useI18n();
  const [mode, setMode] = useState<'text' | 'json'>('json');
  const [left, setLeft] = useState('{\n  "port": 3000,\n  "env": "dev",\n  "debug": true\n}');
  const [right, setRight] = useState('{\n  "port": 8080,\n  "env": "prod",\n  "cache": true\n}');

  const jsonResult = useMemo(() => {
    if (mode !== 'json') return null;
    try {
      const a = JSON.parse(left);
      const b = JSON.parse(right);
      return { ops: structuralDiff(a, b), error: '' };
    } catch (e) {
      return { ops: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [mode, left, right]);

  const textDiff = useMemo(() => (mode === 'text' ? computeLineDiff(left, right) : []), [mode, left, right]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)] self-start">
        <button
          type="button"
          onClick={() => setMode('json')}
          className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
            mode === 'json' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
          }`}
        >
          JSON Structural Diff
        </button>
        <button
          type="button"
          onClick={() => setMode('text')}
          className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
            mode === 'text' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
          }`}
        >
          {lang === 'id' ? 'Teks per Baris' : 'Text Line Diff'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <textarea
          rows={9}
          value={left}
          onChange={(e) => setLeft(e.target.value)}
          spellCheck={false}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
        />
        <textarea
          rows={9}
          value={right}
          onChange={(e) => setRight(e.target.value)}
          spellCheck={false}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        {mode === 'json' && jsonResult && (
          jsonResult.error ? (
            <div className="text-xs text-[var(--danger)] font-mono">{jsonResult.error}</div>
          ) : jsonResult.ops.length === 0 ? (
            <div className="text-xs text-[var(--success)] font-medium">
              {lang === 'id' ? 'Struktur JSON identik (tidak ada perbedaan).' : 'JSON structures are identical.'}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 font-mono text-xs">
              {jsonResult.ops.map((op, i) => (
                <div
                  key={i}
                  className={`px-3 py-1.5 rounded border ${
                    op.op === 'add'
                      ? 'bg-[var(--success-soft)] border-[var(--success)]/30 text-[var(--success)]'
                      : op.op === 'remove'
                      ? 'bg-[var(--danger-soft)] border-[var(--danger)]/30 text-[var(--danger)]'
                      : 'bg-[var(--warning-soft)] border-[var(--warning)]/30 text-[var(--warning)]'
                  }`}
                >
                  <strong>{op.op.toUpperCase()}</strong> {op.path}{' '}
                  {op.op === 'replace'
                    ? `${JSON.stringify(op.oldValue)} → ${JSON.stringify(op.value)}`
                    : JSON.stringify(op.value)}
                </div>
              ))}
            </div>
          )
        )}

        {mode === 'text' && (
          <div className="font-mono text-xs flex flex-col">
            {textDiff.map((row, i) => (
              <div
                key={i}
                className={`px-2 py-0.5 whitespace-pre-wrap ${
                  row.type === 'add'
                    ? 'bg-[var(--success-soft)] text-[var(--success)]'
                    : row.type === 'del'
                    ? 'bg-[var(--danger-soft)] text-[var(--danger)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {row.type === 'add' ? '+ ' : row.type === 'del' ? '- ' : '  '}
                {row.line}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
