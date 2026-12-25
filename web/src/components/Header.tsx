import { Github, Moon, Search, Sun, Terminal } from 'lucide-react';
import { Link } from './Link';
import { useTheme } from '../context/ThemeContext';
import { useI18n } from '../i18n/context';

export function Header({
  route,
  onNavigate,
  onOpenPalette,
}: {
  route: string;
  onNavigate: (hash: string) => void;
  onOpenPalette: () => void;
}) {
  const { lang, setLang, t } = useI18n();
  const { resolved, toggle } = useTheme();

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur-md">
      <div className="max-w-7xl mx-auto h-full px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            onNavigate={onNavigate}
            className="flex items-center font-semibold text-base tracking-tight text-[var(--text)] cursor-pointer hover:opacity-80"
          >
            <span>Pixy</span>
          </Link>
          <span className="hidden md:inline-block text-xs text-[var(--text-muted)] border-l border-[var(--border)] pl-3">
            {t('brandTagline')}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenPalette}
            className="flex items-center gap-2 h-8 px-2.5 sm:px-3 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
            title="Ctrl+K"
            aria-label={t('searchButton')}
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('searchButton')}</span>
            <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono rounded border border-[var(--border)] bg-[var(--surface)]">
              Ctrl K
            </kbd>
          </button>

          <Link
            aria-label={t('cliNav')}
            to="/cli"
            onNavigate={onNavigate}
            className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
              route === '/cli'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('cliNav')}</span>
          </Link>

          {/* Language Toggle right next to Theme Toggle */}
          <div
            className="flex items-center h-8 p-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] text-xs font-medium"
            role="group"
            aria-label={t('language')}
          >
            <button
              type="button"
              aria-pressed={lang === 'en'}
              onClick={() => setLang('en')}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                lang === 'en'
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              aria-pressed={lang === 'id'}
              onClick={() => setLang('id')}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                lang === 'id'
                  ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              ID
            </button>
          </div>

          <button
            type="button"
            onClick={toggle}
            aria-label={t('themeToggle')}
            className="flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
            title={resolved === 'dark' ? t('themeLight') : t('themeDark')}
          >
            {resolved === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <a
            href="https://github.com/ImamWahyudiz/pixy"
            target="_blank"
            rel="noreferrer"
            aria-label="GitHub"
            className="hidden sm:flex items-center justify-center w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--surface-hover)] transition-colors"
          >
            <Github className="w-4 h-4" />
          </a>
        </div>
      </div>
    </header>
  );
}
