import React, { useId, useRef, useState } from 'react';
import {
  Route,
  Calendar,
  Truck,
  ClipboardList,
  Package,
  AlertTriangle,
  TrendingUp,
  Share2,
  Wallet,
  PlusCircle,
  CheckSquare,
  FileSpreadsheet,
  Calculator,
  CheckCircle2,
  X,
} from 'lucide-react';
import {
  DepotNode,
  LogisticsException,
  TabId,
  TripUnit,
  Waybill,
} from '../types';
import { BASELINE_SHIFT, INITIAL_WAYBILLS, formatINR } from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

interface DashboardViewProps {
  waybills: Waybill[];
  exceptions: LogisticsException[];
  depots: DepotNode[];
  trips: TripUnit[];
  onNavigate: (tab: TabId) => void;
  onSelectTripPlate: (plate: string) => void;
  onOpenReceipt: (waybill: Waybill) => void;
  onResolveException: (id: string, note: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  waybills,
  exceptions,
  depots,
  trips,
  onNavigate,
  onSelectTripPlate,
  onOpenReceipt,
  onResolveException,
}) => {
  const { t } = useI18n();
  const [activeException, setActiveException] = useState<LogisticsException | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const excTitleId = useId();
  const excTextareaId = useId();
  const excDialogRef = useRef<HTMLDivElement>(null);
  const excCloseRef = useRef<HTMLButtonElement>(null);

  useAccessibleDialog(
    Boolean(activeException),
    () => setActiveException(null),
    excDialogRef,
    excCloseRef
  );

  // Compute deltas for any bookings created in this session beyond the initial 4 seed items
  const initialIds = new Set(INITIAL_WAYBILLS.map((w) => w.id));
  const addedWaybills = waybills.filter((w) => !initialIds.has(w.id));

  let addedCartons = 0;
  let addedGunny = 0;
  let addedPoly = 0;
  let addedWoodRod = 0;
  let addedPaidCash = 0;
  let addedPaidUpi = 0;
  let addedToPay = 0;
  let addedAccount = 0;
  let addedConnecting = 0;

  for (const w of addedWaybills) {
    for (const item of w.items) {
      if (item.type === 'Carton Box') addedCartons += item.qty;
      else if (item.type === 'Gunny Bag') addedGunny += item.qty;
      else if (item.type === 'Poly Bag') addedPoly += item.qty;
      else addedWoodRod += item.qty;
    }
    if (w.paymentType === 'paid') {
      if (w.paidInstrument === 'upi') addedPaidUpi += w.totalFreight;
      else addedPaidCash += w.totalFreight;
    } else if (w.paymentType === 'to-pay') {
      addedToPay += w.totalFreight;
    } else {
      addedAccount += w.totalFreight;
    }
    if (w.destinationCode === 'CONN') {
      addedConnecting += w.totalPackages;
    }
  }

  const totalLRs = BASELINE_SHIFT.totalLRs + addedWaybills.length;
  const cartonCount = BASELINE_SHIFT.cartonCount + addedCartons;
  const gunnyCount = BASELINE_SHIFT.gunnyCount + addedGunny;
  const polyCount = BASELINE_SHIFT.polyCount + addedPoly;
  const woodRodCount = BASELINE_SHIFT.woodRodCount + addedWoodRod;
  const totalPackages = cartonCount + gunnyCount + polyCount + woodRodCount;

  const paidCash = BASELINE_SHIFT.paidCash + addedPaidCash;
  const paidUpi = BASELINE_SHIFT.paidUpi + addedPaidUpi;
  const paidTotal = paidCash + paidUpi;
  const toPayTotal = BASELINE_SHIFT.toPayTotal + addedToPay;
  const accountTotal = BASELINE_SHIFT.accountTotal + addedAccount;
  const totalRevenue = paidTotal + toPayTotal + accountTotal;

  const paidPct = totalRevenue > 0 ? (paidTotal / totalRevenue) * 100 : 55;
  const toPayPct = totalRevenue > 0 ? (toPayTotal / totalRevenue) * 100 : 34;
  const accountPct = Math.max(0, 100 - paidPct - toPayPct);

  const connectingTotal = BASELINE_SHIFT.connectingTotal + addedConnecting;
  const inConnectingTransit = BASELINE_SHIFT.inConnectingTransit + addedConnecting;

  const unresolvedExceptions = exceptions.filter((e) => !e.resolved);

  const openExceptionModal = (exc: LogisticsException) => {
    setActiveException(exc);
    if (exc.actionLabel === 'Hold') {
      setResolutionNote('Held at Nanjangud Depot — SMS notification sent to consignee.');
    } else if (exc.actionLabel === 'Retry') {
      setResolutionNote('Thalavadi checkpost stamp verified — cleared for onward dispatch.');
    } else {
      setResolutionNote('₹25 shortage adjusted against driver batta voucher.');
    }
  };

  const handleConfirmException = () => {
    if (!activeException) return;
    onResolveException(activeException.id, resolutionNote.trim() || 'Resolved by supervisor');
    setActiveException(null);
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col pb-24">
      {/* Corridor Master Hero Banner */}
      <section className="bg-primary px-4 pt-4 pb-6 text-white shadow-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-secondary-fixed">
            <Route className="h-4 w-4" />
            <span>{t('corridorMasterService')}</span>
          </div>
          <span className="rounded-full bg-primary-container px-2.5 py-0.5 text-[11px] font-bold text-on-primary-container">
            {t('monSatExpress')}
          </span>
        </div>

        <h1 className="mt-1.5 text-base font-bold leading-snug tracking-tight sm:text-xl">
          {t('mainRouteHeading')}
        </h1>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-primary-fixed/90">
          <Calendar className="h-3.5 w-3.5 shrink-0" />
          <span>{t('todayDateLabel')}</span>
          <span className="opacity-60">•</span>
          <span>{t('shiftMorning')}</span>
        </div>

        {/* Daily Fleet Deployment Card */}
        <div className="mt-4 rounded-xl bg-white p-3.5 text-on-surface shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-secondary">
                <Truck className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-bold text-primary">
                    {t('dailyFleetDeployment')}
                  </span>
                  <span className="h-2 w-2 rounded-full bg-secondary-container" />
                </div>
                <p className="text-xs text-on-surface-variant">
                  {trips.length} {t('heavyCargoUnits')}
                </p>
              </div>
            </div>
            <span className="shrink-0 rounded bg-surface-container px-2 py-1 text-[11px] font-bold tracking-wider text-primary">
              {trips.length} / {trips.length} {t('enRouteBadge')}
            </span>
          </div>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {trips.map((trip) => (
              <button
                key={trip.id}
                type="button"
                aria-label={`View trip for ${trip.plate}`}
                onClick={() => onSelectTripPlate(trip.plate)}
                className="min-h-[36px] rounded-md bg-surface-container-high px-2.5 py-1 text-[11px] font-bold tracking-wide text-on-surface tabular-nums transition-colors hover:bg-primary hover:text-white"
              >
                {trip.plate}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Content Stack */}
      <div className="-mt-2 flex flex-col gap-4 px-4">
        {/* 2x2 KPI Grid */}
        <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {/* KPI 1 */}
          <div className="flex flex-col justify-between rounded-xl border border-outline-variant/40 bg-white p-3.5 shadow-sm">
            <div className="flex items-start justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                {t('kpiTotalLr')}
              </span>
              <ClipboardList className="h-4 w-4 shrink-0 text-primary" />
            </div>
            <div className="my-2">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-extrabold text-primary tabular-nums">{totalLRs}</span>
                <span className="text-[13px] text-on-surface-variant">{t('kpiLrsUnit')}</span>
              </div>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {totalPackages} {t('kpiParcelsLoaded')}
              </p>
            </div>
            <span className="inline-flex w-fit items-center gap-1 rounded bg-surface-container px-2 py-0.5 text-[11px] font-bold text-secondary">
              <TrendingUp className="h-3 w-3" />
              {t('kpiVsYesterday')}
            </span>
          </div>

          {/* KPI 2 */}
          <div className="flex flex-col justify-between rounded-xl border border-outline-variant/40 bg-white p-3.5 shadow-sm">
            <div className="flex items-start justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                {t('kpiParcelVolume')}
              </span>
              <Package className="h-4 w-4 shrink-0 text-primary" />
            </div>
            <div className="my-2">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-extrabold text-on-surface tabular-nums">
                  {totalPackages}
                </span>
                <span className="text-[13px] text-on-surface-variant">{t('kpiPkgsUnit')}</span>
              </div>
              <p className="text-xs text-on-surface-variant tabular-nums">
                {cartonCount} Carton • {gunnyCount} Gunny
              </p>
            </div>
            <span className="inline-flex w-fit rounded bg-surface-container-low px-2 py-0.5 text-[11px] font-bold text-on-surface-variant tabular-nums">
              {polyCount} Poly • {woodRodCount} Wood/Rods
            </span>
          </div>

          {/* KPI 3 */}
          <div className="flex flex-col justify-between rounded-xl border border-outline-variant/40 bg-white p-3.5 shadow-sm">
            <div className="flex items-start justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                {t('kpiActiveTrips')}
              </span>
              <Truck className="h-4 w-4 shrink-0 text-primary" />
            </div>
            <div className="my-2">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-extrabold text-primary tabular-nums">
                  {trips.length}
                </span>
                <span className="text-[13px] text-on-surface-variant">{t('kpiActiveUnit')}</span>
              </div>
              <p className="text-xs text-on-surface-variant">{t('kpiMountainTransit')}</p>
            </div>
            <span className="inline-flex w-fit rounded bg-surface-container-low px-2 py-0.5 text-[11px] font-bold text-on-surface-variant">
              {t('kpiAtCmr')}
            </span>
          </div>

          {/* KPI 4 */}
          <div className="flex flex-col justify-between rounded-xl border border-outline-variant/40 bg-white p-3.5 shadow-sm">
            <div className="flex items-start justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                {t('kpiPendingCustody')}
              </span>
              <AlertTriangle className="h-4 w-4 shrink-0 text-secondary" />
            </div>
            <div className="my-2">
              <div className="flex items-baseline gap-1">
                <span className="text-2xl font-extrabold text-secondary tabular-nums">
                  {BASELINE_SHIFT.pendingCustody}
                </span>
                <span className="text-[13px] text-on-surface-variant">{t('kpiPkgsUnit')}</span>
              </div>
              <p className="text-xs text-on-surface-variant">{t('kpiAwaitingMys')}</p>
            </div>
            <span className="inline-flex w-fit rounded bg-secondary-fixed px-2 py-0.5 text-[11px] font-bold text-secondary">
              {t('kpiActionRequired')}
            </span>
          </div>
        </section>

        {/* Connecting Transport Hub + Freight Revenue Split (2-col on desktop) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Connecting Transport Hub */}
          <section className="flex flex-col justify-between gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-container text-white">
                  <Share2 className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-on-surface leading-snug">
                    {t('connectingHubTitle')}
                  </h2>
                  <p className="text-xs text-on-surface-variant">{t('forwardingLine')}</p>
                </div>
              </div>
              <span className="text-xl font-extrabold text-primary tabular-nums">
                {connectingTotal}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-surface-container-low p-2.5">
                <p className="text-[11px] font-bold text-on-surface-variant">
                  {t('carrierHandoverDone')}
                </p>
                <p className="mt-0.5 text-base font-bold text-primary tabular-nums">
                  {BASELINE_SHIFT.handoverDone} {t('parcelsUnit')}
                </p>
                <p className="text-xs text-on-surface-variant">{t('vrlSrsCounter')}</p>
              </div>
              <div className="rounded-lg bg-surface-container-low p-2.5">
                <p className="text-[11px] font-bold text-secondary">{t('inConnectingTransit')}</p>
                <p className="mt-0.5 text-base font-bold text-secondary tabular-nums">
                  {inConnectingTransit} {t('parcelsUnit')}
                </p>
                <p className="text-xs text-on-surface-variant">{t('waybillStage2')}</p>
              </div>
            </div>
          </section>

          {/* Freight Revenue Split */}
          <section className="flex flex-col justify-between gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-container-high text-primary">
                  <Wallet className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-on-surface leading-snug">
                    {t('freightRevenueSplit')}
                  </h2>
                  <p className="text-xs text-on-surface-variant">{t('liveDispatchShiftTotals')}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-xl font-extrabold text-primary tabular-nums sm:text-2xl">
                  ₹{formatINR(totalRevenue)}
                </p>
                <p className="text-[11px] font-bold text-secondary tabular-nums">
                  {totalLRs} {t('waybillsUnit')}
                </p>
              </div>
            </div>

            {/* Responsive Proportional Bar */}
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-container-high">
              <div
                style={{ width: `${paidPct}%` }}
                className="h-full bg-primary transition-all duration-300"
                title={`Paid: ₹${formatINR(paidTotal)}`}
              />
              <div
                style={{ width: `${toPayPct}%` }}
                className="h-full bg-secondary-container transition-all duration-300"
                title={`To-Pay: ₹${formatINR(toPayTotal)}`}
              />
              <div
                style={{ width: `${accountPct}%` }}
                className="h-full bg-outline transition-all duration-300"
                title={`Credit Account: ₹${formatINR(accountTotal)}`}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg bg-surface-container-low p-2 text-center">
                <p className="text-[11px] font-bold text-primary">{t('paidCashUpi')}</p>
                <p className="text-sm font-bold text-on-surface tabular-nums sm:text-base">
                  ₹{formatINR(paidTotal)}
                </p>
                <p className="text-[11px] text-on-surface-variant tabular-nums">
                  C: {(paidCash / 1000).toFixed(1).replace(/\.0$/, '')}k | U:{' '}
                  {(paidUpi / 1000).toFixed(1).replace(/\.0$/, '')}k
                </p>
              </div>
              <div className="rounded-lg bg-surface-container-low p-2 text-center">
                <p className="text-[11px] font-bold text-secondary">{t('toPayDepot')}</p>
                <p className="text-sm font-bold text-on-surface tabular-nums sm:text-base">
                  ₹{formatINR(toPayTotal)}
                </p>
                <p className="text-[11px] text-on-surface-variant">{t('collectionDue')}</p>
              </div>
              <div className="rounded-lg bg-surface-container-low p-2 text-center">
                <p className="text-[11px] font-bold text-on-surface-variant">{t('creditAccount')}</p>
                <p className="text-sm font-bold text-on-surface tabular-nums sm:text-base">
                  ₹{formatINR(accountTotal)}
                </p>
                <p className="text-[11px] text-on-surface-variant">{t('monthlyLedger')}</p>
              </div>
            </div>
          </section>
        </div>

        {/* Logistics Exceptions */}
        <section className="rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-secondary" />
              <h2 className="text-base font-bold text-on-surface sm:text-lg">
                {t('logisticsExceptions')} ({unresolvedExceptions.length})
              </h2>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                unresolvedExceptions.length > 0
                  ? 'bg-secondary-fixed text-secondary'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {unresolvedExceptions.length > 0 ? t('needsResolution') : t('allCleared')}
            </span>
          </div>

          <div className="mt-3 flex flex-col gap-2">
            {exceptions.map((exc) => (
              <div
                key={exc.id}
                className={`flex items-center justify-between gap-3 rounded-lg p-2.5 ${
                  exc.resolved ? 'bg-emerald-50/60 opacity-80' : 'bg-surface-container-low'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-bold text-on-surface">{exc.title}</p>
                  <p className="text-xs text-on-surface-variant">
                    {exc.resolved ? `Resolved: ${exc.resolutionNote}` : exc.detail}
                  </p>
                </div>
                {exc.resolved ? (
                  <span className="inline-flex min-h-[48px] shrink-0 items-center gap-1 px-2 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    Cleared
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => openExceptionModal(exc)}
                    className={`min-h-[48px] min-w-[68px] shrink-0 rounded-lg bg-surface-container-highest px-3.5 text-xs font-bold transition-colors hover:bg-primary hover:text-white ${
                      exc.actionLabel === 'Verify' ? 'text-secondary' : 'text-primary'
                    }`}
                  >
                    {exc.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Arterial Pipeline Distribution */}
        <section className="flex flex-col gap-2.5 pt-1">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-lg font-bold text-primary">{t('arterialPipelineTitle')}</h2>
              <p className="text-xs text-on-surface-variant">{t('arterialPipelineSub')}</p>
            </div>
            <span className="text-[11px] font-bold text-on-surface-variant">
              {depots.length} {t('depotsCount')}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {depots.map((depot) => {
              const badgeClasses =
                depot.badgeTone === 'primary'
                  ? 'bg-primary-container text-white'
                  : depot.badgeTone === 'secondary'
                    ? 'bg-secondary-container text-white'
                    : depot.badgeTone === 'tint'
                      ? 'bg-surface-container-high text-primary'
                      : 'bg-primary text-white';

              return (
                <div
                  key={depot.code}
                  className="flex flex-col justify-between gap-2.5 rounded-xl border border-outline-variant/40 bg-white p-3.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${badgeClasses}`}
                      >
                        {depot.code}
                      </div>
                      <div>
                        <h3 className="text-[15px] font-bold text-on-surface">{depot.name}</h3>
                        <p className="text-xs text-on-surface-variant">{depot.subtitle}</p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p
                        className={`text-base font-bold tabular-nums ${
                          depot.badgeTone === 'secondary' ? 'text-secondary' : 'text-primary'
                        }`}
                      >
                        {depot.packages} Pkgs
                      </p>
                      <p
                        className={`text-xs ${
                          depot.code === 'MYS'
                            ? 'font-bold text-secondary'
                            : 'text-on-surface-variant'
                        }`}
                      >
                        {depot.subRight}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-container-low px-3 py-1.5 text-xs">
                    <span className="text-on-surface-variant">{depot.footerLeft}</span>
                    <span
                      className={`font-bold ${
                        depot.badgeTone === 'secondary' ? 'text-secondary' : 'text-primary'
                      }`}
                    >
                      {depot.footerRight}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Mission Quick Actions */}
        <section className="flex flex-col gap-2.5 pt-1">
          <h2 className="text-lg font-bold text-primary">{t('missionQuickActions')}</h2>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => onNavigate('new-booking')}
              className="flex min-h-[104px] flex-col items-center justify-center gap-1.5 rounded-xl bg-primary p-4 text-center text-white shadow-sm transition-transform active:scale-[0.98] hover:bg-primary-container"
            >
              <PlusCircle className="h-7 w-7" />
              <span className="text-[15px] font-bold leading-tight">{t('quickNewBooking')}</span>
              <span className="text-xs text-primary-fixed">{t('quickManualLr')}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('trips')}
              className="flex min-h-[104px] flex-col items-center justify-center gap-1.5 rounded-xl bg-secondary p-4 text-center text-white shadow-sm transition-transform active:scale-[0.98] hover:bg-secondary-container"
            >
              <CheckSquare className="h-7 w-7" />
              <span className="text-[15px] font-bold leading-tight">{t('quickHandoverAck')}</span>
              <span className="text-xs text-secondary-fixed">{t('quickConnectingMys')}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="flex min-h-[104px] flex-col items-center justify-center gap-1.5 rounded-xl border border-outline-variant/40 bg-white p-4 text-center shadow-sm transition-colors hover:bg-surface-container-low"
            >
              <FileSpreadsheet className="h-7 w-7 text-primary" />
              <span className="text-[15px] font-bold leading-tight text-primary">
                {t('quickDailyClosing')}
              </span>
              <span className="text-xs text-on-surface-variant">
                {t('quickConsolidatedManifest')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('accounts')}
              className="flex min-h-[104px] flex-col items-center justify-center gap-1.5 rounded-xl border border-outline-variant/40 bg-white p-4 text-center shadow-sm transition-colors hover:bg-surface-container-low"
            >
              <Calculator className="h-7 w-7 text-secondary" />
              <span className="text-[15px] font-bold leading-tight text-secondary">
                {t('quickDriverBalance')}
              </span>
              <span className="text-xs text-on-surface-variant">{t('quickReconcileCash')}</span>
            </button>
          </div>
        </section>

        {/* Recent LR Waybill Activity */}
        <section className="flex flex-col gap-2.5 pt-1">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-primary">{t('recentLrActivity')}</h2>
            <button
              type="button"
              onClick={() => onNavigate('track-lr')}
              className="min-h-[40px] px-1 text-[13px] font-bold text-primary hover:underline"
            >
              {t('viewAllLrs')} {totalLRs} {t('kpiLrsUnit')}
            </button>
          </div>

          <div className="flex flex-col gap-2.5">
            {waybills.slice(0, 6).map((wb) => {
              const statusTone =
                wb.status === 'Connecting Transit'
                  ? 'bg-secondary-fixed text-secondary'
                  : wb.status === 'Received At CMR'
                    ? 'bg-surface-container-high text-primary'
                    : wb.status === 'Booked & Manifested'
                      ? 'bg-surface-container-low text-on-surface'
                      : 'bg-surface-container text-primary';

              const payLabel =
                wb.paymentType === 'paid'
                  ? 'Paid'
                  : wb.paymentType === 'to-pay'
                    ? 'To-Pay'
                    : 'Account';

              return (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => onOpenReceipt(wb)}
                  className="flex flex-col gap-1 rounded-xl border border-outline-variant/40 bg-white p-3.5 text-left shadow-sm transition-colors hover:border-primary/40 hover:bg-surface-container-low/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-primary tabular-nums">
                        LR #{wb.lrNumber}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusTone}`}>
                        {wb.status}
                      </span>
                      {!wb.synced && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          Offline Queued
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-xs font-bold text-on-surface tabular-nums">
                      ₹{formatINR(wb.totalFreight)} ({payLabel})
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-on-surface">{wb.subtitle}</p>
                  <div className="flex items-center justify-between gap-2 pt-1 text-xs text-on-surface-variant">
                    <span className="truncate text-sm text-on-surface-variant">{wb.detailLine}</span>
                    <span className="shrink-0 text-[11px] tabular-nums">{wb.timestampLabel}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Exception Resolution Dialog */}
      {activeException && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0b1c30]/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby={excTitleId}
        >
          <div
            ref={excDialogRef}
            className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="rounded-full bg-secondary-fixed px-2.5 py-0.5 text-[11px] font-bold text-secondary">
                  {t('exceptionAction')}: {activeException.actionLabel}
                </span>
                <h3 id={excTitleId} className="mt-1.5 text-base font-bold text-on-surface">
                  {activeException.title}
                </h3>
                <p className="text-xs text-on-surface-variant">{activeException.detail}</p>
              </div>
              <button
                ref={excCloseRef}
                type="button"
                aria-label={t('closeDialog')}
                onClick={() => setActiveException(null)}
                className="flex h-12 w-12 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4">
              <label
                htmlFor={excTextareaId}
                className="block text-xs font-bold text-on-surface-variant"
              >
                {t('supervisorRemark')}
              </label>
              <textarea
                id={excTextareaId}
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-outline-variant bg-surface p-2.5 text-sm text-on-surface focus:border-primary focus:outline-none"
              />
            </div>

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setActiveException(null)}
                className="h-12 flex-1 rounded-xl bg-surface-container text-sm font-bold text-on-surface"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmException}
                className="h-12 flex-1 rounded-xl bg-primary text-sm font-bold text-white hover:bg-primary-container"
              >
                {t('confirm')} {activeException.actionLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
