import { type DataFormat, detectDataFormat } from '@pixy-lib/data-format';
import { parseStructuredData, serializeData } from '@pixy-lib/structured-data';
import { Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadText } from '../lib/download';

export default function DataConvertTool() {
  const { lang, t } = useI18n();

  const [input, setInput] = useState('{\n  "name": "pixy",\n  "version": 2,\n  "features": ["local", "fast", "agent-native"]\n}');
  const [fromFmt, setFromFmt] = useState<'auto' | DataFormat>('auto');
  const [toFmt, setToFmt] = useState<DataFormat>('yaml');
  const [compact, setCompact] = useState(false);

  useTextHandoff((text, name) => {
    setInput(text);
    setFromFmt(name ? detectDataFormat(name, text) : 'auto');
  });

  const effectiveFrom = fromFmt === 'auto' ? detectDataFormat('', input) : fromFmt;

  const result = useMemo(() => {
    const warnings: string[] = [];
    if (!input.trim()) return { output: '', error: '', warnings };
    try {
      let data = parseStructuredData(input, effectiveFrom, { exactIntegers: true });
      // CSV needs rows and TOML needs a table at the top
      if (toFmt === 'csv' && !Array.isArray(data)) data = [data];
      if (toFmt === 'toml' && Array.isArray(data)) data = { items: data };
      const output = serializeData(data, toFmt, { compact, warn: (msg) => warnings.push(msg) });
      return { output, error: '', warnings };
    } catch (e) {
      return { output: '', error: e instanceof Error ? e.message : String(e), warnings };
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
                aria-label={lang === 'id' ? 'Format asal' : 'Source format'}
                value={fromFmt}
                onChange={(e) => setFromFmt(e.target.value as 'auto' | DataFormat)}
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
            aria-label={t('inputLabel')}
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
                aria-label={lang === 'id' ? 'Format tujuan' : 'Target format'}
                value={toFmt}
                onChange={(e) => setToFmt(e.target.value as DataFormat)}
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

          {result.warnings.map((warning) => (
            <p key={warning} className="p-2.5 rounded-lg bg-[var(--warning-soft)] text-[var(--warning)] text-xs">
              {warning}
            </p>
          ))}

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
