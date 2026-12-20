import { flattenSvgCss } from '@pixy-lib/svg-flatten';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { optimize } from 'svgo/browser';
import { CopyButton } from '../components/CopyButton';
import { DropZone } from '../components/DropZone';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBlob, downloadText, formatBytes } from '../lib/download';

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
  <!-- comment to strip -->
  <rect x="10" y="10" width="100" height="100" rx="20" fill="#2563eb" />
  <circle cx="60" cy="60" r="24" fill="#ffffff" />
</svg>`;

export default function SvgTools() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [rawSvg, setRawSvg] = useState(SAMPLE_SVG);
  const [doFlatten, setDoFlatten] = useState(true);
  const [scale, setScale] = useState(2);

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.text) setRawSvg(h.text);
    else if (h?.files?.[0]) h.files[0].text().then(setRawSvg);
  }, [consumeHandoff]);

  const result = useMemo(() => {
    if (!rawSvg.trim()) return { svg: '', error: '' };
    try {
      const pre = doFlatten ? flattenSvgCss(rawSvg) : rawSvg;
      const opt = optimize(pre, {
        multipass: true,
        plugins: ['preset-default'],
      });
      return { svg: opt.data, error: '' };
    } catch (e) {
      return { svg: '', error: e instanceof Error ? e.message : String(e) };
    }
  }, [rawSvg, doFlatten]);

  const handleExportPng = () => {
    if (!result.svg) return;
    const url = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = (img.width || 256) * scale;
      canvas.height = (img.height || 256) * scale;
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (blob) downloadBlob(blob, 'icon.png');
        URL.revokeObjectURL(url);
      }, 'image/png');
    };
    img.src = url;
  };

  const origBytes = new TextEncoder().encode(rawSvg).byteLength;
  const optBytes = new TextEncoder().encode(result.svg).byteLength;

  return (
    <SplitPane
      left={
        <>
          <DropZone compact accept=".svg,image/svg+xml" onFiles={(f) => f[0]?.text().then(setRawSvg)} />
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={doFlatten} onChange={(e) => setDoFlatten(e.target.checked)} />
            <span>{lang === 'id' ? 'Flatten CSS var() & color-mix()' : 'Flatten CSS var() & color-mix()'}</span>
          </label>
          <textarea
            rows={11}
            value={rawSvg}
            onChange={(e) => setRawSvg(e.target.value)}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[var(--text-muted)]">
              {formatBytes(origBytes)} → <strong className="text-[var(--text)]">{formatBytes(optBytes)}</strong>
            </div>
            <div className="flex items-center gap-2">
              <CopyButton text={result.svg} label="SVG" size="xs" />
              <button
                type="button"
                disabled={!result.svg}
                onClick={() => downloadText(result.svg, 'optimized.svg', 'image/svg+xml')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border)] text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>SVG</span>
              </button>
              <select
                value={scale}
                onChange={(e) => setScale(Number(e.target.value))}
                className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-1 text-xs"
              >
                <option value={1}>1x</option>
                <option value={2}>2x</option>
                <option value={4}>4x</option>
              </select>
              <button
                type="button"
                disabled={!result.svg}
                onClick={handleExportPng}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG</span>
              </button>
            </div>
          </div>

          {result.error ? (
            <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs">{result.error}</div>
          ) : (
            <div
              className="min-h-[240px] rounded-lg border border-[var(--border)] checkerboard p-6 flex items-center justify-center [&>svg]:max-h-56 [&>svg]:w-auto"
              dangerouslySetInnerHTML={{ __html: result.svg }}
            />
          )}
        </>
      }
    />
  );
}
