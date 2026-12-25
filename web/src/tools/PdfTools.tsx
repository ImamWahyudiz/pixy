import { ArrowDown, ArrowUp, Download, Trash2 } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import { useEffect, useState } from 'react';
import { DropZone } from '../components/DropZone';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBytes, formatBytes } from '../lib/download';

type PdfTab = 'merge' | 'split' | 'img2pdf';

function parsePageRanges(spec: string, total: number): number[] {
  const indices = new Set<number>();
  for (const part of spec.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const rangeMatch = /^(\d+)\s*-\s*(\d+)$/.exec(trimmed);
    if (rangeMatch) {
      const a = Math.max(1, Number(rangeMatch[1]));
      const b = Math.min(total, Number(rangeMatch[2]));
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) indices.add(i - 1);
    } else if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n >= 1 && n <= total) indices.add(n - 1);
    }
  }
  return Array.from(indices);
}

export default function PdfTools() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [tab, setTab] = useState<PdfTab>('merge');
  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
  const [splitFile, setSplitFile] = useState<File | null>(null);
  const [splitPageCount, setSplitPageCount] = useState<number>(0);
  const [pageRange, setPageRange] = useState('1');
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [pageFit, setPageFit] = useState<'image' | 'a4'>('a4');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.subtab === 'merge' && handoff.files?.length) {
      setTab('merge');
      setMergeFiles(handoff.files);
    } else if (handoff?.subtab === 'split' && handoff.files?.[0]) {
      setTab('split');
      loadSplitFile(handoff.files[0]);
    } else if (handoff?.subtab === 'img2pdf' && handoff.files?.length) {
      setTab('img2pdf');
      setImgFiles(handoff.files);
    }
  }, [consumeHandoff]);

  const loadSplitFile = async (file: File) => {
    setError('');
    try {
      const bytes = await file.arrayBuffer();
      const doc = await PDFDocument.load(bytes);
      setSplitFile(file);
      const count = doc.getPageCount();
      setSplitPageCount(count);
      setPageRange(count > 1 ? `1-${count}` : '1');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Invalid PDF');
    }
  };

  const moveItem = <T,>(arr: T[], idx: number, dir: -1 | 1): T[] => {
    const next = [...arr];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return arr;
    [next[idx], next[target]] = [next[target], next[idx]];
    return next;
  };

  const handleMerge = async () => {
    if (mergeFiles.length < 2) return;
    setBusy(true);
    setError('');
    try {
      const merged = await PDFDocument.create();
      for (const f of mergeFiles) {
        const doc = await PDFDocument.load(await f.arrayBuffer());
        const copied = await merged.copyPages(doc, doc.getPageIndices());
        copied.forEach((p) => merged.addPage(p));
      }
      const out = await merged.save();
      downloadBytes(out, 'pixy-merged.pdf', 'application/pdf');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Merge failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSplit = async () => {
    if (!splitFile) return;
    setBusy(true);
    setError('');
    try {
      const src = await PDFDocument.load(await splitFile.arrayBuffer());
      const indices = parsePageRanges(pageRange, src.getPageCount());
      if (indices.length === 0) {
        throw new Error(lang === 'id' ? 'Rentang halaman tidak valid.' : 'Invalid page range.');
      }
      const outDoc = await PDFDocument.create();
      const pages = await outDoc.copyPages(src, indices);
      pages.forEach((p) => outDoc.addPage(p));
      const out = await outDoc.save();
      downloadBytes(out, `split-${splitFile.name}`, 'application/pdf');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Split failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImg2Pdf = async () => {
    if (imgFiles.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const doc = await PDFDocument.create();
      for (const f of imgFiles) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const isPng = f.type === 'image/png' || f.name.toLowerCase().endsWith('.png');
        const isJpg = f.type === 'image/jpeg' || /\.(jpe?g)$/i.test(f.name);
        let embedded;
        if (isPng) embedded = await doc.embedPng(bytes);
        else if (isJpg) embedded = await doc.embedJpg(bytes);
        else {
          // Convert WebP/other via canvas to PNG
          const bmp = await createImageBitmap(f);
          const canvas = document.createElement('canvas');
          canvas.width = bmp.width;
          canvas.height = bmp.height;
          canvas.getContext('2d')!.drawImage(bmp, 0, 0);
          const pngBlob = await new Promise<Blob>((res) => canvas.toBlob((b) => res(b!), 'image/png'));
          embedded = await doc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));
        }

        if (pageFit === 'image') {
          const page = doc.addPage([embedded.width, embedded.height]);
          page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height });
        } else {
          const page = doc.addPage([595.28, 841.89]); // A4
          const margin = 24;
          const maxW = 595.28 - margin * 2;
          const maxH = 841.89 - margin * 2;
          const scale = Math.min(maxW / embedded.width, maxH / embedded.height, 1);
          const w = embedded.width * scale;
          const h = embedded.height * scale;
          page.drawImage(embedded, {
            x: (595.28 - w) / 2,
            y: (841.89 - h) / 2,
            width: w,
            height: h,
          });
        }
      }
      const out = await doc.save();
      downloadBytes(out, 'pixy-images.pdf', 'application/pdf');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Conversion failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4 max-w-4xl">
      <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
        {(
          [
            { id: 'merge', label: lang === 'id' ? 'Gabung PDF' : 'Merge PDFs' },
            { id: 'split', label: lang === 'id' ? 'Pisah / Ambil Halaman' : 'Split / Extract Pages' },
            { id: 'img2pdf', label: lang === 'id' ? 'Gambar → PDF' : 'Images → PDF' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setError('');
            }}
            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors ${
              tab === item.id
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="px-3 py-2 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-medium">
          {error}
        </div>
      )}

      {tab === 'merge' && (
        <>
          <DropZone
            multiple
            accept="application/pdf,.pdf"
            compact={mergeFiles.length > 0}
            onFiles={(incoming) => setMergeFiles((p) => [...p, ...incoming])}
          />
          {mergeFiles.length > 0 && (
            <div className="flex flex-col gap-2">
              {mergeFiles.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40 text-xs"
                >
                  <span className="font-medium truncate">
                    {i + 1}. {f.name} <span className="text-[var(--text-muted)]">({formatBytes(f.size)})</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setMergeFiles((p) => moveItem(p, i, -1))} className="p-1 hover:bg-[var(--surface-hover)] rounded cursor-pointer">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setMergeFiles((p) => moveItem(p, i, 1))} className="p-1 hover:bg-[var(--surface-hover)] rounded cursor-pointer">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setMergeFiles((p) => p.filter((_, idx) => idx !== i))} className="p-1 hover:bg-[var(--danger-soft)] text-[var(--danger)] rounded cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                disabled={mergeFiles.length < 2 || busy}
                onClick={handleMerge}
                className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer mt-1"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busy ? '...' : lang === 'id' ? 'Gabung & Download PDF' : 'Merge & Download PDF'}</span>
              </button>
            </div>
          )}
        </>
      )}

      {tab === 'split' && (
        <>
          <DropZone
            accept="application/pdf,.pdf"
            compact={Boolean(splitFile)}
            onFiles={(incoming) => incoming[0] && loadSplitFile(incoming[0])}
          />
          {splitFile && (
            <div className="flex flex-col gap-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40">
              <div className="text-xs font-medium">
                {splitFile.name} — <span className="text-[var(--text-muted)]">{splitPageCount} {lang === 'id' ? 'halaman' : 'pages'}</span>
              </div>
              <div>
                <label htmlFor="pdf-field-1" className="text-xs text-[var(--text-muted)] block mb-1">
                  {lang === 'id' ? 'Halaman yang diambil (contoh: 1-3, 5)' : 'Pages to extract (e.g. 1-3, 5)'}
                </label>
                <input id="pdf-field-1"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  className="w-full max-w-xs rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleSplit}
                className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busy ? '...' : lang === 'id' ? 'Ekstrak & Download' : 'Extract & Download'}</span>
              </button>
            </div>
          )}
        </>
      )}

      {tab === 'img2pdf' && (
        <>
          <DropZone
            multiple
            accept="image/*"
            compact={imgFiles.length > 0}
            onFiles={(incoming) => setImgFiles((p) => [...p, ...incoming])}
          />
          {imgFiles.length > 0 && (
            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3 text-xs">
                <span className="text-[var(--text-muted)]">{lang === 'id' ? 'Ukuran halaman:' : 'Page size:'}</span>
                <select
                  aria-label={lang === 'id' ? 'Ukuran halaman' : 'Page size'}
                  value={pageFit}
                  onChange={(e) => setPageFit(e.target.value as 'image' | 'a4')}
                  className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs outline-none"
                >
                  <option value="a4">A4</option>
                  <option value="image">{lang === 'id' ? 'Sesuai ukuran gambar' : 'Fit to image'}</option>
                </select>
              </div>
              {imgFiles.map((f, i) => (
                <div
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40 text-xs"
                >
                  <span className="font-medium truncate">
                    {i + 1}. {f.name}
                  </span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setImgFiles((p) => moveItem(p, i, -1))} className="p-1 hover:bg-[var(--surface-hover)] rounded cursor-pointer">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setImgFiles((p) => moveItem(p, i, 1))} className="p-1 hover:bg-[var(--surface-hover)] rounded cursor-pointer">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => setImgFiles((p) => p.filter((_, idx) => idx !== i))} className="p-1 hover:bg-[var(--danger-soft)] text-[var(--danger)] rounded cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                disabled={busy}
                onClick={handleImg2Pdf}
                className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{busy ? '...' : lang === 'id' ? 'Buat & Download PDF' : 'Create & Download PDF'}</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
