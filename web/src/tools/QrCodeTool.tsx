import { Check, Copy, Download } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { copyImageBlob, downloadBlob, downloadText } from '../lib/download';

type QrMode = 'text' | 'wifi' | 'wa';

export default function QrCodeTool() {
  const { lang, t } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [mode, setMode] = useState<QrMode>('text');
  const [text, setText] = useState('https://github.com/ImamWahyudiz/pixy');
  const [wifiSsid, setWifiSsid] = useState('');
  const [wifiPass, setWifiPass] = useState('');
  const [wifiAuth, setWifiAuth] = useState<'WPA' | 'WEP' | 'nopass'>('WPA');
  const [waPhone, setWaPhone] = useState('');
  const [waMsg, setWaMsg] = useState('');

  const [fg, setFg] = useState('#09090b');
  const [bg, setBg] = useState('#ffffff');
  const [size, setSize] = useState(320);
  const [margin, setMargin] = useState(2);
  const [ecLevel, setEcLevel] = useState<'L' | 'M' | 'Q' | 'H'>('M');

  const [pngUrl, setPngUrl] = useState('');
  const [svgMarkup, setSvgMarkup] = useState('');
  const [copiedImg, setCopiedImg] = useState(false);

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.text) {
      setMode('text');
      setText(handoff.text);
    }
  }, [consumeHandoff]);

  const payload = useMemo(() => {
    if (mode === 'wifi') {
      const esc = (s: string) => s.replace(/([\\;,:"])/g, '\\$1');
      return `WIFI:T:${wifiAuth};S:${esc(wifiSsid)};P:${wifiAuth === 'nopass' ? '' : esc(wifiPass)};;`;
    }
    if (mode === 'wa') {
      const digits = waPhone.replace(/\D/g, '');
      const q = waMsg.trim() ? `?text=${encodeURIComponent(waMsg)}` : '';
      return digits ? `https://wa.me/${digits}${q}` : '';
    }
    return text;
  }, [mode, text, wifiAuth, wifiSsid, wifiPass, waPhone, waMsg]);

  useEffect(() => {
    let cancelled = false;
    if (!payload) {
      setPngUrl('');
      setSvgMarkup('');
      return;
    }

    const opts = {
      width: size,
      margin,
      errorCorrectionLevel: ecLevel,
      color: { dark: fg, light: bg },
    };

    Promise.all([QRCode.toDataURL(payload, opts), QRCode.toString(payload, { ...opts, type: 'svg' })])
      .then(([url, svg]) => {
        if (!cancelled) {
          setPngUrl(url);
          setSvgMarkup(svg);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPngUrl('');
          setSvgMarkup('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [payload, fg, bg, size, margin, ecLevel]);

  const handleDownloadPng = async () => {
    if (!pngUrl) return;
    const blob = await (await fetch(pngUrl)).blob();
    downloadBlob(blob, 'pixy-qrcode.png');
  };

  const handleCopyImg = async () => {
    if (!pngUrl) return;
    const blob = await (await fetch(pngUrl)).blob();
    if (await copyImageBlob(blob)) {
      setCopiedImg(true);
      setTimeout(() => setCopiedImg(false), 1600);
    }
  };

  return (
    <SplitPane
      left={
        <>
          <div className="flex gap-1 p-1 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
            {(
              [
                { id: 'text', label: lang === 'id' ? 'Link / Teks' : 'Link / Text' },
                { id: 'wifi', label: 'WiFi' },
                { id: 'wa', label: 'WhatsApp' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  mode === tab.id
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {mode === 'text' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="qr-code-field-1" className="text-xs font-medium text-[var(--text-muted)]">
                {lang === 'id' ? 'Link atau Teks' : 'URL or Text'}
              </label>
              <textarea id="qr-code-field-1"
                rows={4}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}

          {mode === 'wifi' && (
            <div className="flex flex-col gap-3">
              <div>
                <label htmlFor="qr-code-field-2" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                  {lang === 'id' ? 'Nama WiFi (SSID)' : 'Network Name (SSID)'}
                </label>
                <input id="qr-code-field-2"
                  value={wifiSsid}
                  onChange={(e) => setWifiSsid(e.target.value)}
                  placeholder="MyWiFi"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qr-code-field-3" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                    {lang === 'id' ? 'Keamanan' : 'Security'}
                  </label>
                  <select id="qr-code-field-3"
                    value={wifiAuth}
                    onChange={(e) => setWifiAuth(e.target.value as 'WPA' | 'WEP' | 'nopass')}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none"
                  >
                    <option value="WPA">WPA/WPA2</option>
                    <option value="WEP">WEP</option>
                    <option value="nopass">{lang === 'id' ? 'Tanpa Password' : 'No Password'}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="qr-code-field-4" className="text-xs font-medium text-[var(--text-muted)] block mb-1">Password</label>
                  <input id="qr-code-field-4"
                    value={wifiPass}
                    disabled={wifiAuth === 'nopass'}
                    onChange={(e) => setWifiPass(e.target.value)}
                    placeholder="••••••"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none disabled:opacity-40"
                  />
                </div>
              </div>
            </div>
          )}

          {mode === 'wa' && (
            <div className="flex flex-col gap-3">
              <div>
                <label htmlFor="qr-code-field-5" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                  {lang === 'id' ? 'Nomor WhatsApp (kode negara, misal 62812...)' : 'Phone Number (with country code)'}
                </label>
                <input id="qr-code-field-5"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="628123456789"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label htmlFor="qr-code-field-6" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                  {lang === 'id' ? 'Pesan Otomatis (opsional)' : 'Pre-filled Message (optional)'}
                </label>
                <textarea id="qr-code-field-6"
                  rows={2}
                  value={waMsg}
                  onChange={(e) => setWaMsg(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[var(--border)]">
            <div>
              <label htmlFor="qr-code-field-7" className="text-[11px] text-[var(--text-muted)] block mb-1">
                {lang === 'id' ? 'Warna QR' : 'Foreground'}
              </label>
              <div className="flex items-center gap-1.5">
                <input id="qr-code-field-7" type="color" value={fg} onChange={(e) => setFg(e.target.value)} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs font-mono">{fg}</span>
              </div>
            </div>
            <div>
              <label htmlFor="qr-code-field-8" className="text-[11px] text-[var(--text-muted)] block mb-1">
                {lang === 'id' ? 'Latar' : 'Background'}
              </label>
              <div className="flex items-center gap-1.5">
                <input id="qr-code-field-8" type="color" value={bg} onChange={(e) => setBg(e.target.value)} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs font-mono">{bg}</span>
              </div>
            </div>
            <div>
              <label htmlFor="qr-code-field-9" className="text-[11px] text-[var(--text-muted)] block mb-1">
                {lang === 'id' ? 'Ukuran' : 'Size'} ({size}px)
              </label>
              <input id="qr-code-field-9"
                type="range"
                min={160}
                max={640}
                step={32}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                className="w-full accent-[var(--accent)]"
              />
            </div>
            <div>
              <label htmlFor="qr-code-field-10" className="text-[11px] text-[var(--text-muted)] block mb-1">Error Corr.</label>
              <select id="qr-code-field-10"
                value={ecLevel}
                onChange={(e) => setEcLevel(e.target.value as 'L' | 'M' | 'Q' | 'H')}
                className="w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1.5 text-xs outline-none"
              >
                <option value="L">L (7%)</option>
                <option value="M">M (15%)</option>
                <option value="Q">Q (25%)</option>
                <option value="H">H (30%)</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="qr-code-field-11" className="text-[11px] text-[var(--text-muted)] block mb-1">
              Margin ({margin})
            </label>
            <input id="qr-code-field-11"
              type="range"
              min={0}
              max={6}
              value={margin}
              onChange={(e) => setMargin(Number(e.target.value))}
              className="w-40 accent-[var(--accent)]"
            />
          </div>
        </>
      }
      right={
        <div className="flex flex-col items-center gap-4">
          <div className="w-full flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t('previewLabel')}
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!pngUrl}
                onClick={handleCopyImg}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
              >
                {copiedImg ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
                <span>{copiedImg ? t('copied') : lang === 'id' ? 'Salin Gambar' : 'Copy Image'}</span>
              </button>
              <button
                type="button"
                disabled={!pngUrl}
                onClick={handleDownloadPng}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[var(--accent)] text-white text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG</span>
              </button>
              <button
                type="button"
                disabled={!svgMarkup}
                onClick={() => downloadText(svgMarkup, 'pixy-qrcode.svg', 'image/svg+xml')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] text-xs font-medium hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>SVG</span>
              </button>
            </div>
          </div>

          <div className="w-full min-h-[260px] rounded-lg border border-[var(--border)] checkerboard flex items-center justify-center p-6">
            {pngUrl ? (
              <img src={pngUrl} alt="QR Code preview" className="max-w-full max-h-72 rounded shadow-xs" />
            ) : (
              <span className="text-xs text-[var(--text-muted)]">
                {lang === 'id' ? 'Isi teks/link di sebelah kiri untuk melihat QR Code.' : 'Enter text or a link on the left to generate.'}
              </span>
            )}
          </div>
        </div>
      }
    />
  );
}
