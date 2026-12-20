import { stringifyCsv } from '@pixy-lib/csv';
import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { extractText, getDocumentProxy } from 'unpdf';
import { CopyButton } from '../components/CopyButton';
import { DropZone } from '../components/DropZone';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadText } from '../lib/download';
import { extractDocxBrowser, extractXlsxBrowser } from '../lib/ooxml';

export default function DocExtractTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [fileName, setFileName] = useState('');
  const [output, setOutput] = useState('');
  const [meta, setMeta] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (file: File) => {
    setBusy(true);
    setError('');
    setOutput('');
    setMeta('');
    setFileName(file.name);

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const lower = file.name.toLowerCase();

      if (lower.endsWith('.docx')) {
        const res = extractDocxBrowser(bytes);
        setMeta(`${res.paragraphCount} paragraphs · ${res.tableCount} tables`);
        setOutput(res.markdown);
      } else if (lower.endsWith('.xlsx')) {
        const res = extractXlsxBrowser(bytes);
        setMeta(`${res.sheets.length} sheet(s): ${res.sheets.map((s) => s.name).join(', ')}`);
        const combined = res.sheets
          .map((s) => {
            const csv = stringifyCsv(s.rows.map((r) => r.map((c) => (c === null ? '' : String(c)))));
            return `### ${s.name}\n\n${csv}`;
          })
          .join('\n\n');
        setOutput(combined);
      } else if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const pdf = await getDocumentProxy(bytes);
        const { totalPages, text } = await extractText(pdf, { mergePages: true });
        setMeta(`${totalPages} page(s)`);
        setOutput(Array.isArray(text) ? text.join('\n\n') : String(text));
      } else {
        throw new Error(lang === 'id' ? 'Format didukung: .docx, .xlsx, .pdf' : 'Supported formats: .docx, .xlsx, .pdf');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const h = consumeHandoff();
    if (h?.files?.[0]) handleFile(h.files[0]);
  }, [consumeHandoff]);

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4 max-w-4xl">
      <DropZone
        accept=".docx,.xlsx,.pdf,application/pdf"
        compact={Boolean(fileName)}
        onFiles={(files) => files[0] && handleFile(files[0])}
      />

      {busy && <div className="text-xs text-[var(--text-muted)]">{lang === 'id' ? 'Membaca dokumen...' : 'Extracting document...'}</div>}
      {error && <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs">{error}</div>}

      {output && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <strong>{fileName}</strong> <span className="text-[var(--text-muted)]">({meta})</span>
            </div>
            <div className="flex gap-2">
              <CopyButton text={output} size="xs" />
              <button
                type="button"
                onClick={() => downloadText(output, `${fileName}.txt`)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>TXT</span>
              </button>
            </div>
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono max-h-[420px] overflow-auto whitespace-pre-wrap">
            {output}
          </pre>
        </div>
      )}
    </div>
  );
}
