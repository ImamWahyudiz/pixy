import { fixContrast, formatColorAll, generatePaletteScale, parseCssColor, wcagContrast } from '@pixy-lib/color';
import { Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CopyButton } from '../components/CopyButton';
import { SplitPane } from '../components/SplitPane';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';

export default function ColorContrastTool() {
  const { lang } = useI18n();
  const { consumeHandoff } = useWorkbench();

  const [fgInput, setFgInput] = useState('#3b82f6');
  const [bgInput, setBgInput] = useState('#ffffff');

  useEffect(() => {
    const handoff = consumeHandoff();
    if (handoff?.text) setFgInput(handoff.text);
  }, [consumeHandoff]);

  const fgRgba = useMemo(() => parseCssColor(fgInput), [fgInput]);
  const bgRgba = useMemo(() => parseCssColor(bgInput), [bgInput]);

  const formats = useMemo(() => (fgRgba ? formatColorAll(fgRgba) : null), [fgRgba]);
  const bgFormats = useMemo(() => (bgRgba ? formatColorAll(bgRgba) : null), [bgRgba]);
  const scale = useMemo(() => (fgRgba ? generatePaletteScale(fgRgba) : null), [fgRgba]);

  const ratio = useMemo(() => {
    if (!fgRgba || !bgRgba) return null;
    return wcagContrast(fgRgba, bgRgba);
  }, [fgRgba, bgRgba]);

  const handleAutoFix = (level: 'AA' | 'AAA') => {
    if (!fgRgba || !bgRgba) return;
    const target = level === 'AAA' ? 7.05 : 4.55;
    const fixed = fixContrast(fgRgba, bgRgba, target);
    const out = formatColorAll(fixed.fixed);
    setFgInput(out.hex);
  };

  return (
    <SplitPane
      left={
        <>
          <div className="flex flex-col gap-3">
            <div>
              <label htmlFor="color-contrast-field-1" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                {lang === 'id' ? 'Warna Utama / Teks (HEX, RGB, HSL, OKLCH)' : 'Foreground Color (HEX, RGB, HSL, OKLCH)'}
              </label>
              <div className="flex items-center gap-2">
                <input id="color-contrast-field-1"
                  type="color"
                  value={formats?.hex.slice(0, 7) ?? '#000000'}
                  onChange={(e) => setFgInput(e.target.value)}
                  className="w-10 h-10 rounded-lg cursor-pointer border border-[var(--border)] bg-transparent shrink-0"
                />
                <input
                  aria-label={lang === 'id' ? 'Kode warna teks' : 'Text color code'}
                  value={fgInput}
                  onChange={(e) => setFgInput(e.target.value)}
                  className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="color-contrast-field-2" className="text-xs font-medium text-[var(--text-muted)] block mb-1">
                {lang === 'id' ? 'Warna Latar (untuk cek kontras)' : 'Background Color (for contrast check)'}
              </label>
              <div className="flex items-center gap-2">
                <input id="color-contrast-field-2"
                  type="color"
                  value={bgFormats?.hex.slice(0, 7) ?? '#ffffff'}
                  onChange={(e) => setBgInput(e.target.value)}
                  className="w-10 h-10 rounded-lg cursor-pointer border border-[var(--border)] bg-transparent shrink-0"
                />
                <input
                  aria-label={lang === 'id' ? 'Kode warna latar' : 'Background color code'}
                  value={bgInput}
                  onChange={(e) => setBgInput(e.target.value)}
                  className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-sm font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          </div>

          {formats && (
            <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border)]">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {lang === 'id' ? 'Format Warna' : 'Color Formats'}
              </div>
              {(['hex', 'rgb', 'hsl', 'oklch'] as const).map((k) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]/50"
                >
                  <div className="min-w-0">
                    <span className="text-[11px] uppercase font-semibold text-[var(--text-muted)] mr-2">{k}</span>
                    <code className="text-xs font-mono text-[var(--text)]">{formats[k]}</code>
                  </div>
                  <CopyButton text={formats[k]} size="xs" />
                </div>
              ))}
            </div>
          )}
        </>
      }
      right={
        <>
          {ratio !== null && formats && bgFormats && (
            <div className="flex flex-col gap-3">
              <div
                className="rounded-xl border border-[var(--border)] p-5 flex flex-col gap-2"
                style={{ backgroundColor: bgFormats.hex, color: formats.hex }}
              >
                <div className="text-lg font-bold">
                  {lang === 'id' ? 'Contoh Teks Kontras' : 'Contrast Preview Text'}
                </div>
                <p className="text-sm opacity-90">
                  {lang === 'id'
                    ? 'Pastikan teks ini tetap nyaman dibaca di atas warna latar.'
                    : 'The quick brown fox jumps over the lazy dog.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[var(--text-muted)]">WCAG:</span>
                  <span className="text-base font-bold font-mono">{ratio.toFixed(2)}:1</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      ratio >= 4.5 ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--danger-soft)] text-[var(--danger)]'
                    }`}
                  >
                    AA {ratio >= 4.5 ? 'PASS' : 'FAIL'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      ratio >= 7 ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--warning-soft)] text-[var(--warning)]'
                    }`}
                  >
                    AAA {ratio >= 7 ? 'PASS' : 'FAIL'}
                  </span>
                </div>

                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAutoFix('AA')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>{lang === 'id' ? 'Perbaiki AA' : 'Fix AA'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAutoFix('AAA')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>{lang === 'id' ? 'Perbaiki AAA' : 'Fix AAA'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {scale && (
            <div className="flex flex-col gap-2 pt-2 border-t border-[var(--border)]">
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {lang === 'id' ? 'Skala Palet 50–950 (klik untuk salin)' : '50–950 Palette Scale (click to copy)'}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {Object.entries(scale).map(([step, hex]) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => navigator.clipboard.writeText(hex)}
                    className="flex items-center gap-2 p-1.5 rounded-lg border border-[var(--border)] hover:border-[var(--accent)] cursor-pointer text-left"
                  >
                    <span className="w-6 h-6 rounded border border-black/10 shrink-0" style={{ backgroundColor: hex }} />
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold">{step}</div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)]">{hex}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      }
    />
  );
}
