import { extractPalette } from '@pixy-lib/mmcq';
import { useEffect, useState } from 'react';
import { DropZone } from '../components/DropZone';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { formatBytes, loadImageElement, readFileAsDataUrl } from '../lib/download';

interface ImageInfo {
  name: string;
  size: number;
  type: string;
  width: number;
  height: number;
  aspect: string;
  palette: { hex: string; pct: number }[];
  url: string;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export default function ImageInspectTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();
  const [info, setInfo] = useState<ImageInfo | null>(null);

  const inspectFile = async (file: File) => {
    const url = await readFileAsDataUrl(file);
    const img = await loadImageElement(url);
    const canvas = document.createElement('canvas');
    const maxDim = 200;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const rgba = new Uint8Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
    const palette = extractPalette(rgba, 6).map((s) => ({
      hex: s.hex,
      pct: Math.round(s.percent),
    }));
    const d = gcd(img.naturalWidth, img.naturalHeight);
    setInfo({
      name: file.name,
      size: file.size,
      type: file.type || 'image',
      width: img.naturalWidth,
      height: img.naturalHeight,
      aspect: `${img.naturalWidth / d}:${img.naturalHeight / d}`,
      palette,
      url,
    });
  };

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.files?.[0]) inspectFile(h.files[0]);
  }, [consumeHandoff]);

  return (
    <SplitPane
      left={
        <>
          <DropZone accept="image/*" onFiles={(files) => files[0] && inspectFile(files[0])} />
          {info && (
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                [lang === 'id' ? 'Nama File' : 'File Name', info.name],
                [lang === 'id' ? 'Ukuran' : 'File Size', formatBytes(info.size)],
                [lang === 'id' ? 'Dimensi' : 'Dimensions', `${info.width} × ${info.height} px`],
                [lang === 'id' ? 'Rasio' : 'Aspect Ratio', info.aspect],
              ].map(([k, v]) => (
                <div key={k} className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50">
                  <div className="text-[11px] text-[var(--text-muted)]">{k}</div>
                  <div className="font-mono font-medium truncate mt-0.5">{v}</div>
                </div>
              ))}
            </div>
          )}
        </>
      }
      right={
        info ? (
          <div className="flex flex-col gap-4">
            <img src={info.url} alt={info.name} className="max-h-56 object-contain rounded-lg border border-[var(--border)] checkerboard" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                {lang === 'id' ? 'Palet Warna Dominan (klik untuk salin)' : 'Dominant Palette (click to copy)'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {info.palette.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => navigator.clipboard.writeText(c.hex)}
                    className="flex items-center gap-2 p-2 rounded-lg border border-[var(--border)] hover:border-[var(--accent)] cursor-pointer text-left"
                  >
                    <span className="w-7 h-7 rounded border border-black/10 shrink-0" style={{ backgroundColor: c.hex }} />
                    <div>
                      <div className="text-xs font-mono font-medium">{c.hex}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{c.pct}%</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="py-16 text-center text-xs text-[var(--text-muted)]">
            {lang === 'id' ? 'Pilih gambar untuk melihat detail dan palet warnanya.' : 'Drop an image to inspect its metadata and colors.'}
          </div>
        )
      }
    />
  );
}
