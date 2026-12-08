import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Info, Truck, MapPin, Phone, Package, FileText } from 'lucide-react';
import { DepotNode, TripUnit, Waybill } from '../types';
import { useI18n } from '../i18n/I18nContext';
import { TranslationKey } from '../i18n/translations';
import { formatINR } from '../data/initialData';

export type StopCode = 'CBE' | 'THL' | 'CMR' | 'NJG' | 'MYS';

interface CorridorStopConfig {
  code: StopCode;
  order: number;
  labelKey: TranslationKey;
  depotCode: DepotNode['code'] | null;
  matchTokens: string[];
}

export const CORRIDOR_STOPS: readonly CorridorStopConfig[] = [
  { code: 'CBE', order: 1, labelKey: 'stopCoimbatore', depotCode: null, matchTokens: ['coimbatore', 'cbe'] },
  { code: 'THL', order: 2, labelKey: 'stopThalavadi', depotCode: 'THL', matchTokens: ['thalavadi', 'thl'] },
  { code: 'CMR', order: 3, labelKey: 'stopChamarajanagar', depotCode: 'CMR', matchTokens: ['chamarajanagar', 'cmr'] },
  { code: 'NJG', order: 4, labelKey: 'stopNanjangud', depotCode: 'NJG', matchTokens: ['nanjangud', 'njg'] },
  { code: 'MYS', order: 5, labelKey: 'stopMysore', depotCode: 'MYS', matchTokens: ['mysuru', 'mysore', 'mys'] },
] as const;

export function resolveCheckpointIndex(checkpoint: string): number {
  const lower = checkpoint.toLowerCase();
  const idx = CORRIDOR_STOPS.findIndex((s) =>
    s.matchTokens.some((tok) => lower.includes(tok))
  );
  return idx >= 0 ? idx : 0;
}

type StopState = 'completed' | 'current' | 'upcoming';

function getStopState(stopIdx: number, currentIdx: number): StopState {
  if (stopIdx < currentIdx) return 'completed';
  if (stopIdx === currentIdx) return 'current';
  return 'upcoming';
}

interface CorridorTrackerProps {
  trips: TripUnit[];
  depots: DepotNode[];
  waybills: Waybill[];
  selectedTripId: string;
  onSelectTripId: (tripId: string) => void;
  onOpenReceipt?: (waybill: Waybill) => void;
}

