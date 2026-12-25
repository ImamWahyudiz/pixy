import { ArrowRight, Search, Sparkles, Terminal, Upload, X } from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { Link } from '../components/Link';
import { ToolIcon } from '../components/ToolIcon';
import { useWorkbench } from '../context/WorkbenchContext';
import { useI18n } from '../i18n/context';
import { detectSmartInput, HandoffPayload } from '../lib/smart-detect';
import { TOOLS, ToolCategory, ToolDef, getToolById } from '../registry/tools';

export function HomePage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const { lang, t } = useI18n();
  const { recentToolIds, setHandoff } = useWorkbench();
  const [query, setQuery] = useState('');
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [category, setCategory] = useState<'all' | ToolCategory>('all');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const openWithPayload = (toolId: string, payload?: HandoffPayload) => {
    if (payload) setHandoff(payload);
    onNavigate(`/tools/${toolId}`);
  };

  const smartSuggestions = useMemo(
    () => detectSmartInput({ text: query, files: droppedFiles }),
    [query, droppedFiles]
  );

  const recentTools = useMemo(
    () => recentToolIds.map((id) => getToolById(id)).filter((x): x is ToolDef => Boolean(x)),
    [recentToolIds]
  );

  const featuredTools = useMemo(() => TOOLS.filter((tool) => tool.featured), []);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TOOLS.filter((tool) => {
      if (category !== 'all' && tool.category !== category) return false;
      if (!q) return true;
      const hay = `${tool.name.en} ${tool.name.id} ${tool.description.en} ${tool.description.id} ${tool.keywords.join(' ')}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [query, category]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const list = Array.from(e.dataTransfer.files);
    if (list.length > 0) setDroppedFiles(list);
  };

  const categories: { id: 'all' | ToolCategory; label: string }[] = [
    { id: 'all', label: t('catAll') },
    { id: 'dev-quick', label: t('catDevQuick') },
    { id: 'image', label: t('catImage') },
    { id: 'pdf-docs', label: t('catPdfDocs') },
    { id: 'data-text', label: t('catDataText') },
    { id: 'time', label: t('catTime') },
  ];

  const isSearching = query.trim().length > 0 || droppedFiles.length > 0;

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col gap-9">
      {/* Hero + Smart Paste/Drop */}
      <section className="max-w-3xl mx-auto w-full text-center flex flex-col items-center gap-3">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text)]">
          {t('heroTitle')}
        </h1>
        <p className="text-sm text-[var(--text-muted)] max-w-xl">{t('heroSubtitle')}</p>

        {/* Smart Search + Paste + Drop bar */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`w-full mt-2 rounded-xl border transition-all bg-[var(--surface)] shadow-xs ${
            dragging
              ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/25'
              : 'border-[var(--border-strong)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/20'
          }`}
        >
          <div className="flex items-center gap-2.5 px-3.5 h-12">
            <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchPlaceholder')}
              className="flex-1 bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-muted)]"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDroppedFiles([]);
                }}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
                title={t('clearInput')}
                aria-label={t('clearInput')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label={t('dropHintMulti')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">File</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                if (list.length > 0) setDroppedFiles(list);
                e.target.value = '';
              }}
            />
          </div>

          {droppedFiles.length > 0 && smartSuggestions.length === 0 && (
            <p role="status" className="px-3.5 py-2.5 border-t border-[var(--border)] text-left text-xs text-[var(--text-muted)]">
              {t('noFileAction')} {droppedFiles.map((f) => f.name).join(', ')}
            </p>
          )}

          {smartSuggestions.length > 0 && (
            <div className="px-3.5 py-2.5 border-t border-[var(--border)] bg-[var(--accent-soft)]/50 text-left flex flex-col gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--accent-text)]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t('smartDetected')}</span>
                {droppedFiles.length > 0 && (
                  <span className="text-[var(--text-muted)] font-normal">
                    ({droppedFiles.map((f) => f.name).join(', ')})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {smartSuggestions.map((s) => (
                  <button
                    key={`${s.toolId}-${s.label.en}`}
                    type="button"
                    onClick={() => openWithPayload(s.toolId, s.payload)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--surface)] text-xs font-medium text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
                  >
                    <span>{s.label[lang]}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--accent)]" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Recent Tools */}
      {!isSearching && recentTools.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t('recent')}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {recentTools.map((tool) => (
              <Link
                key={tool.id}
                to={`/tools/${tool.id}`}
                onNavigate={onNavigate}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] text-left cursor-pointer transition-colors"
              >
                <span className="w-7 h-7 rounded-lg bg-[var(--surface-subtle)] flex items-center justify-center shrink-0">
                  <ToolIcon name={tool.icon} className="w-4 h-4 text-[var(--accent)]" />
                </span>
                <span className="text-xs font-medium text-[var(--text)] truncate">{tool.name[lang]}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Top 8 Most Used */}
      {!isSearching && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--text)]">{t('mostUsed')}</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {featuredTools.map((tool) => (
              <Link
                key={tool.id}
                to={`/tools/${tool.id}`}
                onNavigate={onNavigate}
                className="group rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left hover:border-[var(--accent)] hover:shadow-sm cursor-pointer transition-all flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="w-9 h-9 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] group-hover:bg-[var(--accent-soft)] group-hover:border-[var(--accent)]/30 flex items-center justify-center transition-colors">
                    <ToolIcon name={tool.icon} className="w-4.5 h-4.5 text-[var(--accent)]" />
                  </span>
                  <ArrowRight className="w-4 h-4 text-[var(--text-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[var(--text)]">{tool.name[lang]}</div>
                  <p className="text-xs text-[var(--text-muted)] mt-1 line-clamp-2">{tool.description[lang]}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* All Tools + Category Filter */}
      <section className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[var(--text)]">{t('allTools')}</h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                aria-pressed={category === cat.id}
                onClick={() => setCategory(cat.id)}
                className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                  category === cat.id
                    ? 'bg-[var(--text)] text-[var(--bg)]'
                    : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {cat.label}
              </button>
            ))}
            <Link
              to="/cli"
              onNavigate={onNavigate}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"
            >
              <Terminal className="w-3 h-3" />
              <span>{t('cliOnlyBadge')}</span>
            </Link>
          </div>
        </div>

        {filteredTools.length === 0 ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-10 text-center text-sm text-[var(--text-muted)]">
            {t('noResults')}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredTools.map((tool) => (
              <Link
                key={tool.id}
                to={`/tools/${tool.id}`}
                onNavigate={onNavigate}
                className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-left hover:border-[var(--accent)] hover:bg-[var(--surface-hover)]/40 cursor-pointer transition-colors"
              >
                <span className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] flex items-center justify-center shrink-0 mt-0.5">
                  <ToolIcon name={tool.icon} className="w-4 h-4 text-[var(--accent)]" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[var(--text)]">{tool.name[lang]}</div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 line-clamp-2">{tool.description[lang]}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
