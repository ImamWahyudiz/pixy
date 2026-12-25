import { Suspense, useEffect, useState } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { ToolLayout } from './components/ToolLayout';
import { ThemeProvider } from './context/ThemeContext';
import { WorkbenchProvider, useWorkbench } from './context/WorkbenchContext';
import { I18nProvider, useI18n } from './i18n/context';
import { CliPage } from './pages/CliPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { getToolById } from './registry/tools';

const SITE_ORIGIN = 'https://pixy.imamwahyudiz.my.id';

function normalizePath(raw: string): string {
  const clean = raw.replace(/^#/, '').replace(/\/+$/, '') || '/';
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function getInitialRoute(): string {
  const h = window.location.hash;
  if (h.startsWith('#/tools/') || h === '#/cli') {
    const clean = normalizePath(h.slice(1));
    window.history.replaceState(null, '', clean);
    return clean;
  }
  return normalizePath(window.location.pathname);
}

function upsertMeta(selector: string, attrName: string, attrValue: string, content: string) {
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function AppInner() {
  const [route, setRoute] = useState<string>(getInitialRoute);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { recordRecent } = useWorkbench();
  const { lang, t } = useI18n();

  const navigate = (path: string) => {
    const next = normalizePath(path);
    if (window.location.pathname !== next) {
      window.history.pushState(null, '', next);
    }
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  useEffect(() => {
    const onPopState = () => setRoute(normalizePath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toolMatch = /^\/tools\/([^/?]+)/.exec(route);
  const activeTool = toolMatch ? getToolById(toolMatch[1]) : undefined;
  const notFound = !activeTool && route !== '/' && route !== '/index.html' && route !== '/cli';

  useEffect(() => {
    if (activeTool) {
      recordRecent(activeTool.id);
    }
  }, [activeTool?.id, recordRecent]);

  // Dynamic SEO head tags per route & language
  useEffect(() => {
    document.documentElement.lang = lang;

    let title = 'Pixy — Fast Local Tools in Your Browser';
    let desc =
      'Fast, private, zero-backend developer and everyday utilities running 100% locally in your browser. QR code, image compression, PDF merge/split, WCAG color contrast, JSON/YAML converter, and more.';
    let canonicalPath = '/';

    if (route === '/cli') {
      title =
        lang === 'id'
          ? 'Pixy CLI & Tool AI Agent — Pixy'
          : 'Pixy CLI & AI Agent Tools — Pixy';
      desc =
        'Run Pixy locally via CLI or MCP server for FFmpeg video, Tesseract OCR, PDF rendering, and port management.';
      canonicalPath = '/cli';
    } else if (activeTool) {
      title = `${activeTool.name[lang]} — Pixy`;
      desc = activeTool.description[lang];
      canonicalPath = `/tools/${activeTool.id}`;
    } else if (notFound) {
      title = `${t('notFoundTitle')} — Pixy`;
    }

    const canonicalUrl = `${SITE_ORIGIN}${canonicalPath}`;
    document.title = title;
    upsertMeta('meta[name="title"]', 'name', 'title', title);
    upsertMeta('meta[name="description"]', 'name', 'description', desc);
    upsertMeta('meta[property="og:title"]', 'property', 'og:title', title);
    upsertMeta('meta[property="og:description"]', 'property', 'og:description', desc);
    upsertMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
    upsertMeta('meta[name="twitter:title"]', 'name', 'twitter:title', title);
    upsertMeta('meta[name="twitter:description"]', 'name', 'twitter:description', desc);

    let canonicalEl = document.head.querySelector('link[rel="canonical"]');
    if (!canonicalEl) {
      canonicalEl = document.createElement('link');
      canonicalEl.setAttribute('rel', 'canonical');
      document.head.appendChild(canonicalEl);
    }
    canonicalEl.setAttribute('href', canonicalUrl);
  }, [route, activeTool, notFound, lang, t]);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <Header route={route} onNavigate={navigate} onOpenPalette={() => setPaletteOpen(true)} />

      {route === '/cli' ? (
        <CliPage onNavigate={navigate} />
      ) : activeTool ? (
        <ToolLayout tool={activeTool} onNavigate={navigate}>
          <ErrorBoundary key={activeTool.id} title={t('toolFailed')} retryLabel={t('reload')}>
            <Suspense
              fallback={
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
                  Loading...
                </div>
              }
            >
              <activeTool.component />
            </Suspense>
          </ErrorBoundary>
        </ToolLayout>
      ) : notFound ? (
        <NotFoundPage route={route} onNavigate={navigate} />
      ) : (
        <HomePage onNavigate={navigate} />
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTool={(id) => navigate(`/tools/${id}`)}
      />
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <WorkbenchProvider>
          <AppInner />
        </WorkbenchProvider>
      </I18nProvider>
    </ThemeProvider>
  );
}
