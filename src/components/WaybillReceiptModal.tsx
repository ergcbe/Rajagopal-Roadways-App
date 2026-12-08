import React, { useId, useRef } from 'react';
import { X, Printer, CheckCircle2, ShieldCheck, MapPin, Truck } from 'lucide-react';
import { Waybill } from '../types';
import { formatINR } from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

interface WaybillReceiptModalProps {
  waybill: Waybill | null;
  onClose: () => void;
}

export const WaybillReceiptModal: React.FC<WaybillReceiptModalProps> = ({ waybill, onClose }) => {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useAccessibleDialog(Boolean(waybill), onClose, dialogRef, closeBtnRef);

  if (!waybill) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-[#0b1c30]/55 p-0 pt-16 sm:items-center sm:p-4 sm:pt-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={dialogRef}
        className="max-h-[calc(100dvh-4.5rem)] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl"
      >
        {/* Modal Header */}
        <div className="no-print sticky top-0 z-10 flex items-center justify-between border-b border-outline-variant/40 bg-primary px-4 py-3 text-white">
          <div className="flex items-center gap-2">
            <Truck className="h-5 w-5 text-secondary-fixed" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-primary-fixed-dim">
                {t('officialLorryReceipt')}
              </p>
              <h2 id={titleId} className="text-base font-extrabold tabular-nums">
                {waybill.lrCode}
              </h2>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={t('closeDialog')}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable Receipt Body */}
        <div className="flex flex-col gap-4 p-5 text-on-surface">
          <div className="flex items-start justify-between border-b-2 border-dashed border-secondary/40 pb-3">
            <div>
              <h4 className="text-base font-extrabold text-primary">RAJAGOPAL ROADWAYS</h4>
              <p className="text-[11px] font-bold tracking-wider text-secondary">
                ELLAMAL THUNAI • COIMBATORE — MYSURU LINE
              </p>
              <p className="mt-0.5 text-xs text-on-surface-variant">
                Depot CBE-01 • NH-209 Sathyamangalam Ghats
              </p>
            </div>
            <div className="text-right">
              <span className="inline-block rounded-full bg-surface-container px-2.5 py-1 text-xs font-extrabold text-primary tabular-nums">
                {waybill.lrCode}
              </span>
              <p className="mt-1 text-[11px] font-medium text-on-surface-variant">
                {waybill.timestampLabel}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-xl bg-surface-container-low p-3">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                Consignor (Sender)
              </p>
              <p className="text-sm font-bold">{waybill.senderName}</p>
              <p className="text-xs tabular-nums text-on-surface-variant">{waybill.senderPhone}</p>
              <p className="mt-1 text-[11px] font-semibold text-primary">Origin: Coimbatore</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                Consignee (Receiver)
              </p>
              <p className="text-sm font-bold">{waybill.receiverName}</p>
              <p className="text-xs tabular-nums text-on-surface-variant">{waybill.receiverPhone}</p>
              <p className="mt-1 text-[11px] font-semibold text-secondary">
                To: {waybill.destinationCity} ({waybill.destinationCode})
              </p>
            </div>
          </div>

          {waybill.deliveryMode === 'door' && waybill.doorAddress && (
            <div className="flex items-start gap-2 rounded-lg border border-secondary/30 bg-secondary-fixed/40 p-2.5 text-xs">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />
              <div>
                <span className="font-bold text-secondary">Door Delivery Address: </span>
                <span className="font-medium text-on-surface">{waybill.doorAddress}</span>
              </div>
            </div>
          )}

          <div>
            <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
              Manifested Parcels ({waybill.totalPackages} Pkgs • {waybill.totalWeightKg} kg)
            </p>
            <div className="divide-y divide-outline-variant/30 rounded-xl border border-outline-variant/40">
              {waybill.items.map((item) => (
                <div key={item.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div>
                    <p className="font-bold text-on-surface">
                      {item.type} — {item.description}
                    </p>
                    <p className="text-[11px] text-on-surface-variant">
                      Tag: {item.handlingTag}
                    </p>
                  </div>
                  <div className="text-right tabular-nums">
                    <p className="font-bold text-primary">
                      {item.qty} {item.unitLabel}
                    </p>
                    <p className="text-[11px] text-on-surface-variant">
                      {item.weightKg ? `${item.weightKg} kg` : item.volumeLabel}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl bg-surface-container-low p-3 text-xs">
            <div className="flex justify-between py-0.5">
              <span className="text-on-surface-variant">Base Freight</span>
              <span className="font-semibold tabular-nums">₹ {formatINR(waybill.baseFreight)}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-on-surface-variant">Door Delivery Surcharge</span>
              <span className="font-semibold tabular-nums">₹ {formatINR(waybill.doorSurcharge)}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-on-surface-variant">Stationery / LR Surcharge</span>
              <span className="font-semibold tabular-nums">
                {waybill.stationeryCharge === 0 ? '₹ 0 (Waived)' : `₹ ${formatINR(waybill.stationeryCharge)}`}
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-dashed border-secondary/40 pt-2">
              <div>
                <span className="text-sm font-extrabold text-primary">Total Freight</span>
                <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                  {waybill.paymentType === 'paid'
                    ? `Paid (${waybill.paidInstrument?.toUpperCase() ?? 'CASH'})`
                    : waybill.paymentType === 'to-pay'
                      ? 'To-Pay'
                      : 'Account'}
                </span>
              </div>
              <span className="text-lg font-extrabold text-primary tabular-nums">
                ₹ {formatINR(waybill.totalFreight)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-surface-container px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span className="font-semibold">
                {waybill.ewayAttached
                  ? `E-Way Bill: ${waybill.ewayNumber || 'Attached'}`
                  : 'No E-Way Bill Required / Below Threshold'}
              </span>
            </div>
            <span className="flex items-center gap-1 font-bold text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {waybill.synced ? 'Synced' : 'Queued Offline'}
            </span>
          </div>

          <div className="no-print flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.print()}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-white shadow-sm hover:bg-primary-container"
            >
              <Printer className="h-4 w-4" />
              {t('printLrSlip')}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-12 items-center justify-center rounded-xl bg-surface-container px-5 text-sm font-bold text-primary hover:bg-surface-container-high"
            >
              {t('done')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
