import { Link } from '../components/Link';
import { useI18n } from '../i18n/context';

export function NotFoundPage({ route, onNavigate }: { route: string; onNavigate: (path: string) => void }) {
  const { t } = useI18n();
  return (
    <main className="max-w-xl mx-auto px-4 py-20 text-center flex flex-col items-center gap-3">
      <h1 className="text-2xl font-bold tracking-tight">{t('notFoundTitle')}</h1>
      <p className="text-sm text-[var(--text-muted)]">
        {t('notFoundText')} <code className="break-all">{route}</code>
      </p>
      <Link
        to="/"
        onNavigate={onNavigate}
        className="mt-2 px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)]"
      >
        {t('backHome')}
      </Link>
    </main>
  );
}
