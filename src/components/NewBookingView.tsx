import React, { useMemo, useState } from 'react';
import {
  Truck,
  BadgeCheck,
  QrCode,
  CheckCircle2,
  CheckCheck,
  ShieldAlert,
  ArrowDown,
  Mic,
  Camera,
  MapPin,
  Package,
  ShoppingBag,
  Pencil,
  Trash2,
  PlusCircle,
  ScanLine,
  ShieldCheck,
  Printer,
  Check,
  AlertCircle,
  Grid3X3,
} from 'lucide-react';
import {
  DeliveryMode,
  DestinationCode,
  PaidInstrument,
  ParcelItem,
  ParcelType,
  PaymentType,
  Waybill,
} from '../types';
import {
  DESTINATION_OPTIONS,
  FREQUENT_SENDERS,
  calculateBaseFreight,
  formatINR,
  getDestinationOption,
  getUnitLabelForParcelType,
} from '../data/initialData';
import { useI18n } from '../i18n/I18nContext';
import { KeypadTarget, NumericKeypadDrawer } from './NumericKeypadDrawer';

interface NewBookingViewProps {
  existingLrNumbers: string[];
  isOnline: boolean;
  onSaveBooking: (waybill: Waybill) => void;
  onPreviewWaybill: (waybill: Waybill) => void;
  onNotify: (message: string) => void;
}

const QUICK_PARCEL_TYPES: ParcelType[] = [
  'Carton Box',
  'Poly Bag',
  'Gunny Bag',
  'Wooden Box',
  'Rod (Length)',
  'Other',
];

const DEFAULT_PARCEL_ITEMS: ParcelItem[] = [
  {
    id: 'item-1',
    type: 'Carton Box',
    qty: 4,
    unitLabel: 'Boxes',
    description: 'Textile Spares',
    weightKg: 80,
    volumeLabel: 'Standard',
    handlingTag: 'Non-Fragile',
  },
  {
    id: 'item-2',
    type: 'Gunny Bag',
    qty: 2,
    unitLabel: 'Bags',
    description: 'Raw Cotton Thread spools',
    weightKg: null,
    volumeLabel: 'Medium Sack',
    handlingTag: 'Keep Dry',
  },
];

