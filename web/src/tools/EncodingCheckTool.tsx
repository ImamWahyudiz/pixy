import { Download } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { DropZone } from '../components/DropZone';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { downloadText } from '../lib/download';

export default function EncodingCheckTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();
  const [raw, setRaw] = useState('line one\r\nline two\nline three');
  const [hasBom, setHasBom] = useState(false);

  const handleFile = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    setHasBom(bom);
    setRaw(new TextDecoder().decode(bom ? bytes.subarray(3) : bytes));
  };

  useEffect(() => {
    const file = consumeHandoff()?.files?.[0];
    if (file) void handleFile(file);
  }, [consumeHandoff]);

  const info = useMemo(() => {
    const crlf = (raw.match(/\r\n/g) ?? []).length;
    const lfOnly = (raw.replace(/\r\n/g, '').match(/\n/g) ?? []).length;
    const nonAscii = (raw.match(/[^\x00-\x7F]/g) ?? []).length;
    const eol = crlf > 0 && lfOnly > 0 ? 'Mixed (CRLF + LF)' : crlf > 0 ? 'CRLF (Windows)' : lfOnly > 0 ? 'LF (Unix)' : 'Single line';
    return { crlf, lfOnly, nonAscii, eol };
  }, [raw]);

  const toLf = () => setRaw((s) => s.replace(/\r\n/g, '\n'));
  const toCrlf = () => setRaw((s) => s.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));

  return (
    <SplitPane
      left={
        <>
          <DropZone compact onFiles={(f) => f[0] && handleFile(f[0])} />
          <textarea
            rows={10}
            aria-label={lang === 'id' ? 'Teks' : 'Text'}
            value={raw}
            onChange={(e) => {
              setHasBom(false);
              setRaw(e.target.value);
            }}
            spellCheck={false}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
        </>
      }
      right={
        <>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50">
              <div className="text-[11px] text-[var(--text-muted)]">Line Ending</div>
              <div className="font-mono font-semibold mt-0.5">{info.eol}</div>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50">
              <div className="text-[11px] text-[var(--text-muted)]">UTF-8 BOM / Non-ASCII</div>
              <div className="font-mono font-semibold mt-0.5">
                {hasBom ? 'BOM' : 'No BOM'} · {info.nonAscii} chars
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={toLf}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
            >
              {lang === 'id' ? 'Normalkan ke LF (Unix)' : 'Normalize to LF (Unix)'}
            </button>
            <button
              type="button"
              onClick={toCrlf}
              className="px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium hover:border-[var(--accent)] cursor-pointer"
            >
              {lang === 'id' ? 'Ubah ke CRLF (Windows)' : 'Convert to CRLF (Windows)'}
            </button>
            <CopyButton text={raw} size="xs" />
            <button
              type="button"
              onClick={() => downloadText(raw, 'normalized.txt')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-xs font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </>
      }
    />
  );
}
