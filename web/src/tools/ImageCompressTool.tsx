import { zipSync } from 'fflate';
import { Download, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DropZone } from '../components/DropZone';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBlob, downloadBytes, formatBytes, loadImageElement, readFileAsDataUrl } from '../lib/download';

interface CompressedItem {
  id: string;
  name: string;
  origSize: number;
  origWidth: number;
  origHeight: number;
  newSize: number;
  newWidth: number;
  newHeight: number;
  outBlob: Blob;
  outUrl: string;
  outName: string;
}

export default function ImageCompressTool() {
  const { lang, t } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [files, setFiles] = useState<File[]>([]);
  const [format, setFormat] = useState<'image/webp' | 'image/jpeg' | 'image/png'>('image/webp');
  const [quality, setQuality] = useState(80);
  const [maxWidth, setMaxWidth] = useState<string>('');
  const [results, setResults] = useState<CompressedItem[]>([]);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.files?.length) {
      setFiles(handoff.files);
    }
  }, [consumeHandoff]);

  const processFiles = useCallback(
    async (list: File[], fmt: string, q: number, maxWStr: string) => {
      if (list.length === 0) {
        setResults([]);
        return;
      }
      setProcessing(true);
      const maxW = parseInt(maxWStr, 10);
      const ext = fmt === 'image/webp' ? 'webp' : fmt === 'image/jpeg' ? 'jpg' : 'png';
      const out: CompressedItem[] = [];

      for (const file of list) {
        try {
          const dataUrl = await readFileAsDataUrl(file);
          const img = await loadImageElement(dataUrl);
          let targetW = img.naturalWidth;
          let targetH = img.naturalHeight;
          if (!Number.isNaN(maxW) && maxW > 0 && targetW > maxW) {
            targetH = Math.round((targetH * maxW) / targetW);
            targetW = maxW;
          }

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Encoding failed'))),
              fmt,
              fmt === 'image/png' ? undefined : q / 100
            );
          });

          const baseName = file.name.replace(/\.[^.]+$/, '');
          out.push({
            id: `${file.name}-${file.size}-${Math.random()}`,
            name: file.name,
            origSize: file.size,
            origWidth: img.naturalWidth,
            origHeight: img.naturalHeight,
            newSize: blob.size,
            newWidth: targetW,
            newHeight: targetH,
            outBlob: blob,
            outUrl: URL.createObjectURL(blob),
            outName: `${baseName}.${ext}`,
          });
        } catch {
          // skip unreadable image
        }
      }

      setResults((prev) => {
        prev.forEach((p) => URL.revokeObjectURL(p.outUrl));
        return out;
      });
      setProcessing(false);
    },
    []
  );

  useEffect(() => {
    processFiles(files, format, quality, maxWidth);
  }, [files, format, quality, maxWidth, processFiles]);

  const handleDownloadZip = async () => {
    const entries: Record<string, Uint8Array> = {};
    for (const item of results) {
      entries[item.outName] = new Uint8Array(await item.outBlob.arrayBuffer());
    }
    const zipped = zipSync(entries);
    downloadBytes(zipped, 'pixy-compressed-images.zip', 'application/zip');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4">
        <DropZone
          multiple
          accept="image/*"
          compact={files.length > 0}
          onFiles={(incoming) => setFiles((prev) => [...prev, ...incoming])}
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[var(--border)]">
          <div>
            <label className="text-xs font-medium text-[var(--text-muted)] block mb-1">Format</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'image/webp' | 'image/jpeg' | 'image/png')}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none"
            >
              <option value="image/webp">WebP ({lang === 'id' ? 'Paling hemat' : 'Smallest'})</option>
              <option value="image/jpeg">JPEG</option>
              <option value="image/png">PNG (Lossless)</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-[var(--text-muted)] block mb-1">
              {lang === 'id' ? 'Kualitas' : 'Quality'}: {format === 'image/png' ? 'Lossless' : `${quality}%`}
            </label>
            <input
              type="range"
              min={10}
              max={100}
              value={quality}
              disabled={format === 'image/png'}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="w-full accent-[var(--accent)] mt-2 disabled:opacity-40"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-[var(--text-muted)] block mb-1">
              {lang === 'id' ? 'Lebar Maksimal (px, opsional)' : 'Max Width (px, optional)'}
            </label>
            <input
              type="number"
              min={16}
              max={8000}
              value={maxWidth}
              onChange={(e) => setMaxWidth(e.target.value)}
              placeholder={lang === 'id' ? 'Asli' : 'Original'}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      </div>

      {results.length > 0 && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {processing ? (lang === 'id' ? 'Memproses...' : 'Processing...') : `${results.length} file`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFiles([])}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border)] text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t('clearInput')}</span>
              </button>
              {results.length > 1 && (
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t('downloadZip')}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {results.map((item) => {
              const savedPct = Math.round(((item.origSize - item.newSize) / item.origSize) * 100);
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40"
                >
                  <img src={item.outUrl} alt={item.outName} className="w-16 h-16 rounded object-cover border border-[var(--border)] shrink-0 checkerboard" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[var(--text)] truncate">{item.outName}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {item.origWidth}×{item.origHeight} → {item.newWidth}×{item.newHeight}
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs">
                      <span className="text-[var(--text-muted)] line-through">{formatBytes(item.origSize)}</span>
                      <span className="font-semibold text-[var(--text)]">{formatBytes(item.newSize)}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          savedPct >= 0
                            ? 'bg-[var(--success-soft)] text-[var(--success)]'
                            : 'bg-[var(--warning-soft)] text-[var(--warning)]'
                        }`}
                      >
                        {savedPct >= 0 ? `-${savedPct}%` : `+${Math.abs(savedPct)}%`}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => downloadBlob(item.outBlob, item.outName)}
                    className="p-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
                    title={t('download')}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
