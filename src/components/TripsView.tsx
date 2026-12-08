import React, { useEffect, useState } from 'react';
import { Truck, MapPin, Phone, CheckCircle2, Clock } from 'lucide-react';
import { DepotNode, TripUnit, Waybill } from '../types';
import { formatINR } from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';
import { CorridorTracker } from './CorridorTracker';

interface TripsViewProps {
  trips: TripUnit[];
  depots: DepotNode[];
  waybills: Waybill[];
  highlightedPlate: string | null;
  onAcknowledgeHandover: (tripId: string) => void;
  onOpenReceipt: (waybill: Waybill) => void;
}

export const TripsView: React.FC<TripsViewProps> = ({
  trips,
  depots,
  waybills,
  highlightedPlate,
  onAcknowledgeHandover,
  onOpenReceipt,
}) => {
  const { t } = useI18n();
  const [selectedTripId, setSelectedTripId] = useState<string>(() => {
    const matched = highlightedPlate
      ? trips.find((tr) => tr.plate === highlightedPlate)
      : undefined;
    return matched?.id ?? trips[0]?.id ?? '';
  });

  useEffect(() => {
    if (!highlightedPlate) return;
    const matched = trips.find((tr) => tr.plate === highlightedPlate);
    if (matched) {
      setSelectedTripId(matched.id);
    }
  }, [highlightedPlate, trips]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 pt-4 pb-24">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-primary">{t('activeTripsTitle')}</h1>
          <p className="text-xs text-on-surface-variant">{t('activeTripsSub')}</p>
        </div>
        <span className="rounded-full bg-surface-container-high px-2.5 py-1 text-[11px] font-bold text-primary">
          {trips.length} {t('enRouteBadge')}
        </span>
      </div>

      <CorridorTracker
        trips={trips}
        depots={depots}
        waybills={waybills}
        selectedTripId={selectedTripId}
        onSelectTripId={setSelectedTripId}
        onOpenReceipt={onOpenReceipt}
      />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {trips.map((trip) => {
          const loadPct = Math.min(
            100,
            Math.round((trip.loadedPackages / trip.capacityPackages) * 100)
          );
          const highlighted =
            highlightedPlate === trip.plate || selectedTripId === trip.id;

          return (
            <div
              key={trip.id}
              className={`flex flex-col justify-between gap-3 rounded-xl border bg-white p-4 shadow-sm transition-all ${
                highlighted
                  ? 'border-2 border-secondary ring-2 ring-secondary/20'
                  : 'border-outline-variant/40'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedTripId(trip.id)}
                  className="flex items-center gap-2.5 text-left"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-white">
                    <Truck className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-primary tabular-nums">
                      {trip.plate}
                    </h2>
                    <p className="text-xs font-semibold text-secondary">{trip.routeStatus}</p>
                  </div>
                </button>
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-container px-2 py-0.5 text-[11px] font-bold text-primary">
                  <Clock className="h-3 w-3" />
                  {trip.eta}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 rounded-lg bg-surface-container-low p-3 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-on-surface">
                  <MapPin className="h-3.5 w-3.5 text-secondary" />
                  <span>Checkpoint: {trip.currentCheckpoint}</span>
                </div>
                <div className="flex items-center justify-between text-on-surface-variant">
                  <span>Driver: {trip.driver}</span>
                  <span className="inline-flex items-center gap-1 font-semibold tabular-nums text-primary">
                    <Phone className="h-3 w-3" />
                    {trip.driverPhone}
                  </span>
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="font-semibold text-on-surface-variant">Manifest Load</span>
                  <span className="font-bold text-primary tabular-nums">
                    {trip.loadedPackages} / {trip.capacityPackages} Pkgs ({loadPct}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-container-high">
                  <div
                    style={{ width: `${loadPct}%` }}
                    className="h-full rounded-full bg-primary"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-outline-variant/30 pt-2.5">
                <div className="text-xs">
                  <p className="text-on-surface-variant">{t('toPayCashHandover')}</p>
                  <p className="text-sm font-extrabold text-on-surface tabular-nums">
                    ₹{formatINR(trip.cashToReconcile)}
                  </p>
                </div>

                {trip.reconciled ? (
                  <span className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-emerald-50 px-3 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" />
                    {t('handoverAcked')}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onAcknowledgeHandover(trip.id)}
                    className="min-h-[44px] rounded-lg bg-secondary px-3.5 text-xs font-bold text-white shadow-sm hover:bg-secondary-container"
                  >
                    {t('acknowledgeHandover')}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
