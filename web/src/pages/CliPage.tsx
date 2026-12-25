import { ArrowLeft, Terminal } from 'lucide-react';
import { CopyButton } from '../components/CopyButton';
import { Link } from '../components/Link';
import { useI18n } from '../i18n/context';
import { CLI_ONLY_TOOLS } from '../registry/tools';

export function CliPage({ onNavigate }: { onNavigate: (hash: string) => void }) {
  const { lang, t } = useI18n();

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 flex flex-col gap-6">
      <div>
        <Link
          to="/"
          onNavigate={onNavigate}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer mb-4"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{t('backHome')}</span>
        </Link>

        <div className="flex items-center gap-2.5">
          <Terminal className="w-6 h-6 text-[var(--accent)]" />
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)]">{t('cliPageTitle')}</h1>
        </div>
        <p className="text-sm text-[var(--text-muted)] mt-1">{t('cliPageSubtitle')}</p>
      </div>

      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-[var(--text)]">{t('cliInstallTitle')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            { label: 'Global CLI (Node >= 22.12)', cmd: 'npm install -g pixy-cli' },
            { label: 'MCP Server (Claude / Cursor / Antigravity)', cmd: 'pixy mcp' },
          ].map((item) => (
            <div
              key={item.cmd}
              className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)]"
            >
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--text-muted)]">{item.label}</div>
                <code className="text-xs font-mono text-[var(--text)] block truncate mt-0.5">{item.cmd}</code>
              </div>
              <CopyButton text={item.cmd} size="xs" />
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {CLI_ONLY_TOOLS.map((item) => (
          <div
            key={item.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex flex-col justify-between gap-3"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--text)]">{item.name[lang]}</h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]">
                  {item.whyCli[lang]}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1">{item.description[lang]}</p>
            </div>
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[var(--surface-subtle)] border border-[var(--border)]">
              <code className="text-xs font-mono text-[var(--text)] truncate">{item.command}</code>
              <CopyButton text={item.command} size="xs" />
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}
