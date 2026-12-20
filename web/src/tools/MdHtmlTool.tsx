import { useMemo, useState } from 'react';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useI18n } from '../i18n/context';

const SAMPLE_HTML = `<h1>Hello Pixy</h1>
<p>Convert <strong>HTML</strong> into clean <em>Markdown</em>.</p>
<ul>
  <li>Fast &amp; local</li>
  <li>Supports tables &amp; GFM</li>
</ul>`;

export default function MdHtmlTool() {
  const { lang, t } = useI18n();
  const [html, setHtml] = useState(SAMPLE_HTML);

  const markdown = useMemo(() => {
    try {
      const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
      td.use(gfm);
      return td.turndown(html);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [html]);

  return (
    <SplitPane
      left={
        <>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">HTML</span>
            <button type="button" onClick={() => setHtml('')} className="text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">
              {t('clearInput')}
            </button>
          </div>
          <textarea
            rows={13}
            value={html}
            onChange={(e) => setHtml(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {lang === 'id' ? 'Hasil Markdown (GFM)' : 'Markdown Output (GFM)'}
            </span>
            <CopyButton text={markdown} size="xs" />
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono min-h-[280px] max-h-[400px] overflow-auto whitespace-pre-wrap">
            {markdown}
          </pre>
        </>
      }
    />
  );
}
