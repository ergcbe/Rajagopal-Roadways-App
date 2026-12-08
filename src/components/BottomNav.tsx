import React from 'react';
import { LayoutDashboard, PlusSquare, Search, Truck, ReceiptText } from 'lucide-react';
import { TabId } from '../types';
import { useI18n } from '../i18n/I18nContext';
import { TranslationKey } from '../i18n/translations';

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  exceptionCount?: number;
}

const NAV_ITEMS: {
  id: TabId;
  labelKey: TranslationKey;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'dashboard', labelKey: 'navDashboard', icon: LayoutDashboard },
  { id: 'new-booking', labelKey: 'navNewBooking', icon: PlusSquare },
  { id: 'track-lr', labelKey: 'navTrackLr', icon: Search },
  { id: 'trips', labelKey: 'navTrips', icon: Truck },
  { id: 'accounts', labelKey: 'navAccounts', icon: ReceiptText },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  exceptionCount = 0,
}) => {
  const { t } = useI18n();

  return (
    <nav
      aria-label="Primary Navigation"
      className="no-print fixed bottom-0 left-0 right-0 z-50 border-t border-outline-variant/40 bg-surface/95 backdrop-blur-xl shadow-[0_-2px_12px_rgba(0,0,0,0.06)]"
    >
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-around px-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className="relative flex h-full min-w-[60px] flex-1 flex-col items-center justify-center gap-0.5 py-1 focus:outline-none"
            >
              <div
                className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                  active
                    ? 'bg-primary-container text-on-primary shadow-sm'
                    : 'text-on-surface-variant hover:bg-surface-container'
                }`}
              >
                <Icon className="h-[19px] w-[19px]" />
              </div>
              <span
                className={`max-w-full truncate px-0.5 text-[9.5px] leading-tight tracking-normal sm:text-[11px] sm:tracking-wide ${
                  active ? 'font-bold text-primary' : 'font-semibold text-on-surface-variant'
                }`}
              >
                {t(item.labelKey)}
              </span>
              {item.id === 'dashboard' && exceptionCount > 0 && (
                <span className="absolute right-[22%] top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-secondary px-1 text-[9px] font-bold text-white">
                  {exceptionCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
};
