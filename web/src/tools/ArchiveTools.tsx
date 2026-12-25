import { gunzipSync, gzipSync, unzipSync, zipSync } from 'fflate';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DropZone } from '../components/DropZone';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadBytes, formatBytes } from '../lib/download';
import { createNamer } from '../lib/unique-names';
import { packTarBrowser, sanitizeArchiveEntryName, unpackTarBrowser } from '../lib/tar';

interface ListedEntry {
  name: string;
  size: number;
  data: Uint8Array;
}

export default function ArchiveTools() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [tab, setTab] = useState<'inspect' | 'create'>('inspect');
  const [entries, setEntries] = useState<ListedEntry[]>([]);
  const [archiveName, setArchiveName] = useState('');
  const [createFiles, setCreateFiles] = useState<File[]>([]);
  const [createFmt, setCreateFmt] = useState<'zip' | 'targz'>('zip');
  const [error, setError] = useState('');

  const inspectArchive = async (file: File) => {
    setError('');
    setArchiveName(file.name);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        const files = unzipSync(bytes);
        setEntries(
          Object.entries(files)
            .filter(([name]) => !name.endsWith('/'))
            .map(([name, data]) => ({ name: sanitizeArchiveEntryName(name), size: data.byteLength, data }))
        );
      } else if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) {
        const tarBytes = gunzipSync(bytes);
        const parsed = unpackTarBrowser(tarBytes);
        setEntries(
          parsed
            .filter((e) => !e.isDir)
            .map((e) => ({ name: sanitizeArchiveEntryName(e.name), size: e.data.byteLength, data: e.data }))
        );
      } else if (lower.endsWith('.tar')) {
        const parsed = unpackTarBrowser(bytes);
        setEntries(
          parsed
            .filter((e) => !e.isDir)
            .map((e) => ({ name: sanitizeArchiveEntryName(e.name), size: e.data.byteLength, data: e.data }))
        );
      } else {
        throw new Error(lang === 'id' ? 'Format didukung: .zip, .tar, .tar.gz, .tgz' : 'Supported: .zip, .tar, .tar.gz, .tgz');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.files?.[0]) {
      setTab('inspect');
      inspectArchive(h.files[0]);
    }
  }, [consumeHandoff]);

  const handleCreate = async () => {
    if (createFiles.length === 0) return;
    // Files from different folders can share a name
    const nameFor = createNamer();
    const packed: { name: string; data: Uint8Array }[] = [];
    for (const f of createFiles) packed.push({ name: nameFor(f.name), data: new Uint8Array(await f.arrayBuffer()) });
    if (createFmt === 'zip') {
      const map = Object.fromEntries(packed.map((entry) => [entry.name, entry.data]));
      downloadBytes(zipSync(map), 'pixy-archive.zip', 'application/zip');
    } else {
      const gz = gzipSync(packTarBrowser(packed));
      downloadBytes(gz, 'pixy-archive.tar.gz', 'application/gzip');
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4 max-w-4xl">
      <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)] self-start">
        <button
          type="button"
          onClick={() => setTab('inspect')}
          className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
            tab === 'inspect' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
          }`}
        >
          {lang === 'id' ? 'Buka & Ekstrak Arsip' : 'Inspect & Extract'}
        </button>
        <button
          type="button"
          onClick={() => setTab('create')}
          className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
            tab === 'create' ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs' : 'text-[var(--text-muted)]'
          }`}
        >
          {lang === 'id' ? 'Buat Arsip Baru' : 'Create Archive'}
        </button>
      </div>

      {error && <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs">{error}</div>}

      {tab === 'inspect' ? (
        <>
          <DropZone
            accept=".zip,.tar,.tar.gz,.tgz"
            compact={entries.length > 0}
            onFiles={(f) => f[0] && inspectArchive(f[0])}
          />
          {entries.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="text-xs font-semibold text-[var(--text-muted)]">
                {archiveName} — {entries.length} file(s)
              </div>
              <div className="max-h-80 overflow-y-auto flex flex-col gap-1">
                {entries.map((e, i) => (
                  <div
                    key={`${e.name}-${i}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40 text-xs"
                  >
                    <span className="font-mono truncate">{e.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[var(--text-muted)]">{formatBytes(e.size)}</span>
                      <button
                        type="button"
                        onClick={() => downloadBytes(e.data, e.name.split('/').pop() || 'file')}
                        className="p-1 rounded border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <DropZone multiple compact={createFiles.length > 0} onFiles={(f) => setCreateFiles((p) => [...p, ...f])} />
          {createFiles.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[var(--text-muted)]">
                {createFiles.length} file(s) ·{' '}
                <select
                  aria-label={lang === 'id' ? 'Format arsip' : 'Archive format'}
                  value={createFmt}
                  onChange={(e) => setCreateFmt(e.target.value as 'zip' | 'targz')}
                  className="ml-1 rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-xs text-[var(--text)]"
                >
                  <option value="zip">.zip</option>
                  <option value="targz">.tar.gz</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleCreate}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
