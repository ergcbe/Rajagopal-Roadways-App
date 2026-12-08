import React, { useMemo, useState } from 'react';
import { Search, Printer, ArrowRight, CheckCircle2 } from 'lucide-react';
import { Waybill, WaybillStatus } from '../types';
import { formatINR } from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';

interface TrackLrViewProps {
  waybills: Waybill[];
  onOpenReceipt: (waybill: Waybill) => void;
  onUpdateStatus: (id: string, status: WaybillStatus) => void;
}

const STATUS_FILTERS: ('All' | WaybillStatus)[] = [
  'All',
  'Booked & Manifested',
  'Received At CMR',
  'Connecting Transit',
  'Connecting Mysuru',
  'Delivered',
];

export const TrackLrView: React.FC<TrackLrViewProps> = ({
  waybills,
  onOpenReceipt,
  onUpdateStatus,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | WaybillStatus>('All');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return waybills.filter((wb) => {
      const matchesStatus = statusFilter === 'All' || wb.status === statusFilter;
      if (!matchesStatus) return false;
      if (!q) return true;
      return (
        wb.lrNumber.toLowerCase().includes(q) ||
        wb.lrCode.toLowerCase().includes(q) ||
        wb.senderName.toLowerCase().includes(q) ||
        wb.receiverName.toLowerCase().includes(q) ||
        wb.destinationCity.toLowerCase().includes(q)
      );
    });
  }, [waybills, query, statusFilter]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-4 pb-24">
      <div>
        <h1 className="text-xl font-bold text-primary">{t('trackLrTitle')}</h1>
        <p className="text-xs text-on-surface-variant">{t('trackLrSub')}</p>
      </div>

      {/* Search Bar */}
      <div className="flex min-h-[52px] items-center gap-2 rounded-xl border border-outline-variant/60 bg-white px-3.5 shadow-sm focus-within:border-primary">
        <Search className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <input
          type="search"
          aria-label={t('searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('searchPlaceholder')}
          className="w-full bg-transparent text-sm font-medium text-on-surface focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="min-h-[36px] rounded-lg bg-surface-container px-2.5 text-xs font-bold text-primary"
          >
            {t('clear')}
          </button>
        )}
      </div>

      {/* Filter Chips */}
      <div role="group" aria-label="Filter waybills by status" className="flex gap-1.5 overflow-x-auto pb-1">
        {STATUS_FILTERS.map((st) => {
          const active = statusFilter === st;
          return (
            <button
              key={st}
              type="button"
              aria-pressed={active}
              onClick={() => setStatusFilter(st)}
              className={`min-h-[40px] shrink-0 rounded-full px-3.5 text-xs font-bold transition-colors ${
                active
                  ? 'bg-primary text-white'
                  : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
              }`}
            >
              {st}
            </button>
          );
        })}
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-outline-variant/40 bg-white p-8 text-center">
          <p className="text-sm font-bold text-on-surface">No matching LR records found</p>
          <p className="mt-1 text-xs text-on-surface-variant">
            Try searching by 5-digit LR number (e.g. 40892) or clear filters.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((wb) => (
            <div
              key={wb.id}
              className="flex flex-col gap-2.5 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-base font-extrabold text-primary tabular-nums">
                    {wb.lrCode}
                  </span>
                  <span className="rounded-full bg-surface-container px-2.5 py-0.5 text-[11px] font-bold text-primary">
                    {wb.status}
                  </span>
                </div>
                <span className="text-sm font-extrabold text-on-surface tabular-nums">
                  ₹{formatINR(wb.totalFreight)} (
                  {wb.paymentType === 'paid'
                    ? 'Paid'
                    : wb.paymentType === 'to-pay'
                      ? 'To-Pay'
                      : 'Account'}
                  )
                </span>
              </div>

              <div className="flex items-center gap-2 text-xs font-semibold text-on-surface">
                <span>Coimbatore</span>
                <ArrowRight className="h-3.5 w-3.5 text-secondary" />
                <span className="text-primary">{wb.destinationCity}</span>
                <span className="text-outline-variant">•</span>
                <span className="tabular-nums text-on-surface-variant">
                  {wb.totalPackages} Pkgs ({wb.totalWeightKg} kg)
                </span>
              </div>

              <div className="grid grid-cols-1 gap-1.5 rounded-lg bg-surface-container-low p-2.5 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-on-surface-variant">From: </span>
                  <span className="font-bold">{wb.senderName}</span>
                </div>
                <div>
                  <span className="text-on-surface-variant">To: </span>
                  <span className="font-bold">{wb.receiverName}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => onOpenReceipt(wb)}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-surface-container px-3 text-xs font-bold text-primary hover:bg-surface-container-high"
                >
                  <Printer className="h-4 w-4" />
                  {t('viewPrintLr')}
                </button>

                {wb.status !== 'Delivered' && (
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(wb.id, 'Delivered')}
                    className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-bold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {t('markDelivered')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