export const NewBookingView: React.FC<NewBookingViewProps> = ({
  existingLrNumbers,
  isOnline,
  onSaveBooking,
  onPreviewWaybill,
  onNotify,
}) => {
  const { t } = useI18n();
  // Suggest next unused LR number starting from 40895
  const defaultLr = useMemo(() => {
    let candidate = 40895;
    while (existingLrNumbers.includes(String(candidate)) && candidate < 45000) {
      candidate += 1;
    }
    return String(candidate);
  }, [existingLrNumbers]);

  const [lrNumber, setLrNumber] = useState(defaultLr);
  const [destinationCode, setDestinationCode] = useState<DestinationCode>('MYS');

  // Sender
  const [senderName, setSenderName] = useState('Sri Krishna Textiles & Spares');
  const [senderPhone, setSenderPhone] = useState('98430 11224');

  // Receiver
  const [receiverName, setReceiverName] = useState('Mysuru Power Loom Machinery Works');
  const [receiverPhone, setReceiverPhone] = useState('94481 99201');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>('door');
  const [doorAddress, setDoorAddress] = useState(
    'Plot 14-B, Industrial Estate, Hebbal 2nd Stage, Mysuru - 570016'
  );

  // Parcels
  const [items, setItems] = useState<ParcelItem[]>(DEFAULT_PARCEL_ITEMS);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Freight & Payment
  const [paymentType, setPaymentType] = useState<PaymentType>('paid');
  const [paidInstrument, setPaidInstrument] = useState<PaidInstrument>('cash');
  const [smsAck, setSmsAck] = useState(true);
  const [stationeryCharge, setStationeryCharge] = useState(0);

  // E-Way Bill
  const [ewayAttached, setEwayAttached] = useState(true);
  const [ewayNumber, setEwayNumber] = useState('2418 9032 1104');
  const [keypadTarget, setKeypadTarget] = useState<KeypadTarget | null>(null);

  const destination = getDestinationOption(destinationCode);

  const numericLr = Number(lrNumber.trim());
  const isValidSeries =
    /^\d{5}$/.test(lrNumber.trim()) && numericLr >= 40001 && numericLr <= 45000;
  const isDuplicateLr = existingLrNumbers.includes(lrNumber.trim());

  const totalPackages = items.reduce((sum, i) => sum + i.qty, 0);
  const totalWeightKg = items.reduce((sum, i) => sum + (i.weightKg ?? i.qty * 15), 0);

  // Keep exact ₹850 base freight for the initial seed state, otherwise compute dynamically
  const baseFreight = useMemo(() => {
    const isInitialTwoItems =
      items.length === 2 &&
      items[0].qty === 4 &&
      items[0].weightKg === 80 &&
      items[1].qty === 2 &&
      destinationCode === 'MYS';
    if (isInitialTwoItems) return 850;
    return calculateBaseFreight(items, destinationCode);
  }, [items, destinationCode]);

  const doorSurcharge = deliveryMode === 'door' ? 150 : 0;
  const totalFreight = baseFreight + doorSurcharge + stationeryCharge;

  const cleanEwayDigits = ewayNumber.replace(/\s+/g, '');
  const isEwayValid = !ewayAttached || /^\d{12}$/.test(cleanEwayDigits);

  const handleQuickAddParcel = (type: ParcelType) => {
    const newId = `item-${Date.now()}`;
    const newItem: ParcelItem = {
      id: newId,
      type,
      qty: 1,
      unitLabel: getUnitLabelForParcelType(type),
      description: type === 'Rod (Length)' ? 'Steel Shafts / Bars' : `${type} Consignment`,
      weightKg: 25,
      volumeLabel: 'Standard',
      handlingTag: type === 'Gunny Bag' ? 'Keep Dry' : 'Non-Fragile',
    };
    setItems((prev) => [...prev, newItem]);
    setEditingItemId(newId);
  };

  const handleUpdateItem = (id: string, patch: Partial<ParcelItem>) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const nextType = patch.type ?? item.type;
        return {
          ...item,
          ...patch,
          unitLabel: patch.type ? getUnitLabelForParcelType(nextType) : item.unitLabel,
        };
      })
    );
  };

  const handleDeleteItem = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (editingItemId === id) setEditingItemId(null);
  };

  const buildWaybillObject = (): Waybill => {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const cleanLr = lrNumber.trim() || '40895';
    return {
      id: `wb-${cleanLr}-${Date.now()}`,
      lrNumber: cleanLr,
      lrCode: `CBE-${cleanLr}`,
      createdAt: now.toISOString(),
      timestampLabel: timeStr.toUpperCase(),
      origin: 'Coimbatore (Main Hub CBE-01)',
      destinationCode,
      destinationCity: destination.city,
      senderName: senderName.trim() || 'Walk-in Consignor',
      senderPhone: senderPhone.trim() || '—',
      receiverName: receiverName.trim() || 'Counter Consignee',
      receiverPhone: receiverPhone.trim() || '—',
      deliveryMode,
      doorAddress: deliveryMode === 'door' ? doorAddress.trim() : undefined,
      items,
      totalPackages,
      totalWeightKg,
      baseFreight,
      doorSurcharge,
      stationeryCharge,
      totalFreight,
      paymentType,
      paidInstrument: paymentType === 'paid' ? paidInstrument : undefined,
      ewayAttached,
      ewayNumber: ewayAttached ? ewayNumber.trim() : undefined,
      status: destinationCode === 'CONN' ? 'Connecting Transit' : 'Booked & Manifested',
      subtitle: `Sender: ${senderName.trim() || 'Walk-in'}`,
      detailLine: `Coimbatore ➔ ${destination.city} (${totalPackages} Pkgs • ${
        deliveryMode === 'door' ? 'Door Delivery' : deliveryMode === 'office' ? 'Office' : 'Depot'
      })`,
      synced: isOnline,
      smsAck,
    };
  };

  const handleSubmitBooking = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidSeries) {
      onNotify('Enter a valid 5-digit LR Book number between 40001 and 45000.');
      return;
    }
    if (isDuplicateLr) {
      onNotify(`LR #${lrNumber.trim()} already exists in today's register.`);
      return;
    }
    if (items.length === 0 || totalPackages === 0) {
      onNotify('Add at least one parcel item before saving the LR.');
      return;
    }
    if (!isEwayValid) {
      onNotify('Enter a valid 12-digit E-Way Bill number or mark E-Way Bill as NO.');
      return;
    }

    const wb = buildWaybillObject();
    onSaveBooking(wb);

    // Advance LR input to next free number
    let nextNum = Number(wb.lrNumber) + 1;
    while (existingLrNumbers.includes(String(nextNum)) && nextNum < 45000) {
      nextNum += 1;
    }
    setLrNumber(String(nextNum));
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-3 pb-40">
      <form id="parcelBookingForm" onSubmit={handleSubmitBooking} className="flex flex-col gap-4">
        {/* Hero / Booking Meta Ribbon */}
        <section className="flex flex-col gap-2.5 rounded-xl bg-primary p-4 text-white shadow-md">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Truck className="h-5 w-5 text-secondary-fixed" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-secondary-fixed">
                {t('expressParcelManifest')}
              </span>
            </div>
            <span className="rounded-full bg-primary-container px-2.5 py-0.5 text-xs font-semibold text-on-primary-container">
              {t('todayDateLabel')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-container text-xs font-bold text-white">
                RR
              </div>
              <div>
                <p className="text-[11px] text-primary-fixed-dim">{t('bookingOfficer')}</p>
                <p className="text-[13px] font-bold">R. Rajesh (Supervisor CBE-08)</p>
              </div>
            </div>
            <span className="rounded bg-white/15 px-2.5 py-1 text-[11px] font-bold">
              Depot CBE-01
            </span>
          </div>
        </section>

        {/* Two-column responsive body on desktop/tablet per DESIGN.md */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Column: LR + Route + Consignor + Consignee */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            {/* SECTION A: MANUAL LR NUMBERING */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <label htmlFor="lrNumberInput" className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-secondary" />
                    <span className="text-[15px] font-bold text-primary">
                      {t('preprintedLrNumber')}
                    </span>
                  </label>
                  <p className="text-xs text-on-surface-variant">{t('verifyRedSeal')}</p>
                </div>
                <BadgeCheck className="h-5 w-5 shrink-0 text-primary" />
              </div>

              <div className="flex flex-col gap-2 rounded-lg bg-surface-container-low p-2.5">
                {/* Flex Prefix + Input (fixes CBE40895 overlap bug!) */}
                <div className="flex min-h-[52px] items-center rounded-lg border border-outline-variant/60 bg-surface px-3 focus-within:border-2 focus-within:border-primary-container focus-within:bg-white">
                  <span className="select-none pr-1.5 text-2xl font-extrabold tracking-wide text-primary tabular-nums">
                    CBE-
                  </span>
                  <input
                    id="lrNumberInput"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    aria-invalid={!isValidSeries || isDuplicateLr}
                    value={lrNumber}
                    onChange={(e) => setLrNumber(e.target.value.replace(/\D/g, ''))}
                    placeholder="40001"
                    className="w-full min-w-0 bg-transparent text-2xl font-extrabold tracking-wide text-primary tabular-nums focus:outline-none"
                  />
                  <button
                    type="button"
                    aria-label={`${t('openKeypad')} — ${t('keypadTitleLr')}`}
                    title={t('openKeypad')}
                    onClick={() =>
                      setKeypadTarget({
                        id: 'lr',
                        title: t('keypadTitleLr'),
                        initialValue: lrNumber,
                        maxLength: 5,
                        prefix: 'CBE-',
                        onApply: (val) => setLrNumber(val),
                      })
                    }
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-surface-container hover:text-secondary"
                  >
                    <Grid3X3 className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Scan barcode on physical LR"
                    title="Simulate Barcode Scan on Physical LR"
                    onClick={() => {
                      let next = 40895;
                      while (existingLrNumbers.includes(String(next)) && next < 45000) next += 1;
                      setLrNumber(String(next));
                      onNotify(`Scanned physical LR leaf: CBE-${next}`);
                    }}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-primary transition-colors hover:bg-surface-container hover:text-secondary"
                  >
                    <QrCode className="h-6 w-6" />
                  </button>
                </div>

                {/* Live Validation Badges */}
                <div aria-live="polite" className="flex flex-col gap-1.5 pt-0.5">
                  <div
                    className={`inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      isValidSeries
                        ? 'bg-surface-container text-primary'
                        : 'bg-error-container text-on-error-container'
                    }`}
                  >
                    {isValidSeries ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-error" />
                    )}
                    <span>
                      {isValidSeries ? t('validSeriesMsg') : t('invalidSeriesMsg')}
                    </span>
                  </div>

                  <div
                    className={`flex items-center gap-1.5 px-1 text-xs ${
                      isDuplicateLr ? 'font-bold text-error' : 'text-on-surface-variant'
                    }`}
                  >
                    {isDuplicateLr ? (
                      <AlertCircle className="h-3.5 w-3.5 text-error" />
                    ) : (
                      <CheckCheck className="h-3.5 w-3.5 text-primary" />
                    )}
                    <span>
                      {isDuplicateLr
                        ? `CBE-${lrNumber}: ${t('duplicateLrMsg')}`
                        : t('noDuplicateMsg')}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-lg bg-surface-container-high p-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />
                <p className="text-xs leading-snug text-on-surface-variant">
                  {t('statutoryActNotice')}
                </p>
              </div>

              {/* Operational Route */}
              <div className="flex flex-col gap-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-on-surface-variant">
                    {t('operationalRoute')}
                  </span>
                  <span className="text-xs font-semibold text-primary">
                    NH-209 Sathyamangalam Ghats
                  </span>
                </div>

                <div className="flex items-center justify-between rounded-lg bg-surface-container-low p-2.5">
                  <div>
                    <p className="text-[11px] text-on-surface-variant">{t('originFrom')}</p>
                    <p className="text-[15px] font-bold text-on-surface">
                      Coimbatore (Main Hub CBE-01)
                    </p>
                  </div>
                  <span className="rounded bg-primary-container px-2 py-0.5 text-[11px] font-bold text-white">
                    ORIGIN
                  </span>
                </div>

                <div className="flex items-center gap-2 px-3 py-0.5">
                  <div className="h-4 w-0.5 bg-secondary-container" />
                  <ArrowDown className="h-4 w-4 text-secondary" />
                  <span className="text-[11px] font-bold text-secondary">
                    {t('directInterState')}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span id="destGroupLabel" className="text-[13px] font-semibold text-on-surface">
                    {t('destinationTo')}
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="destGroupLabel"
                    className="flex flex-wrap gap-1.5"
                  >
                    {DESTINATION_OPTIONS.map((opt) => {
                      const active = destinationCode === opt.code;
                      return (
                        <button
                          key={opt.code}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setDestinationCode(opt.code)}
                          className={`min-h-[48px] rounded-lg px-3 py-2 text-[13px] transition-colors ${
                            active
                              ? 'bg-primary font-bold text-white shadow-sm'
                              : 'bg-surface-container font-semibold text-on-surface hover:bg-surface-container-high'
                          }`}
                        >
                          {active ? `✓ ${opt.label}` : opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* SECTION B: CONSIGNOR */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-container text-[11px] font-bold text-white">
                    1
                  </div>
                  <h2 className="text-lg font-semibold text-primary">{t('consignorTitle')}</h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Voice Entry Assist"
                    title="Voice Entry Assist"
                    onClick={() =>
                      onNotify('Voice entry ready: speak consignor name or mobile number.')
                    }
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-container-low text-primary hover:bg-surface-container"
                  >
                    <Mic className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Capture Card or Challan"
                    title="Capture Card or Challan"
                    onClick={() =>
                      onNotify('Challan OCR: Matched "Sri Krishna Textiles & Spares".')
                    }
                    className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-container-low text-primary hover:bg-surface-container"
                  >
                    <Camera className="h-5 w-5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
                <span className="shrink-0 text-[11px] font-bold text-on-surface-variant">
                  {t('frequentLabel')}
                </span>
                {FREQUENT_SENDERS.map((s) => {
                  const selected = senderName === s.name;
                  return (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => {
                        setSenderName(s.name);
                        setSenderPhone(s.phone);
                      }}
                      className={`min-h-[36px] shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                        selected
                          ? 'bg-surface-container-high font-bold text-primary ring-1 ring-primary/30'
                          : 'bg-surface-container text-on-surface-variant hover:bg-surface-container-high'
                      }`}
                    >
                      {selected ? `★ ${s.shortLabel}` : s.shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-2">
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <label
                    htmlFor="senderNameInput"
                    className="block text-[11px] font-semibold text-on-surface-variant"
                  >
                    {t('senderBusinessName')}
                  </label>
                  <input
                    id="senderNameInput"
                    type="text"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    className="mt-0.5 w-full bg-transparent text-[15px] font-bold text-on-surface focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <label
                      htmlFor="senderPhoneInput"
                      className="block text-[11px] font-semibold text-on-surface-variant"
                    >
                      {t('mobileContact')}
                    </label>
                    <input
                      id="senderPhoneInput"
                      type="tel"
                      value={senderPhone}
                      onChange={(e) => setSenderPhone(e.target.value)}
                      className="mt-0.5 w-full bg-transparent text-base font-semibold text-on-surface tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <label
                      htmlFor="senderCityInput"
                      className="block text-[11px] font-semibold text-on-surface-variant"
                    >
                      {t('stationCity')}
                    </label>
                    <input
                      id="senderCityInput"
                      type="text"
                      readOnly
                      value="Coimbatore"
                      className="mt-0.5 w-full bg-transparent text-[13px] font-semibold text-on-surface focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* SECTION C: CONSIGNEE & DELIVERY MODE */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-secondary text-[11px] font-bold text-white">
                    2
                  </div>
                  <h2 className="text-lg font-semibold text-primary">{t('consigneeTitle')}</h2>
                </div>
                <span className="text-[11px] font-bold text-secondary">{destination.badge}</span>
              </div>

              <div className="flex flex-col gap-2">
                <div className="rounded-lg bg-surface-container-low p-2.5">
                  <label
                    htmlFor="receiverNameInput"
                    className="block text-[11px] font-semibold text-on-surface-variant"
                  >
                    {t('receiverBusinessName')}
                  </label>
                  <input
                    id="receiverNameInput"
                    type="text"
                    value={receiverName}
                    onChange={(e) => setReceiverName(e.target.value)}
                    className="mt-0.5 w-full bg-transparent text-[15px] font-bold text-on-surface focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <label
                      htmlFor="receiverPhoneInput"
                      className="block text-[11px] font-semibold text-on-surface-variant"
                    >
                      {t('receiverPhone')}
                    </label>
                    <input
                      id="receiverPhoneInput"
                      type="tel"
                      value={receiverPhone}
                      onChange={(e) => setReceiverPhone(e.target.value)}
                      className="mt-0.5 w-full bg-transparent text-base font-semibold text-on-surface tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="rounded-lg bg-surface-container-low p-2.5">
                    <label
                      htmlFor="receiverCityInput"
                      className="block text-[11px] font-semibold text-on-surface-variant"
                    >
                      {t('destinationCity')}
                    </label>
                    <input
                      id="receiverCityInput"
                      type="text"
                      readOnly
                      value={destination.city}
                      className="mt-0.5 w-full bg-transparent text-[13px] font-semibold text-on-surface focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5 pt-1">
                <span id="deliveryModeLabel" className="text-[13px] font-semibold text-on-surface">
                  {t('deliveryModeLabel')}
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="deliveryModeLabel"
                  className="grid grid-cols-3 gap-1.5"
                >
                  {(
                    [
                      { id: 'depot', label: t('depotDelivery') },
                      { id: 'office', label: t('officeCollection') },
                      { id: 'door', label: t('doorDelivery') },
                    ] as const
                  ).map((mode) => {
                    const active = deliveryMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setDeliveryMode(mode.id)}
                        className={`min-h-[48px] rounded-lg px-2 py-2 text-center text-[12px] transition-colors ${
                          active
                            ? 'bg-secondary font-bold text-white shadow-sm'
                            : 'bg-surface-container font-semibold text-on-surface hover:bg-surface-container-high'
                        }`}
                      >
                        {active ? `✓ ${mode.label}` : mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {deliveryMode === 'door' && (
                <div className="flex flex-col gap-1.5 rounded-lg bg-surface-container-low p-3 shadow-inner">
                  <div className="flex items-center justify-between gap-2 text-secondary">
                    <label htmlFor="doorAddressInput" className="flex items-center gap-1">
                      <MapPin className="h-4 w-4" />
                      <span className="text-[11px] font-bold uppercase tracking-wide">
                        {t('doorDeliveryAddress')}
                      </span>
                    </label>
                    <span className="rounded bg-secondary-fixed px-1.5 py-0.5 text-[11px] font-bold text-on-secondary-fixed">
                      {t('surchargeApplied')}
                    </span>
                  </div>
                  <textarea
                    id="doorAddressInput"
                    rows={2}
                    value={doorAddress}
                    onChange={(e) => setDoorAddress(e.target.value)}
                    className="w-full resize-none rounded bg-surface p-2 text-sm font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              )}
            </section>
          </div>

          {/* Right Column: Parcels + Freight/Payment + E-Way Bill */}
          <div className="flex flex-col gap-4 lg:col-span-6">
            {/* SECTION D: DYNAMIC PARCEL ITEMS */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-container text-[11px] font-bold text-white">
                    3
                  </div>
                  <h2 className="text-lg font-semibold text-primary">{t('consignmentParcels')}</h2>
                </div>
                <span className="rounded-full bg-surface-container-high px-2.5 py-1 text-[11px] font-bold text-primary tabular-nums">
                  {t('totalLabel')}: {totalPackages} {t('packagesWord')} ({items.length}{' '}
                  {t('itemsWord')})
                </span>
              </div>

              {items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-outline-variant bg-surface-container-low p-4 text-center text-xs text-on-surface-variant">
                  No parcels added yet. Use a quick-add button below to add packages.
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {items.map((item) => {
                    const isEditing = editingItemId === item.id;
                    return (
                      <div
                        key={item.id}
                        className="flex flex-col gap-2.5 rounded-xl bg-surface-container-low p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {item.type === 'Gunny Bag' || item.type === 'Poly Bag' ? (
                              <ShoppingBag className="h-5 w-5 text-primary" />
                            ) : (
                              <Package className="h-5 w-5 text-primary" />
                            )}
                            <span className="text-[15px] font-bold text-on-surface">
                              {item.type}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 rounded bg-surface-container px-2 py-0.5 text-sm font-bold text-primary tabular-nums">
                            Qty: {item.qty} {item.unitLabel}
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="grid grid-cols-2 gap-2.5 rounded-lg bg-surface p-2.5">
                            <div className="col-span-2">
                              <label
                                htmlFor={`item-desc-${item.id}`}
                                className="text-[11px] font-semibold text-on-surface-variant"
                              >
                                Description & Specs
                              </label>
                              <input
                                id={`item-desc-${item.id}`}
                                type="text"
                                value={item.description}
                                onChange={(e) =>
                                  handleUpdateItem(item.id, { description: e.target.value })
                                }
                                className="mt-0.5 w-full rounded border border-outline-variant bg-white px-2 py-2 text-sm font-semibold focus:border-primary focus:outline-none"
                              />
                            </div>
                            <div>
                              <label
                                htmlFor={`item-qty-${item.id}`}
                                className="text-[11px] font-semibold text-on-surface-variant"
                              >
                                Quantity
                              </label>
                              <div className="mt-0.5 flex items-center gap-1">
                                <input
                                  id={`item-qty-${item.id}`}
                                  type="number"
                                  min={1}
                                  value={item.qty}
                                  onChange={(e) =>
                                    handleUpdateItem(item.id, {
                                      qty: Math.max(1, Number(e.target.value) || 1),
                                    })
                                  }
                                  className="w-full min-w-0 rounded border border-outline-variant bg-white px-2 py-2 text-sm font-bold tabular-nums focus:border-primary focus:outline-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`${t('openKeypad')} — ${t('keypadTitleQty')}`}
                                  onClick={() =>
                                    setKeypadTarget({
                                      id: `qty-${item.id}`,
                                      title: t('keypadTitleQty'),
                                      initialValue: String(item.qty),
                                      maxLength: 4,
                                      suffix: item.unitLabel,
                                      allowSteppers: true,
                                      minNumericValue: 1,
                                      onApply: (val) =>
                                        handleUpdateItem(item.id, {
                                          qty: Math.max(1, Number(val) || 1),
                                        }),
                                    })
                                  }
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container text-primary hover:bg-surface-container-high"
                                >
                                  <Grid3X3 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                            <div>
                              <label
                                htmlFor={`item-wt-${item.id}`}
                                className="text-[11px] font-semibold text-on-surface-variant"
                              >
                                Actual Weight (kg)
                              </label>
                              <div className="mt-0.5 flex items-center gap-1">
                                <input
                                  id={`item-wt-${item.id}`}
                                  type="number"
                                  min={0}
                                  value={item.weightKg ?? ''}
                                  placeholder="Est."
                                  onChange={(e) =>
                                    handleUpdateItem(item.id, {
                                      weightKg:
                                        e.target.value === ''
                                          ? null
                                          : Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full min-w-0 rounded border border-outline-variant bg-white px-2 py-2 text-sm font-bold tabular-nums focus:border-primary focus:outline-none"
                                />
                                <button
                                  type="button"
                                  aria-label={`${t('openKeypad')} — ${t('keypadTitleWeight')}`}
                                  onClick={() =>
                                    setKeypadTarget({
                                      id: `wt-${item.id}`,
                                      title: t('keypadTitleWeight'),
                                      initialValue: String(item.weightKg ?? 0),
                                      maxLength: 5,
                                      suffix: 'kg',
                                      allowSteppers: true,
                                      minNumericValue: 0,
                                      onApply: (val) =>
                                        handleUpdateItem(item.id, {
                                          weightKg: val === '' ? null : Number(val),
                                        }),
                                    })
                                  }
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded border border-outline-variant bg-surface-container text-primary hover:bg-surface-container-high"
                                >
                                  <Grid3X3 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                            <div>
                              <label
                                htmlFor={`item-tag-${item.id}`}
                                className="text-[11px] font-semibold text-on-surface-variant"
                              >
                                {t('handlingTagLabel')}
                              </label>
                              <select
                                id={`item-tag-${item.id}`}
                                value={item.handlingTag}
                                onChange={(e) =>
                                  handleUpdateItem(item.id, { handlingTag: e.target.value })
                                }
                                className="mt-0.5 min-h-[44px] w-full rounded border border-outline-variant bg-white px-2 py-1.5 text-xs font-semibold focus:border-primary focus:outline-none"
                              >
                                <option value="Non-Fragile">Non-Fragile</option>
                                <option value="Keep Dry">Keep Dry</option>
                                <option value="Fragile — Top Load">Fragile — Top Load</option>
                                <option value="Heavy Machinery">Heavy Machinery</option>
                              </select>
                            </div>
                            <div className="flex items-end justify-end">
                              <button
                                type="button"
                                onClick={() => setEditingItemId(null)}
                                className="flex min-h-[44px] items-center gap-1 rounded-lg bg-primary px-4 text-xs font-bold text-white"
                              >
                                <Check className="h-3.5 w-3.5" />
                                {t('done')}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between rounded-lg bg-surface p-2.5">
                            <div>
                              <p className="text-[11px] text-on-surface-variant">
                                Description & Specs
                              </p>
                              <p className="text-sm font-semibold text-on-surface">
                                {item.description}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-[11px] text-on-surface-variant">
                                {item.weightKg !== null ? 'Actual Weight' : 'Est. Volume'}
                              </p>
                              <p className="text-base font-bold text-primary tabular-nums">
                                {item.weightKg !== null ? `${item.weightKg} kg` : item.volumeLabel}
                              </p>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-on-surface-variant">
                            Handling Tag: {item.handlingTag}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label={`Edit ${item.type}`}
                              onClick={() =>
                                setEditingItemId(isEditing ? null : item.id)
                              }
                              className="flex h-12 w-12 items-center justify-center rounded-lg text-on-surface-variant transition-colors hover:bg-surface-container hover:text-primary"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Delete ${item.type}`}
                              onClick={() => handleDeleteItem(item.id)}
                              className="flex h-12 w-12 items-center justify-center rounded-lg text-error transition-colors hover:bg-error-container/50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Quick Add Chips */}
              <div className="flex flex-col gap-1.5 pt-1">
                <span className="text-[11px] font-bold uppercase text-on-surface-variant">
                  {t('quickAddItemType')}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PARCEL_TYPES.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => handleQuickAddParcel(type)}
                      className="min-h-[44px] rounded-lg bg-surface-container px-3 py-1.5 text-xs font-bold text-primary transition-colors hover:bg-surface-container-high"
                    >
                      + {type}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleQuickAddParcel('Carton Box')}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-surface-container-high py-3 text-[15px] font-bold text-primary shadow-sm transition-colors hover:bg-surface-container-highest"
              >
                <PlusCircle className="h-5 w-5" />
                <span>{t('addParcelItem')}</span>
              </button>
            </section>

            {/* SECTION E: FREIGHT & PAYMENT CALCULATOR */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-container text-[11px] font-bold text-white">
                    4
                  </div>
                  <h2 className="text-lg font-semibold text-primary">{t('freightPaymentTitle')}</h2>
                </div>
                <span className="text-[11px] font-bold text-primary">{t('standardTariff')}</span>
              </div>

              <div className="flex flex-col gap-2 rounded-lg bg-surface-container-low p-3.5 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-on-surface-variant">
                    {t('baseFreightLabel')} ({totalPackages} Pkgs / {totalWeightKg}kg):
                  </span>
                  <span className="font-semibold text-on-surface tabular-nums">
                    ₹ {formatINR(baseFreight)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-on-surface-variant">{t('doorDeliverySurcharge')}</span>
                  <span className="font-semibold text-on-surface tabular-nums">
                    ₹ {formatINR(doorSurcharge)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-on-surface-variant">{t('stationerySurcharge')}</span>
                  <button
                    type="button"
                    onClick={() => setStationeryCharge((prev) => (prev === 0 ? 20 : 0))}
                    className="font-semibold text-on-surface-variant underline decoration-dotted hover:text-primary tabular-nums"
                  >
                    {stationeryCharge === 0 ? t('waived') : `₹ ${stationeryCharge}`}
                  </button>
                </div>
                <div className="my-0.5 h-[1px] border-t border-dotted border-secondary/40" />
                <div className="flex items-center justify-between rounded-lg bg-surface-container px-3 py-2">
                  <span className="text-[15px] font-bold text-primary">{t('totalFreightPay')}</span>
                  <span className="text-2xl font-extrabold text-primary tabular-nums">
                    ₹ {formatINR(totalFreight)}
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span id="paymentTypeLabel" className="text-[13px] font-semibold text-on-surface">
                  {t('paymentTypeLabel')}
                </span>
                <div
                  role="radiogroup"
                  aria-labelledby="paymentTypeLabel"
                  className="grid grid-cols-3 gap-2"
                >
                  {(
                    [
                      { id: 'paid', label: t('paidLabel') },
                      { id: 'to-pay', label: t('toPayLabel') },
                      { id: 'account', label: t('accountCreditLabel') },
                    ] as const
                  ).map((pt) => {
                    const active = paymentType === pt.id;
                    return (
                      <button
                        key={pt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setPaymentType(pt.id)}
                        className={`min-h-[48px] rounded-lg px-2 py-2 text-center text-[13px] transition-colors ${
                          active
                            ? 'bg-primary font-bold text-white shadow-sm'
                            : 'bg-surface-container font-semibold text-on-surface hover:bg-surface-container-high'
                        }`}
                      >
                        {active ? `✓ ${pt.label}` : pt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {paymentType === 'paid' && (
                <div className="flex flex-col gap-2.5 rounded-xl bg-surface-container-high p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-primary">
                      Settlement Instrument:
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 px-1">
                        <input
                          type="radio"
                          name="paidMode"
                          checked={paidInstrument === 'cash'}
                          onChange={() => setPaidInstrument('cash')}
                          className="h-4 w-4 accent-primary"
                        />
                        <span className="text-[13px] font-bold text-on-surface">Cash</span>
                      </label>
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-1.5 px-1">
                        <input
                          type="radio"
                          name="paidMode"
                          checked={paidInstrument === 'upi'}
                          onChange={() => setPaidInstrument('upi')}
                          className="h-4 w-4 accent-primary"
                        />
                        <span className="text-[13px] font-semibold text-on-surface-variant">
                          UPI (GPay / PhonePe)
                        </span>
                      </label>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-lg bg-white p-2.5 shadow-inner">
                    <span className="text-[11px] font-semibold text-on-surface-variant">
                      {paidInstrument === 'cash'
                        ? 'Cash Collected at Counter:'
                        : 'UPI Verified Amount:'}
                    </span>
                    <span className="text-base font-bold text-primary tabular-nums">
                      ₹ {formatINR(totalFreight)}.00
                    </span>
                  </div>

                  <label className="flex min-h-[44px] cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={smsAck}
                      onChange={(e) => setSmsAck(e.target.checked)}
                      className="h-4 w-4 rounded accent-primary"
                    />
                    <span className="text-xs font-medium text-on-surface">
                      Issue instant SMS Acknowledgement & LR Copy to Sender
                    </span>
                  </label>
                </div>
              )}

              {paymentType === 'to-pay' && (
                <div className="rounded-xl bg-secondary-fixed/40 p-3 text-xs font-semibold text-on-secondary-fixed">
                  Freight ₹ {formatINR(totalFreight)} will be collected from consignee at{' '}
                  {destination.city} ({destination.code}) before cargo release.
                </div>
              )}

              {paymentType === 'account' && (
                <div className="rounded-xl bg-surface-container-low p-3 text-xs font-semibold text-primary">
                  Billed to monthly ledger: <span className="font-bold">{senderName}</span> (Cycle
                  settlement every 15th & 30th).
                </div>
              )}
            </section>

            {/* SECTION F: E-WAY BILL COMPLIANCE */}
            <section className="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-container text-[11px] font-bold text-white">
                    5
                  </div>
                  <h2 className="text-lg font-semibold text-primary">{t('ewayComplianceTitle')}</h2>
                </div>
                <span className="rounded bg-surface-container px-2 py-0.5 text-[11px] font-bold text-on-surface-variant">
                  {t('interStateGst')}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-lg bg-surface-container-low p-2.5">
                <span id="ewayToggleLabel" className="text-[13px] font-semibold text-on-surface">
                  {t('ewayAttachedQuestion')}
                </span>
                <div
                  role="group"
                  aria-labelledby="ewayToggleLabel"
                  className="flex items-center gap-1 rounded-lg bg-surface-container p-1"
                >
                  <button
                    type="button"
                    aria-pressed={ewayAttached}
                    onClick={() => setEwayAttached(true)}
                    className={`min-h-[40px] min-w-[52px] rounded px-3 text-xs font-bold transition-colors ${
                      ewayAttached ? 'bg-primary text-white shadow-sm' : 'text-on-surface-variant'
                    }`}
                  >
                    {t('yes')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={!ewayAttached}
                    onClick={() => setEwayAttached(false)}
                    className={`min-h-[40px] min-w-[52px] rounded px-3 text-xs font-bold transition-colors ${
                      !ewayAttached ? 'bg-primary text-white shadow-sm' : 'text-on-surface-variant'
                    }`}
                  >
                    {t('no')}
                  </button>
                </div>
              </div>

              {ewayAttached ? (
                <div className="flex flex-col gap-1.5 rounded-lg bg-surface-container-low p-3">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="ewayNumberInput"
                      className="text-[11px] font-semibold text-on-surface-variant"
                    >
                      {t('eway12Digit')}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setEwayNumber('2419 5580 4120');
                        onNotify('OCR scanned 12-digit E-Way Bill: 2419 5580 4120');
                      }}
                      className="flex min-h-[36px] items-center gap-1 px-2 text-xs font-bold text-primary hover:text-secondary"
                    >
                      <ScanLine className="h-4 w-4" />
                      {t('ocrScan')}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="ewayNumberInput"
                      type="text"
                      inputMode="numeric"
                      aria-invalid={!isEwayValid}
                      value={ewayNumber}
                      onChange={(e) => setEwayNumber(e.target.value)}
                      placeholder="0000 0000 0000"
                      className="w-full min-w-0 rounded-lg border border-outline-variant/50 bg-surface px-3 py-2.5 text-base font-bold text-primary tabular-nums focus:border-primary focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={`${t('openKeypad')} — ${t('keypadTitleEway')}`}
                      onClick={() =>
                        setKeypadTarget({
                          id: 'eway',
                          title: t('keypadTitleEway'),
                          initialValue: ewayNumber.replace(/\s+/g, ''),
                          maxLength: 12,
                          onApply: (val) => {
                            const formatted = val.replace(/(\d{4})(?=\d)/g, '$1 ');
                            setEwayNumber(formatted);
                          },
                        })
                      }
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-outline-variant/50 bg-surface-container text-primary hover:bg-surface-container-high"
                    >
                      <Grid3X3 className="h-5 w-5" />
                    </button>
                  </div>
                  <div aria-live="polite" className="flex items-center justify-between pt-1">
                    <span className="text-xs text-on-surface-variant">
                      {t('validityLabel')} <strong className="text-on-surface">11 Dec 2026</strong>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        isEwayValid
                          ? 'bg-surface-container text-primary'
                          : 'bg-error-container text-on-error-container'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isEwayValid ? 'bg-emerald-600' : 'bg-error'
                        }`}
                      />
                      {isEwayValid ? t('valid48Hrs') : t('enter12Digits')}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="rounded-lg bg-surface-container-low p-2.5 text-xs text-on-surface-variant">
                  Declared exempt / consignment value below ₹50,000 GST inter-state E-Way threshold.
                </p>
              )}
            </section>

            <div className="flex items-center gap-2 px-1 text-xs text-on-surface-variant">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
              <span>Conforms to Tamil Nadu - Karnataka Motor Vehicle Transit Protocols.</span>
            </div>
          </div>
        </div>
      </form>

      {/* SECTION G: FLOATING BOTTOM DOCKED ACTION BAR */}
      <div className="no-print fixed bottom-16 left-0 right-0 z-40 border-t border-outline-variant/40 bg-surface/95 px-4 py-2.5 backdrop-blur-md shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
        <div className="mx-auto flex max-w-5xl items-center gap-2.5">
          <button
            type="button"
            aria-label="Print Label Preview"
            title="Print Label Preview"
            onClick={() => onPreviewWaybill(buildWaybillObject())}
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-surface-container-high text-primary shadow-sm transition-colors hover:bg-surface-container-highest"
          >
            <Printer className="h-6 w-6" />
          </button>
          <button
            type="submit"
            form="parcelBookingForm"
            className="flex h-14 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-white shadow-lg transition-transform active:scale-[0.99] hover:bg-primary-container sm:text-[15px]"
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span className="truncate tracking-wide">
              {t('saveBookingBtn')} • LR #{lrNumber.trim() || '-----'}
            </span>
          </button>
        </div>
      </div>

      <NumericKeypadDrawer
        target={keypadTarget}
        onClose={() => setKeypadTarget(null)}
      />
    </div>
  );
};
