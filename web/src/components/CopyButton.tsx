import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n/context';
import { copyText } from '../lib/download';

export function CopyButton({
  text,
  label,
  className = '',
  size = 'sm',
}: {
  text: string;
  label?: string;
  className?: string;
  size?: 'xs' | 'sm';
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  const pad = size === 'xs' ? 'px-2 py-1 text-xs' : 'px-2.5 py-1.5 text-xs';

  return (
    <button
      type="button"
      onClick={handleCopy}
      disabled={!text}
      className={`inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-40 cursor-pointer transition-colors ${pad} ${className}`}
    >
      {copied ? <Check className="w-3.5 h-3.5 text-[var(--success)]" /> : <Copy className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
      <span>{copied ? t('copied') : (label ?? t('copy'))}</span>
    </button>
  );
}
