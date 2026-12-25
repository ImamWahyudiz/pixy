import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/context';
import { TOOLS } from '../registry/tools';
import { ToolIcon } from './ToolIcon';

export function CommandPalette({
  open,
  onClose,
  onSelectTool,
}: {
  open: boolean;
  onClose: () => void;
  onSelectTool: (id: string) => void;
}) {
  const { lang, t } = useI18n();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      dialogRef.current?.showModal();
    } else {
      // Closing, unlike removing the element, gives the keyboard focus back to where it was
      dialogRef.current?.close();
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return TOOLS;
    return TOOLS.filter((tool) => {
      const hay = `${tool.name.en} ${tool.name.id} ${tool.description.en} ${tool.description.id} ${tool.keywords.join(' ')}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [results]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, results]);

  return (
    <dialog
      ref={dialogRef}
      aria-label={t('paletteTitle')}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl overflow-hidden backdrop:bg-black/50"
    >
      <div>
        <div className="flex items-center gap-2.5 px-3.5 h-12 border-b border-[var(--border)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            role="combobox"
            aria-expanded
            aria-controls="palette-results"
            aria-activedescendant={results[activeIndex] && `palette-${results[activeIndex].id}`}
            aria-label={t('paletteTitle')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter' && results[activeIndex]) {
                onSelectTool(results[activeIndex].id);
                onClose();
              }
            }}
            placeholder={t('paletteTitle')}
            className="flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div id="palette-results" role="listbox" aria-label={t('allTools')} className="max-h-80 overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="py-8 text-center text-sm text-[var(--text-muted)]">{t('paletteEmpty')}</div>
          ) : (
            results.map((tool, idx) => (
              <button
                key={tool.id}
                id={`palette-${tool.id}`}
                ref={idx === activeIndex ? activeRef : undefined}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                tabIndex={-1}
                onClick={() => {
                  onSelectTool(tool.id);
                  onClose();
                }}
                onMouseMove={() => setActiveIndex(idx)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left cursor-pointer transition-colors ${
                  idx === activeIndex ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]' : 'hover:bg-[var(--surface-hover)]'
                }`}
              >
                <span className="w-7 h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] flex items-center justify-center shrink-0">
                  <ToolIcon name={tool.icon} className="w-4 h-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[var(--text)] truncate">{tool.name[lang]}</div>
                  <div className="text-xs text-[var(--text-muted)] truncate">{tool.description[lang]}</div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </dialog>
  );
}
