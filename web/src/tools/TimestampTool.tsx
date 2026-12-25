import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { useI18n } from '../i18n/context';

const ZONES = ['Asia/Jakarta', 'UTC', 'Asia/Tokyo', 'Europe/London', 'America/New_York'];

export default function TimestampTool() {
  const { lang } = useI18n();
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [input, setInput] = useState(() => String(Math.floor(Date.now() / 1000)));

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const parsedDate = useMemo(() => {
    const raw = input.trim();
    if (!raw) return null;
    if (/^-?\d+$/.test(raw)) {
      const n = Number(raw);
      const ms = Math.abs(n) > 1e12 ? n : n * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [input]);

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4 max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]">
        <div className="text-xs">
          <span className="text-[var(--text-muted)] mr-2">{lang === 'id' ? 'Waktu Sekarang (Unix):' : 'Current Unix:'}</span>
          <code className="font-mono font-bold text-sm">{nowSec}</code>
        </div>
        <div className="flex gap-2">
          <CopyButton text={String(nowSec)} size="xs" />
          <button
            type="button"
            onClick={() => setInput(String(nowSec))}
            className="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-medium cursor-pointer"
          >
            {lang === 'id' ? 'Pakai Sekarang' : 'Use Now'}
          </button>
        </div>
      </div>

      <div>
        <label htmlFor="timestamp-field-1" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
          {lang === 'id' ? 'Masukkan Unix Timestamp (detik/ms) atau Tanggal ISO' : 'Enter Unix Timestamp (s/ms) or ISO Date'}
        </label>
        <input id="timestamp-field-1"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm font-mono outline-none focus:border-[var(--accent)]"
        />
      </div>

      {parsedDate ? (
        <div className="flex flex-col gap-2">
          {[
            ['Unix (s)', String(Math.floor(parsedDate.getTime() / 1000))],
            ['Unix (ms)', String(parsedDate.getTime())],
            ['ISO 8601', parsedDate.toISOString()],
            ...ZONES.map((z) => [
              z,
              new Intl.DateTimeFormat('en-GB', { timeZone: z, dateStyle: 'medium', timeStyle: 'long' }).format(parsedDate),
            ]),
          ].map(([label, val]) => (
            <div
              key={label}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40 text-xs"
            >
              <div>
                <span className="text-[var(--text-muted)] inline-block w-36">{label}</span>
                <code className="font-mono font-medium">{val}</code>
              </div>
              <CopyButton text={val} size="xs" />
            </div>
          ))}
        </div>
      ) : (
        <div className="text-xs text-[var(--danger)]">{lang === 'id' ? 'Format tanggal/timestamp tidak valid.' : 'Invalid timestamp or date.'}</div>
      )}
    </div>
  );
}
