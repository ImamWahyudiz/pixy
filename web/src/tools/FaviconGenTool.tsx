import { zipSync } from 'fflate';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { DropZone } from '../components/DropZone';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBytes, loadImageElement, readFileAsDataUrl } from '../lib/download';
import { packIcoBrowser } from '../lib/ico';

const HTML_SNIPPET = `<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<link rel="manifest" href="/site.webmanifest" />`;

async function renderSizedPng(img: HTMLImageElement, size: number, radiusPct: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  if (radiusPct > 0) {
    const r = (size * radiusPct) / 100;
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, r);
    ctx.clip();
  }
  const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  const blob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export default function FaviconGenTool() {
  const { lang, t } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [sourceUrl, setSourceUrl] = useState('');
  const [radius, setRadius] = useState(18);
  const [icoBytes, setIcoBytes] = useState<Uint8Array | null>(null);
  const [bundleFiles, setBundleFiles] = useState<Record<string, Uint8Array> | null>(null);
  const [preview32Url, setPreview32Url] = useState('');

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.files?.[0]) {
      readFileAsDataUrl(handoff.files[0]).then(setSourceUrl);
    }
  }, [consumeHandoff]);

  useEffect(() => {
    if (!sourceUrl) return;
    let cancelled = false;

    (async () => {
      const img = await loadImageElement(sourceUrl);
      const [p16, p32, p48, p180, p192, p512] = await Promise.all([
        renderSizedPng(img, 16, radius),
        renderSizedPng(img, 32, radius),
        renderSizedPng(img, 48, radius),
        renderSizedPng(img, 180, radius),
        renderSizedPng(img, 192, radius),
        renderSizedPng(img, 512, radius),
      ]);
      const ico = packIcoBrowser([
        { width: 16, height: 16, png: p16 },
        { width: 32, height: 32, png: p32 },
        { width: 48, height: 48, png: p48 },
      ]);
      const manifest = new TextEncoder().encode(
        JSON.stringify(
          {
            name: 'My App',
            short_name: 'App',
            icons: [
              { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
              { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
            ],
            theme_color: '#ffffff',
            background_color: '#ffffff',
            display: 'standalone',
          },
          null,
          2
        )
      );

      if (!cancelled) {
        setIcoBytes(ico);
        setBundleFiles({
          'favicon.ico': ico,
          'favicon-16x16.png': p16,
          'favicon-32x32.png': p32,
          'apple-touch-icon.png': p180,
          'android-chrome-192x192.png': p192,
          'android-chrome-512x512.png': p512,
          'site.webmanifest': manifest,
        });
        const copy = new Uint8Array(p32.byteLength);
        copy.set(p32);
        const url = URL.createObjectURL(new Blob([copy.buffer], { type: 'image/png' }));
        setPreview32Url((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sourceUrl, radius]);

  return (
    <SplitPane
      left={
        <>
          <DropZone
            accept="image/*"
            compact={Boolean(sourceUrl)}
            onFiles={(files) => files[0] && readFileAsDataUrl(files[0]).then(setSourceUrl)}
          />

          <div>
            <label htmlFor="favicon-gen-field-1" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
              {lang === 'id' ? 'Lengkungan Sudut' : 'Corner Radius'} ({radius}%)
            </label>
            <input id="favicon-gen-field-1"
              type="range"
              min={0}
              max={50}
              value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-[var(--text-muted)]">HTML &lt;head&gt;</span>
              <CopyButton text={HTML_SNIPPET} size="xs" />
            </div>
            <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-[11px] font-mono overflow-x-auto">
              {HTML_SNIPPET}
            </pre>
          </div>
        </>
      }
      right={
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t('previewLabel')}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!icoBytes}
                onClick={() => icoBytes && downloadBytes(icoBytes, 'favicon.ico', 'image/x-icon')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>favicon.ico</span>
              </button>
              <button
                type="button"
                disabled={!bundleFiles}
                onClick={() => bundleFiles && downloadBytes(zipSync(bundleFiles), 'favicon-bundle.zip', 'application/zip')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('downloadZip')}</span>
              </button>
            </div>
          </div>

          {/* Browser tab mockup */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <div className="text-[11px] text-[var(--text-muted)] mb-2">
              {lang === 'id' ? 'Simulasi Tab Browser' : 'Browser Tab Preview'}
            </div>
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-t-lg border border-b-0 border-[var(--border)] bg-[var(--surface)] text-xs font-medium shadow-xs">
              {preview32Url ? (
                <img src={preview32Url} alt="32px" className="w-4 h-4" />
              ) : (
                <span className="w-4 h-4 rounded bg-[var(--surface-subtle)] border border-[var(--border)]" />
              )}
              <span>My Website</span>
            </div>
          </div>

          {preview32Url && (
            <div className="flex items-end gap-4 p-4 rounded-xl border border-[var(--border)] checkerboard">
              {[48, 32, 16].map((sz) => (
                <div key={sz} className="flex flex-col items-center gap-1">
                  <img src={preview32Url} alt={`${sz}px`} style={{ width: sz, height: sz }} />
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">{sz}px</span>
                </div>
              ))}
            </div>
          )}
        </>
      }
    />
  );
}
