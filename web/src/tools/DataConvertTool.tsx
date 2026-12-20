import { csvRowsToObjects, parseCsv, stringifyCsv } from '@pixy-lib/csv';
import { buildXml, parseXml } from '@pixy-lib/xml';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import YAML from 'yaml';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadText } from '../lib/download';

type DataFmt = 'json' | 'yaml' | 'toml' | 'csv' | 'xml';

function detectFormat(raw: string): DataFmt {
  const s = raw.trim();
  if (!s) return 'json';
  if (s.startsWith('{') || s.startsWith('[')) return 'json';
  if (s.startsWith('<')) return 'xml';
  if (s.includes(',') && s.includes('\n') && !s.includes(': ')) return 'csv';
  if (/^\s*[\w.-]+\s*=/.test(s)) return 'toml';
  return 'yaml';
}

export default function DataConvertTool() {
  const { lang, t } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [input, setInput] = useState('{\n  "name": "pixy",\n  "version": 2,\n  "features": ["local", "fast", "agent-native"]\n}');
  const [fromFmt, setFromFmt] = useState<'auto' | DataFmt>('auto');
  const [toFmt, setToFmt] = useState<DataFmt>('yaml');
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.text) {
      setInput(handoff.text);
    }
  }, [consumeHandoff]);

  const effectiveFrom = fromFmt === 'auto' ? detectFormat(input) : fromFmt;

  const result = useMemo(() => {
    if (!input.trim()) return { output: '', error: '' };
    try {
      let parsed: unknown;
      if (effectiveFrom === 'json') parsed = JSON.parse(input);
      else if (effectiveFrom === 'yaml') parsed = YAML.parse(input);
      else if (effectiveFrom === 'toml') parsed = parseToml(input);
      else if (effectiveFrom === 'csv') parsed = csvRowsToObjects(parseCsv(input));
      else parsed = parseXml(input);

      let output = '';
      if (toFmt === 'json') output = compact ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2);
      else if (toFmt === 'yaml') output = YAML.stringify(parsed);
      else if (toFmt === 'toml') {
        const obj = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed : { items: parsed };
        output = stringifyToml(obj as Record<string, unknown>);
      } else if (toFmt === 'csv') {
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const rows = arr.map((r): Record<string, unknown> =>
          typeof r === 'object' && r !== null ? (r as Record<string, unknown>) : { value: r }
        );
        const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
        const matrix = [headers, ...rows.map((r) => headers.map((h) => String(r[h] ?? '')))];
        output = stringifyCsv(matrix);
      } else {
        output = buildXml(parsed, { compact });
      }
      return { output, error: '' };
    } catch (e) {
      return { output: '', error: e instanceof Error ? e.message : String(e) };
    }
  }, [input, effectiveFrom, toFmt, compact]);

  return (
    <SplitPane
      left={
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)]">{lang === 'id' ? 'Dari:' : 'From:'}</span>
              <select
                value={fromFmt}
                onChange={(e) => setFromFmt(e.target.value as 'auto' | DataFmt)}
                className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium outline-none"
              >
                <option value="auto">Auto ({effectiveFrom.toUpperCase()})</option>
                <option value="json">JSON</option>
                <option value="yaml">YAML</option>
                <option value="toml">TOML</option>
                <option value="csv">CSV</option>
                <option value="xml">XML</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setInput('')}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              {t('clearInput')}
            </button>
          </div>

          <textarea
            rows={14}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-[var(--text-muted)]">{lang === 'id' ? 'Ke:' : 'To:'}</span>
              <select
                value={toFmt}
                onChange={(e) => setToFmt(e.target.value as DataFmt)}
                className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium outline-none"
              >
                <option value="json">JSON</option>
                <option value="yaml">YAML</option>
                <option value="toml">TOML</option>
                <option value="csv">CSV</option>
                <option value="xml">XML</option>
              </select>
              {(toFmt === 'json' || toFmt === 'xml') && (
                <label className="inline-flex items-center gap-1.5 ml-2 cursor-pointer text-[var(--text-muted)]">
                  <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
                  <span>Minify</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              <CopyButton text={result.output} size="xs" />
              <button
                type="button"
                disabled={!result.output}
                onClick={() => downloadText(result.output, `converted.${toFmt}`)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('download')}</span>
              </button>
            </div>
          </div>

          {result.error ? (
            <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono whitespace-pre-wrap">
              {result.error}
            </div>
          ) : (
            <pre className="w-full min-h-[280px] max-h-[420px] overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono text-[var(--text)]">
              {result.output}
            </pre>
          )}
        </>
      }
    />
  );
}
