import { marked } from 'marked';
import { useMemo, useState } from 'react';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

type Direction = 'html-to-md' | 'md-to-html';

const SAMPLES: Record<Direction, string> = {
  'html-to-md': `<h1>Hello Pixy</h1>
<p>Convert <strong>HTML</strong> into clean <em>Markdown</em>.</p>
<ul>
  <li>Fast &amp; local</li>
  <li>Supports tables &amp; GFM</li>
</ul>`,
  'md-to-html': `# Hello Pixy

Convert **Markdown** into clean *HTML*.

| Feature | Works |
| --- | --- |
| Tables | yes |
| ~~Strikethrough~~ | yes |

- [x] Fast & local`,
};

export default function MdHtmlTool() {
  const { lang, t } = useI18n();
  const [direction, setDirection] = useState<Direction>('html-to-md');
  const [inputs, setInputs] = useState(SAMPLES);
  const input = inputs[direction];
  const toHtml = direction === 'md-to-html';

  useTextHandoff((text, name) => {
    const next = /\.html?$/i.test(name ?? '') ? 'html-to-md' : 'md-to-html';
    setDirection(next);
    setInputs((prev) => ({ ...prev, [next]: text }));
  });

  const output = useMemo(() => {
    try {
      if (toHtml) return marked.parse(input, { async: false });
      const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
      td.use(gfm);
      return td.turndown(input);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [input, toHtml]);

  const setInput = (text: string) => setInputs((prev) => ({ ...prev, [direction]: text }));

  return (
    <SplitPane
      left={
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
              {(['html-to-md', 'md-to-html'] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={direction === id}
                  onClick={() => setDirection(id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    direction === id ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {id === 'html-to-md' ? 'HTML → Markdown' : 'Markdown → HTML'}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setInput('')} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">
              {t('clearInput')}
            </button>
          </div>
          <textarea
            rows={13}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-label={toHtml ? 'Markdown' : 'HTML'}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {t('outputLabel')} {toHtml ? 'HTML' : 'Markdown (GFM)'}
            </span>
            <CopyButton text={output} size="xs" />
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono min-h-[180px] max-h-[400px] overflow-auto whitespace-pre-wrap">
            {output}
          </pre>
          {toHtml && (
            // The empty sandbox blocks scripts, and the policy blocks everything that needs the network
            <iframe
              title={lang === 'id' ? 'Pratinjau HTML' : 'HTML preview'}
              sandbox=""
              srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{font:14px/1.6 system-ui,sans-serif;margin:16px;color:#09090b;background:#fff}table{border-collapse:collapse}td,th{border:1px solid #d4d4d8;padding:4px 10px}pre{background:#f4f4f5;padding:12px;overflow:auto}</style>${output}`}
              className="w-full h-72 rounded-lg border border-[var(--border)] bg-white"
            />
          )}
        </>
      }
    />
  );
}
