import { lintMermaid } from '@pixy-lib/mermaid-lint';
import { instance as vizInstance } from '@viz-js/viz';
import { renderMermaid } from 'beautiful-mermaid';
import { AlertTriangle, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { SvgImage } from '../components/SvgImage';
import { useTheme } from '../context/ThemeContext';
import { useTextHandoff } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBlob, downloadText, svgToPng } from '../lib/download';

type DiagramMode = 'mermaid' | 'dot';

const MERMAID_SAMPLE = `flowchart LR
  User["User / Browser"] --> PixyWeb["Pixy Web (Static)"]
  PixyWeb --> Lib["Shared Pure TS Libs"]
  User --> PixyCLI["Pixy CLI / MCP"]
  PixyCLI --> Lib`;

const DOT_SAMPLE = `digraph G {
  rankdir=LR;
  node [shape=box, style=rounded];
  Browser -> PixyWeb;
  PixyWeb -> Canvas;
  PixyWeb -> WASM;
}`;

export default function DiagramStudioTool() {
  const { lang, t } = useI18n();
  const { resolved } = useTheme();

  const [mode, setMode] = useState<DiagramMode>('mermaid');
  // Each language keeps its own text, so switching back and forth loses nothing
  const [sources, setSources] = useState<Record<DiagramMode, string>>({ mermaid: MERMAID_SAMPLE, dot: DOT_SAMPLE });
  const source = sources[mode];
  const [svgOut, setSvgOut] = useState('');
  const [error, setError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);

  useTextHandoff((text, name) => {
    const next = /\.(?:dot|gv)$/i.test(name ?? '') ? 'dot' : 'mermaid';
    setMode(next);
    setSources((prev) => ({ ...prev, [next]: text }));
  });

  useEffect(() => {
    let cancelled = false;
    setError('');
    setWarnings([]);

    if (!source.trim()) {
      setSvgOut('');
      return;
    }

    if (mode === 'mermaid') {
      const lint = lintMermaid(source);
      if (!lint.valid || lint.warnings.length > 0) {
        setWarnings([
          ...lint.errors.map((i) => `Line ${i.line}: ${i.message}`),
          ...lint.warnings,
        ]);
      }
      renderMermaid(source, {
        bg: resolved === 'dark' ? '#121215' : '#ffffff',
        fg: resolved === 'dark' ? '#fafafa' : '#09090b',
      })
        .then((svg) => {
          if (!cancelled) setSvgOut(svg);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        });
    } else {
      vizInstance()
        .then((viz) => {
          const svgEl = viz.renderSVGElement(source);
          if (!cancelled) setSvgOut(svgEl.outerHTML);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : String(err));
        });
    }

    return () => {
      cancelled = true;
    };
  }, [mode, source, resolved]);

  const handleExportPng = async () => {
    try {
      downloadBlob(await svgToPng(svgOut, 2, resolved === 'dark' ? '#121215' : '#ffffff'), 'diagram.png');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <SplitPane
      left={
        <>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
              <button
                type="button"
                aria-pressed={mode === 'mermaid'}
                onClick={() => setMode('mermaid')}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  mode === 'mermaid' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
                }`}
              >
                Mermaid
              </button>
              <button
                type="button"
                aria-pressed={mode === 'dot'}
                onClick={() => setMode('dot')}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  mode === 'dot' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
                }`}
              >
                Graphviz DOT
              </button>
            </div>
          </div>

          <textarea
            rows={14}
            aria-label={lang === 'id' ? 'Kode diagram' : 'Diagram source'}
            value={source}
            onChange={(e) => {
              const { value } = e.target;
              setSources((prev) => ({ ...prev, [mode]: value }));
            }}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />

          {warnings.length > 0 && (
            <div className="rounded-lg bg-[var(--warning-soft)] text-[var(--warning)] p-2.5 text-xs flex flex-col gap-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{lang === 'id' ? 'Catatan Sintaks' : 'Syntax Notes'}</span>
              </div>
              {warnings.map((w, i) => (
                <div key={i} className="font-mono text-[11px]">{w}</div>
              ))}
            </div>
          )}
        </>
      }
      right={
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t('previewLabel')}
            </span>
            <div className="flex items-center gap-2">
              <CopyButton text={svgOut} label="SVG" size="xs" />
              <button
                type="button"
                disabled={!svgOut}
                onClick={() => downloadText(svgOut, 'diagram.svg', 'image/svg+xml')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>SVG</span>
              </button>
              <button
                type="button"
                disabled={!svgOut}
                onClick={handleExportPng}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG</span>
              </button>
            </div>
          </div>

          {error ? (
            <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-mono">
              {error}
            </div>
          ) : (
            <div className="w-full min-h-[300px] overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/30 p-4 flex items-center justify-center">
              {svgOut && (
                <SvgImage svg={svgOut} alt={lang === 'id' ? 'Pratinjau diagram' : 'Diagram preview'} className="max-w-full h-auto" />
              )}
            </div>
          )}
        </>
      }
    />
  );
}
