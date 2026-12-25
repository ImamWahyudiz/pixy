import { ArrowLeft, Menu, PanelLeftClose, PanelLeftOpen, Terminal, X } from 'lucide-react';
import React, { useState } from 'react';
import { useI18n } from '../i18n/context';
import { TOOLS, ToolCategory, ToolDef } from '../registry/tools';
import { CopyButton } from './CopyButton';
import { Link } from './Link';
import { ToolIcon } from './ToolIcon';

const CATEGORY_ORDER: ToolCategory[] = ['dev-quick', 'image', 'pdf-docs', 'data-text', 'time'];

export function ToolLayout({
  tool,
  onNavigate,
  children,
}: {
  tool: ToolDef;
  onNavigate: (hash: string) => void;
  children: React.ReactNode;
}) {
  const { lang, t } = useI18n();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  const openFromMenu = (path: string) => {
    onNavigate(path);
    setMobileOpen(false);
  };

  const catLabel = (cat: ToolCategory) => {
    switch (cat) {
      case 'image':
        return t('catImage');
      case 'pdf-docs':
        return t('catPdfDocs');
      case 'data-text':
        return t('catDataText');
      case 'dev-quick':
        return t('catDevQuick');
      case 'time':
        return t('catTime');
    }
  };

  const sidebarContent = (
    <div className="flex flex-col gap-4 py-3 px-2.5">
      <Link
        to="/"
        onNavigate={openFromMenu}
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>{t('backHome')}</span>
      </Link>

      <div>
        <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          {t('mostUsed')}
        </div>
        <div className="flex flex-col gap-0.5">
          {TOOLS.filter((item) => item.featured).map((item) => (
            <Link
              key={item.id}
              to={`/tools/${item.id}`}
              onNavigate={openFromMenu}
              aria-current={item.id === tool.id ? 'page' : undefined}
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer transition-colors ${
                item.id === tool.id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                  : 'text-[var(--text)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              <ToolIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.name[lang]}</span>
            </Link>
          ))}
        </div>
      </div>

      {CATEGORY_ORDER.map((cat) => {
        const items = TOOLS.filter((item) => item.category === cat && !item.featured);
        if (items.length === 0) return null;
        return (
          <div key={cat}>
            <div className="px-2.5 mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {catLabel(cat)}
            </div>
            <div className="flex flex-col gap-0.5">
              {items.map((item) => (
                <Link
                  key={item.id}
                  to={`/tools/${item.id}`}
                  onNavigate={openFromMenu}
                  aria-current={item.id === tool.id ? 'page' : undefined}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left cursor-pointer transition-colors ${
                    item.id === tool.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                      : 'text-[var(--text)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <ToolIcon name={item.icon} className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.name[lang]}</span>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto flex min-h-[calc(100vh-3.5rem)]">
      {/* Desktop collapsible sidebar */}
      {sidebarOpen && (
        <aside className="hidden lg:block w-60 shrink-0 border-r border-[var(--border)] bg-[var(--surface)]/50 overflow-y-auto max-h-[calc(100vh-3.5rem)] sticky top-14">
          {sidebarContent}
        </aside>
      )}

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden bg-black/50" onClick={() => setMobileOpen(false)}>
          <aside
            className="w-68 max-w-[85vw] h-full bg-[var(--surface)] border-r border-[var(--border)] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-3 h-12 border-b border-[var(--border)]">
              <span className="text-sm font-semibold">Pixy Tools</span>
              <button type="button" onClick={() => setMobileOpen(false)} aria-label={t('close')} className="p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            {sidebarContent}
          </aside>
        </div>
      )}

      <main className="flex-1 min-w-0 px-4 sm:px-6 py-5 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={t('toggleSidebar')}
              aria-label={t('toggleSidebar')}
              aria-expanded={sidebarOpen}
              className="hidden lg:flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer mt-0.5"
            >
              {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label={t('openMenu')}
              className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] cursor-pointer mt-0.5"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <ToolIcon name={tool.icon} className="w-5 h-5 text-[var(--accent)]" />
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[var(--text)]">
                  {tool.name[lang]}
                </h1>
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">{tool.description[lang]}</p>
            </div>
          </div>

          {tool.cliEquivalent && (
            <div className="flex items-center gap-2 max-w-full px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs">
              <Terminal className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
              <span className="text-[var(--text-muted)] hidden sm:inline">{t('cliEquivalent')}:</span>
              <code className="font-mono text-[var(--text)] min-w-0 max-w-[260px] truncate">{tool.cliEquivalent}</code>
              <CopyButton text={tool.cliEquivalent} size="xs" />
            </div>
          )}
        </div>

        <div className="flex-1">{children}</div>
      </main>
    </div>
  );
}
