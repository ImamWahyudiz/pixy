import { useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { DropZone } from '../components/DropZone';
import { SplitPane } from '../components/SplitPane';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { extractDocxBrowser } from '../lib/ooxml';

function toWords(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export default function TextUtilsTool() {
  const { lang } = useI18n();
  const [text, setText] = useState('Hello world from Pixy tools!\nMake everyday text tasks fast.');
  useTextHandoff(setText);
  const [fileName, setFileName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (file: File) => {
    setError('');
    setLoading(true);
    setFileName(file.name);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.docx')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = extractDocxBrowser(bytes);
        setText(res.markdown);
      } else if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const { extractText, getDocumentProxy } = await import('unpdf');
        const pdf = await getDocumentProxy(bytes);
        const { text: pdfText } = await extractText(pdf, { mergePages: true });
        setText(Array.isArray(pdfText) ? pdfText.join('\n\n') : String(pdfText));
      } else {
        setText(await file.text());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const stats = useMemo(() => {
    const trimmed = text.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;
    const chars = text.length;
    const charsNoSpace = text.replace(/\s/g, '').length;
    const lines = text ? text.split(/\r?\n/).length : 0;
    const readMin = Math.max(1, Math.ceil(words / 200));
    return { words, chars, charsNoSpace, lines, readMin };
  }, [text]);

  const applyTransform = (fn: (s: string) => string) => setText((prev) => fn(prev));

  const buttons: { label: string; fn: (s: string) => string }[] = [
    { label: 'UPPERCASE', fn: (s) => s.toUpperCase() },
    { label: 'lowercase', fn: (s) => s.toLowerCase() },
    {
      label: 'Title Case',
      fn: (s) => s.replace(/\b\w/g, (c) => c.toUpperCase()),
    },
    {
      label: 'camelCase',
      fn: (s) =>
        toWords(s)
          .map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()))
          .join(''),
    },
    {
      label: 'snake_case',
      fn: (s) => toWords(s).map((w) => w.toLowerCase()).join('_'),
    },
    {
      label: 'kebab-case / slug',
      fn: (s) =>
        toWords(s)
          .map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, ''))
          .filter(Boolean)
          .join('-'),
    },
    {
      label: lang === 'id' ? 'Urutkan Baris' : 'Sort Lines',
      fn: (s) => s.split(/\r?\n/).sort((a, b) => a.localeCompare(b)).join('\n'),
    },
    {
      label: lang === 'id' ? 'Hapus Duplikat' : 'Dedupe Lines',
      fn: (s) => Array.from(new Set(s.split(/\r?\n/))).join('\n'),
    },
    {
      label: lang === 'id' ? 'Rapikan Spasi' : 'Trim Lines',
      fn: (s) =>
        s
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .join('\n'),
    },
  ];

  return (
    <SplitPane
      left={
        <>
          <DropZone
            compact
            accept=".txt,.md,.markdown,.csv,.json,.xml,.html,.log,.docx,.pdf"
            hint={
              lang === 'id'
                ? 'Seret atau klik unggah (.txt, .md, .docx, .pdf)'
                : 'Drop or click to upload (.txt, .md, .docx, .pdf)'
            }
            onFiles={(f) => f[0] && handleFile(f[0])}
          />
          {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--text-muted)] truncate">
              {lang === 'id' ? 'Teks' : 'Text'}
              {fileName ? ` · ${fileName}` : ''}
              {loading ? (lang === 'id' ? ' (membaca...)' : ' (reading...)') : ''}
            </span>
            <CopyButton text={text} size="xs" />
          </div>
          <textarea
            rows={10}
            aria-label={lang === 'id' ? 'Teks' : 'Text'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-sm outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              [lang === 'id' ? 'Kata' : 'Words', stats.words],
              [lang === 'id' ? 'Karakter' : 'Chars', stats.chars],
              [lang === 'id' ? 'Tanpa Spasi' : 'No Spaces', stats.charsNoSpace],
              [lang === 'id' ? 'Baris' : 'Lines', stats.lines],
            ].map(([label, val]) => (
              <div key={String(label)} className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50">
                <div className="text-[11px] text-[var(--text-muted)]">{label}</div>
                <div className="text-base font-bold font-mono">{val}</div>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--border)]">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
              {lang === 'id' ? 'Ubah Cepat' : 'Quick Transforms'}
            </div>
            <div className="flex flex-wrap gap-2">
              {buttons.map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={() => applyTransform(b.fn)}
                  className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
                >
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </>
      }
    />
  );
}
