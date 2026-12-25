import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

type QuickTab = 'base64' | 'url' | 'jwt' | 'gen' | 'hash';

function decodeJwtPart(b64Url: string): string {
  const norm = b64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return JSON.stringify(JSON.parse(new TextDecoder().decode(bytes)), null, 2);
}

export default function QuickEncodeTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [tab, setTab] = useState<QuickTab>('base64');

  // Base64
  const [b64In, setB64In] = useState('Hello Pixy!');
  const [b64Mode, setB64Mode] = useState<'encode' | 'decode'>('encode');

  // URL
  const [urlIn, setUrlIn] = useState('https://example.com/search?q=hello world&lang=id');
  const [urlMode, setUrlMode] = useState<'encode' | 'decode'>('encode');

  // JWT
  const [jwtIn, setJwtIn] = useState('');

  // UUID & Password
  const [uuidCount, setUuidCount] = useState(5);
  const [uuids, setUuids] = useState<string[]>(() => Array.from({ length: 5 }, () => crypto.randomUUID()));
  const [pwLen, setPwLen] = useState(16);
  const [pwSymbols, setPwSymbols] = useState(true);
  const [password, setPassword] = useState('');

  // Hash
  const [hashIn, setHashIn] = useState('pixy');
  const [hashes, setHashes] = useState<Record<string, string>>({});

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.subtab === 'url' && handoff.text) {
      setTab('url');
      setUrlIn(handoff.text);
    } else if (handoff?.subtab === 'jwt' && handoff.text) {
      setTab('jwt');
      setJwtIn(handoff.text);
    }
  }, [consumeHandoff]);

  const b64Out = useMemo(() => {
    try {
      if (b64Mode === 'encode') {
        const bytes = new TextEncoder().encode(b64In);
        let bin = '';
        bytes.forEach((b) => (bin += String.fromCharCode(b)));
        return btoa(bin);
      }
      const bin = atob(b64In.trim());
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    } catch {
      return lang === 'id' ? 'Input Base64 tidak valid' : 'Invalid Base64 input';
    }
  }, [b64In, b64Mode, lang]);

  const urlOut = useMemo(() => {
    try {
      return urlMode === 'encode' ? encodeURIComponent(urlIn) : decodeURIComponent(urlIn);
    } catch {
      return lang === 'id' ? 'Input URL tidak valid' : 'Invalid URL encoding';
    }
  }, [urlIn, urlMode, lang]);

  const jwtDecoded = useMemo(() => {
    const parts = jwtIn.trim().split('.');
    if (parts.length < 2) return null;
    try {
      return {
        header: decodeJwtPart(parts[0]),
        payload: decodeJwtPart(parts[1]),
      };
    } catch {
      return { error: lang === 'id' ? 'Format JWT tidak valid' : 'Invalid JWT format' };
    }
  }, [jwtIn, lang]);

  const genPassword = () => {
    const base = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const chars = pwSymbols ? base + '!@#$%^&*-_=+' : base;
    const arr = new Uint32Array(pwLen);
    crypto.getRandomValues(arr);
    setPassword(Array.from(arr, (n) => chars[n % chars.length]).join(''));
  };

  useEffect(() => {
    genPassword();
  }, [pwLen, pwSymbols]);

  useEffect(() => {
    let cancelled = false;
    const data = new TextEncoder().encode(hashIn);
    Promise.all(
      ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].map(async (alg) => {
        const buf = await crypto.subtle.digest(alg, data);
        const hex = Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
        return [alg, hex] as const;
      })
    ).then((entries) => {
      if (!cancelled) setHashes(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [hashIn]);

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-4 max-w-4xl">
      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
        {(
          [
            { id: 'base64', label: 'Base64' },
            { id: 'url', label: 'URL' },
            { id: 'jwt', label: 'JWT' },
            { id: 'gen', label: 'UUID & Password' },
            { id: 'hash', label: 'Hash (SHA)' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
              tab === item.id
                ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'base64' && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            {(['encode', 'decode'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setB64Mode(m)}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer border ${
                  b64Mode === m ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'border-[var(--border)]'
                }`}
              >
                {m === 'encode' ? 'Encode' : 'Decode'}
              </button>
            ))}
          </div>
          <textarea
            rows={4}
            aria-label={lang === 'id' ? 'Teks atau Base64' : 'Text or Base64'}
            value={b64In}
            onChange={(e) => setB64In(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Output</span>
            <CopyButton text={b64Out} size="xs" />
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
            {b64Out}
          </pre>
        </div>
      )}

      {tab === 'url' && (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            {(['encode', 'decode'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setUrlMode(m)}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer border ${
                  urlMode === m ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'border-[var(--border)]'
                }`}
              >
                {m === 'encode' ? 'Encode' : 'Decode'}
              </button>
            ))}
          </div>
          <textarea
            rows={3}
            aria-label="URL"
            value={urlIn}
            onChange={(e) => setUrlIn(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Output</span>
            <CopyButton text={urlOut} size="xs" />
          </div>
          <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap break-all">
            {urlOut}
          </pre>
        </div>
      )}

      {tab === 'jwt' && (
        <div className="flex flex-col gap-3">
          <textarea
            rows={3}
            aria-label="JWT"
            value={jwtIn}
            onChange={(e) => setJwtIn(e.target.value)}
            placeholder="eyJhbGciOi..."
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
          {jwtDecoded && 'error' in jwtDecoded ? (
            <div className="p-3 rounded-lg bg-[var(--danger-soft)] text-[var(--danger)] text-xs">{jwtDecoded.error}</div>
          ) : jwtDecoded ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-[var(--text-muted)]">Header</span>
                  <CopyButton text={jwtDecoded.header} size="xs" />
                </div>
                <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono overflow-auto">
                  {jwtDecoded.header}
                </pre>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-[var(--text-muted)]">Payload</span>
                  <CopyButton text={jwtDecoded.payload} size="xs" />
                </div>
                <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono overflow-auto">
                  {jwtDecoded.payload}
                </pre>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {tab === 'gen' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2.5 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">UUID v4</span>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  aria-label={lang === 'id' ? 'Jumlah UUID' : 'Number of UUIDs'}
                  value={uuidCount}
                  onChange={(e) => setUuidCount(Math.max(1, Math.min(50, Number(e.target.value))))}
                  className="w-14 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setUuids(Array.from({ length: uuidCount }, () => crypto.randomUUID()))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{lang === 'id' ? 'Buat' : 'Generate'}</span>
                </button>
                <CopyButton text={uuids.join('\n')} size="xs" />
              </div>
            </div>
            <pre className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono max-h-48 overflow-auto">
              {uuids.join('\n')}
            </pre>
          </div>

          <div className="flex flex-col gap-3 p-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/40">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{lang === 'id' ? 'Pembuat Password' : 'Password Generator'}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={genPassword}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent)] text-white text-xs cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{lang === 'id' ? 'Acak' : 'New'}</span>
                </button>
                <CopyButton text={password} size="xs" />
              </div>
            </div>
            <div className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] font-mono text-sm break-all">
              {password}
            </div>
            <div className="flex items-center justify-between text-xs">
              <span>{lang === 'id' ? 'Panjang' : 'Length'}: {pwLen}</span>
              <input type="range" min={8} max={64} aria-label={lang === 'id' ? 'Panjang password' : 'Password length'} value={pwLen} onChange={(e) => setPwLen(Number(e.target.value))} className="w-36 accent-[var(--accent)]" />
            </div>
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={pwSymbols} onChange={(e) => setPwSymbols(e.target.checked)} />
              <span>{lang === 'id' ? 'Sertakan simbol (!@#...)' : 'Include symbols (!@#...)'}</span>
            </label>
          </div>
        </div>
      )}

      {tab === 'hash' && (
        <div className="flex flex-col gap-3">
          <textarea
            rows={3}
            aria-label={lang === 'id' ? 'Teks untuk di-hash' : 'Text to hash'}
            value={hashIn}
            onChange={(e) => setHashIn(e.target.value)}
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs font-mono outline-none focus:border-[var(--accent)]"
          />
          <div className="flex flex-col gap-2">
            {Object.entries(hashes).map(([alg, hex]) => (
              <div key={alg} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50">
                <div className="min-w-0">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)] mr-2">{alg}</span>
                  <code className="text-xs font-mono break-all">{hex}</code>
                </div>
                <CopyButton text={hex} size="xs" />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
