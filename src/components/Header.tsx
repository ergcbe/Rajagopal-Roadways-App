import React from 'react';
import { Cloud, WifiOff, RefreshCw } from 'lucide-react';
import { LOCALE_OPTIONS } from '../i18n/translations';
import { useI18n } from '../i18n/I18nContext';

interface HeaderProps {
  isOnline: boolean;
  queuedCount: number;
  onToggleOnline: () => void;
  onSyncQueued: () => void;
  onGoHome: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  isOnline,
  queuedCount,
  onToggleOnline,
  onSyncQueued,
  onGoHome,
}) => {
  const { locale, setLocale, t } = useI18n();

  return (
    <header className="no-print sticky top-0 z-50 w-full bg-surface/95 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.05)]">
      <div className="mx-auto flex w-full max-w-5xl flex-col px-4 pt-2.5 pb-0">
        <div className="flex items-center justify-between gap-2 pb-2.5">
          <button
            type="button"
            onClick={onGoHome}
            aria-label={`${t('brandName')} — ${t('navDashboard')}`}
            className="flex min-h-[48px] min-w-0 items-center gap-2 text-left focus:outline-none sm:gap-2.5"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-secondary bg-primary shadow-sm sm:h-9 sm:w-9">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
                className="h-4 w-4 sm:h-5 sm:w-5"
              >
                <path
                  d="M1 3h15v13H1V3zm15 5h4l3 3v5h-7V8z"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
                <circle cx="5.5" cy="18.5" r="2.5" fill="#FFD9DE" />
                <circle cx="18.5" cy="18.5" r="2.5" fill="#FFD9DE" />
              </svg>
            </div>
            <div className="flex min-w-0 flex-col">
              <span className="whitespace-nowrap text-[13px] font-extrabold tracking-tight text-primary leading-tight sm:text-[15px]">
                {t('brandName')}
              </span>
              <div className="mt-0.5 flex min-w-0 flex-nowrap items-center gap-1 whitespace-nowrap sm:gap-1.5">
                <span className="whitespace-nowrap text-[9.5px] font-bold tracking-normal text-secondary sm:text-[11px] sm:tracking-wider">
                  {t('tagline')}
                </span>
                <span className="shrink-0 text-[9px] text-outline-variant sm:text-[10px]">•</span>
                <span className="shrink-0 rounded bg-surface-container px-1 py-0.5 text-[9px] font-bold text-on-surface-variant sm:px-1.5 sm:text-[10px]">
                  {t('hubBadge')}
                </span>
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onToggleOnline}
              aria-pressed={!isOnline}
              title="Click to simulate Online / Offline depot network state"
              className={`flex min-h-[32px] items-center gap-1 rounded-full px-1.5 py-1 text-[9.5px] font-bold tracking-normal transition-colors sm:min-h-[36px] sm:gap-1.5 sm:px-2.5 sm:text-[11px] sm:tracking-wider ${
                isOnline
                  ? 'bg-surface-container-high text-primary hover:bg-surface-container-highest'
                  : 'bg-[#fef3c7] text-[#92400e] ring-1 ring-[#f59e0b]/40'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isOnline ? 'bg-emerald-600 animate-pulse' : 'bg-[#d97706]'
                }`}
              />
              <span>{isOnline ? t('online') : t('offline')}</span>
            </button>

            <div className="relative flex items-center justify-center">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-container text-xs font-bold text-on-primary shadow-sm">
                RR
              </div>
              <span className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-secondary text-[8px] font-bold text-on-secondary ring-1 ring-surface">
                S
              </span>
            </div>
          </div>
        </div>
        <div className="h-[2px] w-full rounded-full bg-secondary-container opacity-90" />
      </div>

      {/* Network & Language Micro-ribbon */}
      {!isOnline ? (
        <div className="w-full bg-[#d97706] text-white">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-1.5 px-4 py-1 text-[11px] font-bold">
            <div className="flex items-center gap-1.5">
              <WifiOff className="h-3.5 w-3.5 shrink-0" />
              <span>
                {t('workingOffline')} — {queuedCount} {t('queuedForSync')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleOnline}
                className="rounded bg-white/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider hover:bg-white/30"
              >
                {t('reconnect')}
              </button>
              <div
                role="group"
                aria-label={t('langSwitchLabel')}
                className="flex items-center rounded-full bg-black/20 p-0.5"
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-pressed={locale === opt.code}
                    onClick={() => setLocale(opt.code)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      locale === opt.code
                        ? 'bg-white text-[#92400e]'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : queuedCount > 0 ? (
        <div className="w-full bg-primary-container text-white">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-1.5 px-4 py-1 text-[11px] font-bold">
            <div className="flex items-center gap-1.5">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              <span>
                {queuedCount} {t('readyToSync')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSyncQueued}
                className="rounded bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary"
              >
                {t('syncNow')}
              </button>
              <div
                role="group"
                aria-label={t('langSwitchLabel')}
                className="flex items-center rounded-full bg-black/20 p-0.5"
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    aria-pressed={locale === opt.code}
                    onClick={() => setLocale(opt.code)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      locale === opt.code
                        ? 'bg-white text-primary'
                        : 'text-white/90 hover:text-white'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="w-full bg-surface-container-high/80">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-1 text-[11px] font-semibold text-primary">
            <div className="flex min-w-0 items-center gap-1.5">
              <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span className="truncate">{t('connectedCached')}</span>
            </div>
            <div
              role="group"
              aria-label={t('langSwitchLabel')}
              className="flex shrink-0 items-center rounded-full bg-surface-container p-0.5 ring-1 ring-outline-variant/40"
            >
              {LOCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  aria-pressed={locale === opt.code}
                  onClick={() => setLocale(opt.code)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                    locale === opt.code
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-on-surface-variant hover:text-primary'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
