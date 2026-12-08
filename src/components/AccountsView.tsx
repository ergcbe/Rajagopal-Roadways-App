import React, { useState } from 'react';
import {
  Wallet,
  CheckCircle2,
  FileSpreadsheet,
  Calculator,
  Download,
  FileDown,
} from 'lucide-react';
import { TripUnit, Waybill } from '../types';
import { formatINR } from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';
import {
  computeShiftTotals,
  downloadDailyClosingCsv,
  exportDailyClosingPdf,
} from '../utils/dailyClosing';

interface AccountsViewProps {
  waybills: Waybill[];
  trips: TripUnit[];
  onAcknowledgeHandover: (tripId: string) => void;
  onNotify: (msg: string) => void;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  waybills,
  trips,
  onAcknowledgeHandover,
  onNotify,
}) => {
  const { t } = useI18n();
  const [closingSubmitted, setClosingSubmitted] = useState(false);

  const {
    totalLRs,
    paidCash,
    paidUpi,
    toPayTotal,
    accountTotal,
    grandTotal,
    pendingDriverCash,
  } = computeShiftTotals(waybills, trips);

  const handleExportCsv = () => {
    downloadDailyClosingCsv({ waybills, trips, closingSubmitted });
    onNotify(t('csvExportedToast'));
  };

  const handleExportPdf = () => {
    exportDailyClosingPdf({ waybills, trips, closingSubmitted });
    onNotify(t('pdfExportedToast'));
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-4 pb-24">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-primary">{t('accountsClosingTitle')}</h1>
          <p className="text-xs text-on-surface-variant">{t('accountsClosingSub')}</p>
        </div>
        <span className="rounded-full bg-surface-container px-2.5 py-1 text-xs font-bold text-primary tabular-nums">
          {totalLRs} {t('kpiLrsUnit')}
        </span>
      </div>

      {/* Shift Totals Card */}
      <section className="rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="text-base font-bold text-on-surface">
              {t('consolidatedShiftLedger')}
            </h2>
          </div>
          <span className="text-xl font-extrabold text-primary tabular-nums">
            ₹{formatINR(grandTotal)}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-lg bg-surface-container-low p-3">
            <p className="text-[11px] font-bold text-primary">{t('counterCash')}</p>
            <p className="mt-0.5 text-lg font-extrabold text-on-surface tabular-nums">
              ₹{formatINR(paidCash)}
            </p>
          </div>
          <div className="rounded-lg bg-surface-container-low p-3">
            <p className="text-[11px] font-bold text-primary">{t('upiLabel')}</p>
            <p className="mt-0.5 text-lg font-extrabold text-on-surface tabular-nums">
              ₹{formatINR(paidUpi)}
            </p>
          </div>
          <div className="rounded-lg bg-surface-container-low p-3">
            <p className="text-[11px] font-bold text-secondary">{t('toPayDue')}</p>
            <p className="mt-0.5 text-lg font-extrabold text-on-surface tabular-nums">
              ₹{formatINR(toPayTotal)}
            </p>
          </div>
          <div className="rounded-lg bg-surface-container-low p-3">
            <p className="text-[11px] font-bold text-on-surface-variant">{t('creditAccounts')}</p>
            <p className="mt-0.5 text-lg font-extrabold text-on-surface tabular-nums">
              ₹{formatINR(accountTotal)}
            </p>
          </div>
        </div>
      </section>

      {/* Driver Cash Reconciliation */}
      <section className="rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calculator className="h-5 w-5 text-secondary" aria-hidden="true" />
            <h2 className="text-base font-bold text-on-surface">
              {t('driverCashReconciliation')}
            </h2>
          </div>
          <span className="text-sm font-extrabold text-secondary tabular-nums">
            {t('pendingLabel')}: ₹{formatINR(pendingDriverCash)}
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2">
          {trips.map((trip) => (
            <div
              key={trip.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-surface-container-low p-3"
            >
              <div>
                <p className="text-sm font-bold text-on-surface tabular-nums">
                  {trip.plate} — {trip.driver}
                </p>
                <p className="text-xs text-on-surface-variant tabular-nums">
                  Collected To-Pay Freight: ₹{formatINR(trip.cashToReconcile)}
                </p>
              </div>
              {trip.reconciled ? (
                <span className="inline-flex min-h-[44px] items-center gap-1 px-2 text-xs font-bold text-emerald-700">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  {t('settled')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onAcknowledgeHandover(trip.id)}
                  className="min-h-[44px] rounded-lg bg-primary px-3.5 text-xs font-bold text-white hover:bg-primary-container"
                >
                  {t('reconcileCash')}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Daily Closing Action & Exports */}
      <section className="flex flex-col justify-between gap-3 rounded-xl bg-primary p-4 text-white lg:flex-row lg:items-center">
        <div className="flex items-center gap-3">
          <FileSpreadsheet className="h-6 w-6 shrink-0 text-secondary-fixed" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-bold">{t('dailyClosingManifest')}</h3>
            <p className="text-xs text-primary-fixed">
              {closingSubmitted ? t('closingSubmittedMsg') : t('closingPendingMsg')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-xs font-bold text-white ring-1 ring-white/30 transition-colors hover:bg-white/25"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{t('exportCsv')}</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-white/15 px-3.5 text-xs font-bold text-white ring-1 ring-white/30 transition-colors hover:bg-white/25"
          >
            <FileDown className="h-4 w-4" aria-hidden="true" />
            <span>{t('exportPdf')}</span>
          </button>

          <button
            type="button"
            disabled={closingSubmitted}
            onClick={() => {
              setClosingSubmitted(true);
              onNotify('Daily Closing Manifest submitted to Coimbatore Head Office.');
            }}
            className={`min-h-[48px] shrink-0 rounded-xl px-4 text-xs font-bold transition-colors ${
              closingSubmitted
                ? 'bg-emerald-500 text-white'
                : 'bg-white text-primary hover:bg-surface-container'
            }`}
          >
            {closingSubmitted ? t('closingSubmittedBtn') : t('submitDailyClosing')}
          </button>
        </div>
      </section>
    </div>
  );
};
