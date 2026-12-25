import { diffRgbaBuffers } from '@pixy-lib/pixel-diff';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DropZone } from '../components/DropZone';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBlob, loadImageElement, readFileAsDataUrl } from '../lib/download';

async function fileToRgba(file: File): Promise<{ data: Uint8Array; width: number; height: number }> {
  const url = await readFileAsDataUrl(file);
  const img = await loadImageElement(url);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data: new Uint8Array(imgData.data), width: canvas.width, height: canvas.height };
}

export default function ImageDiffTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [fileA, setFileA] = useState<File | null>(null);
  const [fileB, setFileB] = useState<File | null>(null);
  const [threshold, setThreshold] = useState(0.1);
  const [diffUrl, setDiffUrl] = useState('');
  const [diffBlob, setDiffBlob] = useState<Blob | null>(null);
  const [stats, setStats] = useState<{ diffPixels: number; totalPixels: number; pct: number } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.files && h.files.length >= 2) {
      setFileA(h.files[0]);
      setFileB(h.files[1]);
    }
  }, [consumeHandoff]);

  useEffect(() => {
    if (!fileA || !fileB) return;
    let cancelled = false;
    setError('');

    (async () => {
      try {
        const [a, b] = await Promise.all([fileToRgba(fileA), fileToRgba(fileB)]);
        if (a.width !== b.width || a.height !== b.height) {
          throw new Error(
            lang === 'id'
              ? `Ukuran berbeda: ${a.width}×${a.height} vs ${b.width}×${b.height}`
              : `Dimensions differ: ${a.width}×${a.height} vs ${b.width}×${b.height}`
          );
        }
        const res = diffRgbaBuffers(a.data, b.data, a.width, a.height, { threshold });
        const canvas = document.createElement('canvas');
        canvas.width = a.width;
        canvas.height = a.height;
        const ctx = canvas.getContext('2d')!;
        const imgData = new ImageData(new Uint8ClampedArray(res.diffBuffer), a.width, a.height);
        ctx.putImageData(imgData, 0, 0);
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((bl) => resolve(bl!), 'image/png'));
        if (!cancelled) {
          setStats({ diffPixels: res.mismatchPixels, totalPixels: res.totalPixels, pct: res.mismatchPercent });
          setDiffBlob(blob);
          setDiffUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fileA, fileB, threshold, lang]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-2">
          <span className="text-xs font-semibold text-[var(--text-muted)]">Before (A) {fileA ? `— ${fileA.name}` : ''}</span>
          <DropZone compact accept="image/*" onFiles={(f) => f[0] && setFileA(f[0])} />
        </div>
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-2">
          <span className="text-xs font-semibold text-[var(--text-muted)]">After (B) {fileB ? `— ${fileB.name}` : ''}</span>
          <DropZone compact accept="image/*" onFiles={(f) => f[0] && setFileB(f[0])} />
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <span className="text-[var(--text-muted)]">Threshold ({threshold}):</span>
            <input type="range" min={0} max={0.5} step={0.05} aria-label={lang === 'id' ? 'Batas toleransi' : 'Threshold'} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="accent-[var(--accent)]" />
          </div>
          {stats && (
            <div className="flex items-center gap-3 text-xs">
              <span className="font-mono font-semibold">
                {stats.pct.toFixed(2)}% ({stats.diffPixels.toLocaleString()} / {stats.totalPixels.toLocaleString()} px)
              </span>
              {diffBlob && (
                <button
                  type="button"
                  onClick={() => downloadBlob(diffBlob, 'pixel-diff.png')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>PNG</span>
                </button>
              )}
            </div>
          )}
        </div>

        {error && <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs">{error}</div>}
        {diffUrl && (
          <div className="rounded-lg border border-[var(--border)] checkerboard p-3 flex justify-center">
            <img src={diffUrl} alt="Pixel diff" className="max-h-96 object-contain" />
          </div>
        )}
      </div>
    </div>
  );
}