export const CorridorTracker: React.FC<CorridorTrackerProps> = ({
  trips,
  depots,
  waybills,
  selectedTripId,
  onSelectTripId,
  onOpenReceipt,
}) => {
  const { t } = useI18n();

  const selectedTrip = useMemo(
    () => trips.find((tr) => tr.id === selectedTripId) ?? trips[0],
    [trips, selectedTripId]
  );

  const currentStopIdx = selectedTrip
    ? resolveCheckpointIndex(selectedTrip.currentCheckpoint)
    : 0;

  const [selectedStopCode, setSelectedStopCode] = useState<StopCode>(
    () => CORRIDOR_STOPS[currentStopIdx]?.code ?? 'CBE'
  );
  const desktopNodeRefs = useRef<Partial<Record<StopCode, SVGGElement | null>>>({});
  const mobileNodeRefs = useRef<Partial<Record<StopCode, SVGGElement | null>>>({});

  useEffect(() => {
    setSelectedStopCode(CORRIDOR_STOPS[currentStopIdx]?.code ?? 'CBE');
  }, [selectedTripId, currentStopIdx]);

  // Sync selected stop when user switches trip via pill or card
  const handleSelectTrip = (trip: TripUnit) => {
    onSelectTripId(trip.id);
  };

  const selectedStopIdx = Math.max(
    0,
    CORRIDOR_STOPS.findIndex((s) => s.code === selectedStopCode)
  );
  const selectedStop = CORRIDOR_STOPS[selectedStopIdx];
  const selectedStopState = getStopState(selectedStopIdx, currentStopIdx);

  const vehiclesAtSelectedStop = useMemo(
    () =>
      trips.filter(
        (tr) => resolveCheckpointIndex(tr.currentCheckpoint) === selectedStopIdx
      ),
    [trips, selectedStopIdx]
  );

  const depotForStop = useMemo(
    () =>
      selectedStop.depotCode
        ? depots.find((d) => d.code === selectedStop.depotCode) ?? null
        : null,
    [depots, selectedStop.depotCode]
  );

  const waybillsForStop = useMemo(() => {
    if (selectedStop.code === 'CBE') return waybills;
    return waybills.filter((w) => w.destinationCode === selectedStop.code);
  }, [waybills, selectedStop.code]);

  const handleNodeKeyDown = (
    e: React.KeyboardEvent<SVGGElement>,
    idx: number,
    code: StopCode,
    mode: 'desktop' | 'mobile'
  ) => {
    const focusStop = (targetCode: StopCode) => {
      const refMap = mode === 'desktop' ? desktopNodeRefs.current : mobileNodeRefs.current;
      refMap[targetCode]?.focus();
    };

    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelectedStopCode(code);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = CORRIDOR_STOPS[Math.min(CORRIDOR_STOPS.length - 1, idx + 1)];
      setSelectedStopCode(next.code);
      focusStop(next.code);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = CORRIDOR_STOPS[Math.max(0, idx - 1)];
      setSelectedStopCode(prev.code);
      focusStop(prev.code);
    }
  };

  const getStateLabel = (state: StopState) =>
    state === 'completed'
      ? t('stopStatusCompleted')
      : state === 'current'
        ? t('stopStatusCurrent')
        : t('stopStatusUpcoming');

  // Coordinates for Desktop Horizontal SVG (viewBox 0 0 800 176)
  const desktopXs = [80, 240, 400, 560, 720];
  const desktopY = 82;

  // Coordinates for Mobile Vertical SVG (viewBox 0 0 340 410)
  const mobileX = 38;
  const mobileYs = [44, 124, 204, 284, 364];

  return (
    <section
      aria-label={t('corridorTrackerTitle')}
      className="flex flex-col gap-3.5 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm"
    >
      {/* Header + Honest Non-GPS Visualisation Label */}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-primary sm:text-lg">
            {t('corridorTrackerTitle')}
          </h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-on-surface-variant">
            <Info className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{t('corridorNotLiveGpsNotice')}</span>
          </p>
        </div>

        {/* Status Legend */}
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
          <span className="inline-flex items-center gap-1.5 text-primary">
            <span className="h-2.5 w-2.5 rounded-full bg-primary" />
            {t('stopStatusCompleted')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-secondary">
            <span className="h-2.5 w-2.5 rounded-full bg-secondary" />
            {t('stopStatusCurrent')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-on-surface-variant">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-outline-variant bg-white" />
            {t('stopStatusUpcoming')}
          </span>
        </div>
      </div>

      {/* Trip Selector Pills */}
      <div className="flex flex-wrap items-center gap-2">
        <span
          id="trackerTripSelectLabel"
          className="text-xs font-bold text-on-surface-variant"
        >
          {t('selectTripToTrack')}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="trackerTripSelectLabel"
          className="flex flex-wrap gap-1.5"
        >
          {trips.map((tr) => {
            const active = selectedTrip?.id === tr.id;
            return (
              <button
                key={tr.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectTrip(tr)}
                className={`min-h-[48px] rounded-lg px-3 py-1.5 text-xs font-bold tabular-nums transition-colors ${
                  active
                    ? 'bg-primary text-white shadow-sm'
                    : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
                }`}
              >
                {tr.plate}
              </button>
            );
          })}
        </div>
      </div>

      {/* DESKTOP / TABLET HORIZONTAL SVG CORRIDOR (sm:block) */}
      <div className="hidden rounded-xl bg-surface-container-low p-3 sm:block">
        <svg
          viewBox="0 0 800 176"
          className="h-auto w-full select-none overflow-visible"
          role="img"
          aria-label={t('mainRouteHeading')}
        >
          {/* Route Connecting Segments */}
          {CORRIDOR_STOPS.slice(0, -1).map((stop, idx) => {
            const x1 = desktopXs[idx];
            const x2 = desktopXs[idx + 1];
            const isCompletedSeg = idx < currentStopIdx;
            return (
              <line
                key={`seg-d-${stop.code}`}
                x1={x1}
                y1={desktopY}
                x2={x2}
                y2={desktopY}
                stroke={isCompletedSeg ? '#002f81' : '#c4c6d5'}
                strokeWidth={isCompletedSeg ? 6 : 4}
                strokeLinecap="round"
                strokeDasharray={isCompletedSeg ? undefined : '8 6'}
              />
            );
          })}

          {/* 5 Route Stop Nodes */}
          {CORRIDOR_STOPS.map((stop, idx) => {
            const cx = desktopXs[idx];
            const cy = desktopY;
            const state = getStopState(idx, currentStopIdx);
            const isSelected = stop.code === selectedStopCode;
            const label = t(stop.labelKey);
            const vehiclesCount = trips.filter(
              (tr) => resolveCheckpointIndex(tr.currentCheckpoint) === idx
            ).length;

            const fill =
              state === 'completed'
                ? '#002f81'
                : state === 'current'
                  ? '#b8004a'
                  : '#ffffff';
            const stroke =
              state === 'completed'
                ? '#002f81'
                : state === 'current'
                  ? '#b8004a'
                  : '#747684';

            return (
              <g
                key={stop.code}
                ref={(el) => {
                  desktopNodeRefs.current[stop.code] = el;
                }}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${stop.order}. ${label} (${stop.code}) — ${getStateLabel(state)}`}
                onClick={() => setSelectedStopCode(stop.code)}
                onKeyDown={(e) => handleNodeKeyDown(e, idx, stop.code, 'desktop')}
                className="cursor-pointer focus:outline-none"
              >
                {/* Generous >=56px touch hit zone */}
                <circle cx={cx} cy={cy} r={30} fill="transparent" />

                {/* Active/Current Vehicle Badge Above Node */}
                {state === 'current' && selectedTrip && (
                  <g>
                    <rect
                      x={cx - 58}
                      y={12}
                      width={116}
                      height={24}
                      rx={12}
                      fill="#b8004a"
                    />
                    <text
                      x={cx}
                      y={28}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="11"
                      fontWeight="700"
                    >
                      {selectedTrip.plate}
                    </text>
                    <polygon
                      points={`${cx - 5},36 ${cx + 5},36 ${cx},42`}
                      fill="#b8004a"
                    />
                  </g>
                )}

                {/* Selection Outer Ring */}
                {isSelected && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={25}
                    fill="none"
                    stroke="#1545a8"
                    strokeWidth={3}
                  />
                )}

                {/* Current Stop Halo */}
                {state === 'current' && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={22}
                    fill="#df2160"
                    fillOpacity={0.18}
                  />
                )}

                {/* Primary Stop Circle */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={17}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={2.5}
                />

                {/* Icon / Order Inside Circle */}
                {state === 'completed' ? (
                  <path
                    d={`M ${cx - 6} ${cy} L ${cx - 1.5} ${cy + 4.5} L ${cx + 6.5} ${cy - 4.5}`}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : state === 'current' ? (
                  <circle cx={cx} cy={cy} r={6} fill="#ffffff" />
                ) : (
                  <text
                    x={cx}
                    y={cy + 4}
                    textAnchor="middle"
                    fill="#434652"
                    fontSize="12"
                    fontWeight="700"
                  >
                    {stop.order}
                  </text>
                )}

                {/* Stop Name & Code Labels */}
                <text
                  x={cx}
                  y={122}
                  textAnchor="middle"
                  fill={isSelected ? '#002f81' : '#0b1c30'}
                  fontSize="13"
                  fontWeight={isSelected || state === 'current' ? '800' : '600'}
                >
                  {label}
                </text>
                <text
                  x={cx}
                  y={140}
                  textAnchor="middle"
                  fill={state === 'current' ? '#b8004a' : '#434652'}
                  fontSize="11"
                  fontWeight="700"
                >
                  {stop.code}
                  {vehiclesCount > 0 ? ` (${vehiclesCount})` : ''}
                </text>
                <text
                  x={cx}
                  y={156}
                  textAnchor="middle"
                  fill={
                    state === 'current'
                      ? '#b8004a'
                      : state === 'completed'
                        ? '#002f81'
                        : '#747684'
                  }
                  fontSize="10"
                  fontWeight="700"
                >
                  {getStateLabel(state)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* MOBILE VERTICAL SVG CORRIDOR (sm:hidden) */}
      <div className="rounded-xl bg-surface-container-low p-3 sm:hidden">
        <svg
          viewBox="0 0 340 410"
          className="h-auto w-full select-none"
          role="img"
          aria-label={t('mainRouteHeading')}
        >
          {/* Vertical Connecting Segments */}
          {CORRIDOR_STOPS.slice(0, -1).map((stop, idx) => {
            const y1 = mobileYs[idx];
            const y2 = mobileYs[idx + 1];
            const isCompletedSeg = idx < currentStopIdx;
            return (
              <line
                key={`seg-m-${stop.code}`}
                x1={mobileX}
                y1={y1}
                x2={mobileX}
                y2={y2}
                stroke={isCompletedSeg ? '#002f81' : '#c4c6d5'}
                strokeWidth={isCompletedSeg ? 5 : 3.5}
                strokeLinecap="round"
                strokeDasharray={isCompletedSeg ? undefined : '7 5'}
              />
            );
          })}

          {/* 5 Vertical Stop Rows */}
          {CORRIDOR_STOPS.map((stop, idx) => {
            const cy = mobileYs[idx];
            const state = getStopState(idx, currentStopIdx);
            const isSelected = stop.code === selectedStopCode;
            const label = t(stop.labelKey);
            const vehiclesAtThis = trips.filter(
              (tr) => resolveCheckpointIndex(tr.currentCheckpoint) === idx
            );

            const fill =
              state === 'completed'
                ? '#002f81'
                : state === 'current'
                  ? '#b8004a'
                  : '#ffffff';
            const stroke =
              state === 'completed'
                ? '#002f81'
                : state === 'current'
                  ? '#b8004a'
                  : '#747684';

            return (
              <g
                key={`m-${stop.code}`}
                ref={(el) => {
                  mobileNodeRefs.current[stop.code] = el;
                }}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${stop.order}. ${label} (${stop.code}) — ${getStateLabel(state)}`}
                onClick={() => setSelectedStopCode(stop.code)}
                onKeyDown={(e) => handleNodeKeyDown(e, idx, stop.code, 'mobile')}
                className="cursor-pointer focus:outline-none"
              >
                {/* Full-row 68px touch card background */}
                <rect
                  x={72}
                  y={cy - 30}
                  width={260}
                  height={60}
                  rx={12}
                  fill={isSelected ? '#ffffff' : '#f8f9ff'}
                  stroke={isSelected ? '#1545a8' : '#dce9ff'}
                  strokeWidth={isSelected ? 2 : 1}
                />
                {/* Invisible hit box covering node + row */}
                <rect x={4} y={cy - 30} width={332} height={60} fill="transparent" />

                {isSelected && (
                  <circle
                    cx={mobileX}
                    cy={cy}
                    r={22}
                    fill="none"
                    stroke="#1545a8"
                    strokeWidth={2.5}
                  />
                )}

                {state === 'current' && (
                  <circle cx={mobileX} cy={cy} r={20} fill="#df2160" fillOpacity={0.18} />
                )}

                <circle
                  cx={mobileX}
                  cy={cy}
                  r={15}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={2.5}
                />

                {state === 'completed' ? (
                  <path
                    d={`M ${mobileX - 5} ${cy} L ${mobileX - 1} ${cy + 4} L ${mobileX + 5.5} ${cy - 4}`}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : state === 'current' ? (
                  <circle cx={mobileX} cy={cy} r={5} fill="#ffffff" />
                ) : (
                  <text
                    x={mobileX}
                    y={cy + 4}
                    textAnchor="middle"
                    fill="#434652"
                    fontSize="11"
                    fontWeight="700"
                  >
                    {stop.order}
                  </text>
                )}

                {/* Location Name & State */}
                <text
                  x={86}
                  y={cy - 5}
                  fill="#0b1c30"
                  fontSize="13.5"
                  fontWeight="700"
                >
                  {stop.order}. {label} ({stop.code})
                </text>
                <text
                  x={86}
                  y={cy + 15}
                  fill={
                    state === 'current'
                      ? '#b8004a'
                      : state === 'completed'
                        ? '#002f81'
                        : '#434652'
                  }
                  fontSize="11"
                  fontWeight="700"
                >
                  {getStateLabel(state)}
                  {vehiclesAtThis.length > 0
                    ? ` • ${vehiclesAtThis.map((v) => v.plate).join(', ')}`
                    : ''}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Selected Stop Details Panel */}
      <div
        aria-live="polite"
        className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-surface p-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-secondary" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                {t('selectedStopDetails')}
              </p>
              <h3 className="text-base font-extrabold text-primary">
                {selectedStop.order}. {t(selectedStop.labelKey)} ({selectedStop.code})
              </h3>
            </div>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
              selectedStopState === 'completed'
                ? 'bg-surface-container-high text-primary'
                : selectedStopState === 'current'
                  ? 'bg-secondary-fixed text-secondary'
                  : 'bg-surface-container text-on-surface-variant'
            }`}
          >
            {getStateLabel(selectedStopState)}
          </span>
        </div>

        {/* Depot Manifest Summary (existing depot / origin data) */}
        <div className="rounded-lg bg-white p-3 text-xs shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-on-surface">
              <Package className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              {t('depotInfoLabel')}
            </span>
            {depotForStop ? (
              <span className="font-bold text-primary tabular-nums">
                {depotForStop.packages} {t('kpiPkgsUnit')}
              </span>
            ) : (
              <span className="font-bold text-primary tabular-nums">
                {waybills.length} {t('kpiLrsUnit')}
              </span>
            )}
          </div>
          {depotForStop ? (
            <p className="mt-1 text-on-surface-variant">
              {depotForStop.name} • {depotForStop.subtitle} ({depotForStop.footerLeft} —{' '}
              <span className="font-semibold text-primary">{depotForStop.footerRight}</span>)
            </p>
          ) : (
            <p className="mt-1 text-on-surface-variant">{t('originHubSummary')}</p>
          )}
        </div>

        {/* Vehicles at Selected Checkpoint */}
        <div className="flex flex-col gap-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
            {t('vehiclesAtStop')} ({vehiclesAtSelectedStop.length})
          </p>
          {vehiclesAtSelectedStop.length === 0 ? (
            <p className="rounded-lg bg-white px-3 py-2 text-xs text-on-surface-variant">
              {t('noVehiclesAtStop')}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {vehiclesAtSelectedStop.map((v) => (
                <div
                  key={v.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-outline-variant/30 bg-white p-2.5 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-white">
                      <Truck className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-extrabold text-primary tabular-nums">{v.plate}</p>
                      <p className="text-[11px] text-on-surface-variant">
                        {v.driver} • {v.routeStatus}
                      </p>
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-bold text-secondary">{v.eta}</p>
                    <p className="inline-flex items-center gap-1 text-[11px] text-on-surface-variant">
                      <Phone className="h-3 w-3" aria-hidden="true" />
                      {v.driverPhone}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Relevant Waybills from Existing State */}
        <div className="flex flex-col gap-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
            {t('matchingWaybillsLabel')} ({waybillsForStop.length})
          </p>
          {waybillsForStop.length === 0 ? (
            <p className="rounded-lg bg-white px-3 py-2 text-xs text-on-surface-variant">
              {t('noMatchingWaybillsStop')}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {waybillsForStop.slice(0, 5).map((wb) => (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => onOpenReceipt?.(wb)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-outline-variant/40 bg-white px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-surface-container"
                >
                  <FileText className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                  <span className="tabular-nums">{wb.lrCode}</span>
                  <span className="text-on-surface-variant tabular-nums">
                    ({wb.totalPackages} {t('kpiPkgsUnit')} • ₹{formatINR(wb.totalFreight)})
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
