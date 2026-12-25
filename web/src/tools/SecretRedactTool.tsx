import { redactSecrets } from '@pixy-lib/redact';
import { useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

const SAMPLE_ENV = `PORT=3000
DATABASE_URL=postgres://admin:super_secret_pw@db.internal:5432/app
OPENAI_API_KEY=sk-proj-1234567890abcdef1234567890abcdef
GITHUB_TOKEN=ghp_1234567890abcdef1234567890abcdef1234`;

export default function SecretRedactTool() {
  const { lang, t } = useI18n();
  const [input, setInput] = useState(SAMPLE_ENV);
  const [replacement, setReplacement] = useState('[REDACTED]');
  const [useEntropy, setUseEntropy] = useState(true);

  useTextHandoff(setInput);

  const result = useMemo(
    () => redactSecrets(input, { replacement: replacement || '[REDACTED]', entropy: useEntropy, bareTokens: useEntropy }),
    [input, replacement, useEntropy]
  );

  return (
    <SplitPane
      left={
        <>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={useEntropy} onChange={(e) => setUseEntropy(e.target.checked)} />
              <span>{lang === 'id' ? 'Deteksi token acak (entropy)' : 'Detect high-entropy tokens'}</span>
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-[var(--text-muted)]">{lang === 'id' ? 'Pengganti:' : 'Mask:'}</span>
              <input
                aria-label={lang === 'id' ? 'Teks pengganti' : 'Replacement text'}
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                className="w-28 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-xs font-mono"
              />
            </div>
          </div>
          <textarea
            rows={12}
            aria-label={t('inputLabel')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {t('outputLabel')} ({result.findings.length}{' '}
              {lang === 'id' ? 'rahasia disensor' : 'secrets redacted'})
            </span>
            <CopyButton text={result.redactedText} size="xs" />
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono max-h-64 overflow-auto whitespace-pre-wrap">
            {result.redactedText}
          </pre>
          {result.findings.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {result.findings.map((f, i) => (
                <span
                  key={i}
                  className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--warning-soft)] text-[var(--warning)]"
                >
                  L{f.line}: {f.rule}
                </span>
              ))}
            </div>
          )}
        </>
      }
    />
  );
}
