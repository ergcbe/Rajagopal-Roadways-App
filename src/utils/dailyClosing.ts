import { jsPDF } from 'jspdf';
import { TripUnit, Waybill } from '../types';
import { BASELINE_SHIFT, INITIAL_WAYBILLS, formatINR } from '../data/initialData';

export interface ShiftTotals {
  totalLRs: number;
  addedLRs: number;
  cartonCount: number;
  gunnyCount: number;
  polyCount: number;
  woodRodCount: number;
  totalPackages: number;
  paidCash: number;
  paidUpi: number;
  paidTotal: number;
  toPayTotal: number;
  accountTotal: number;
  grandTotal: number;
  connectingTotal: number;
  inConnectingTransit: number;
  pendingDriverCash: number;
  settledDriverCash: number;
}

/**
 * Computes live shift totals by adding session waybills beyond INITIAL_WAYBILLS
 * onto BASELINE_SHIFT, and aggregates driver cash reconciliation from trips.
 */
export function computeShiftTotals(waybills: Waybill[], trips: TripUnit[]): ShiftTotals {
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
  const grandTotal = paidTotal + toPayTotal + accountTotal;

  const connectingTotal = BASELINE_SHIFT.connectingTotal + addedConnecting;
  const inConnectingTransit = BASELINE_SHIFT.inConnectingTransit + addedConnecting;

  const pendingDriverCash = trips
    .filter((t) => !t.reconciled)
    .reduce((sum, t) => sum + t.cashToReconcile, 0);
  const settledDriverCash = trips
    .filter((t) => t.reconciled)
    .reduce((sum, t) => sum + t.cashToReconcile, 0);

  return {
    totalLRs,
    addedLRs: addedWaybills.length,
    cartonCount,
    gunnyCount,
    polyCount,
    woodRodCount,
    totalPackages,
    paidCash,
    paidUpi,
    paidTotal,
    toPayTotal,
    accountTotal,
    grandTotal,
    connectingTotal,
    inConnectingTransit,
    pendingDriverCash,
    settledDriverCash,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  // Neutralize spreadsheet formula triggers on non-numeric strings
  const safe =
    typeof value === 'string' && /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toCsvRow(cells: (string | number)[]): string {
  return cells.map(escapeCsvCell).join(',');
}

export interface DailyClosingExportOptions {
  waybills: Waybill[];
  trips: TripUnit[];
  closingSubmitted: boolean;
  shiftDateLabel?: string;
}

/**
 * Builds an RFC-4180 UTF-8 CSV (with BOM) of the shift ledger,
 * driver cash reconciliation, and manifested waybills.
 */
export function buildDailyClosingCsv({
  waybills,
  trips,
  closingSubmitted,
  shiftDateLabel = 'Wed, 09 Dec 2026',
}: DailyClosingExportOptions): string {
  const totals = computeShiftTotals(waybills, trips);
  const lines: string[] = [
    toCsvRow(['RAJAGOPAL ROADWAYS — DAILY CLOSING MANIFEST']),
    toCsvRow(['Corridor', 'Coimbatore – Thalavadi – Chamarajanagar – Nanjangud – Mysore']),
    toCsvRow(['Depot', 'CBE-01 (Coimbatore Main Hub)']),
    toCsvRow(['Supervisor', 'R. Rajesh (CBE-08)']),
    toCsvRow(['Shift Date', shiftDateLabel]),
    toCsvRow(['Closing Status', closingSubmitted ? 'Submitted & Locked' : 'Open']),
    '',
    toCsvRow(['CONSOLIDATED SHIFT LEDGER']),
    toCsvRow(['Metric', 'Amount (INR) / Count']),
    toCsvRow(['Total LR Bookings', totals.totalLRs]),
    toCsvRow(['Total Packages', totals.totalPackages]),
    toCsvRow(['Paid - Counter Cash (INR)', totals.paidCash]),
    toCsvRow(['Paid - UPI (INR)', totals.paidUpi]),
    toCsvRow(['Paid Total (INR)', totals.paidTotal]),
    toCsvRow(['To-Pay Due (INR)', totals.toPayTotal]),
    toCsvRow(['Credit Account (INR)', totals.accountTotal]),
    toCsvRow(['Grand Total Freight (INR)', totals.grandTotal]),
    toCsvRow(['Driver Cash Settled (INR)', totals.settledDriverCash]),
    toCsvRow(['Driver Cash Pending (INR)', totals.pendingDriverCash]),
    '',
    toCsvRow(['DRIVER CASH RECONCILIATION']),
    toCsvRow(['Vehicle Plate', 'Driver', 'Phone', 'Checkpoint', 'Loaded Pkgs', 'To-Pay Cash (INR)', 'Status']),
    ...trips.map((tr) =>
      toCsvRow([
        tr.plate,
        tr.driver,
        tr.driverPhone,
        tr.currentCheckpoint,
        `${tr.loadedPackages}/${tr.capacityPackages}`,
        tr.cashToReconcile,
        tr.reconciled ? 'Settled' : 'Pending',
      ])
    ),
    '',
    toCsvRow(['MANIFESTED WAYBILLS REGISTER']),
    toCsvRow([
      'LR Code',
      'Time',
      'Sender',
      'Receiver',
      'Destination',
      'Delivery Mode',
      'Packages',
      'Weight (kg)',
      'Payment Type',
      'Instrument',
      'Total Freight (INR)',
      'E-Way Bill',
      'Status',
      'Sync State',
    ]),
    ...waybills.map((wb) =>
      toCsvRow([
        wb.lrCode,
        wb.timestampLabel,
        wb.senderName,
        wb.receiverName,
        `${wb.destinationCity} (${wb.destinationCode})`,
        wb.deliveryMode,
        wb.totalPackages,
        wb.totalWeightKg,
        wb.paymentType,
        wb.paidInstrument ?? '-',
        wb.totalFreight,
        wb.ewayAttached ? wb.ewayNumber || 'Attached' : 'Exempt/No',
        wb.status,
        wb.synced ? 'Synced' : 'Queued Offline',
      ])
    ),
  ];

  return `\ufeff${lines.join('\r\n')}`;
}

export function downloadDailyClosingCsv(options: DailyClosingExportOptions): string {
  const filename = 'rajagopal-daily-closing-2026-12-09.csv';
  const csv = buildDailyClosingCsv(options);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 100);
  return filename;
}

/**
 * Generates a structured jsPDF document for the Daily Closing Manifest.
 * Uses ASCII "Rs." currency formatting compatible with standard PDF Helvetica fonts.
 */
export function buildDailyClosingPdfDoc({
  waybills,
  trips,
  closingSubmitted,
  shiftDateLabel = 'Wed, 09 Dec 2026',
}: DailyClosingExportOptions): jsPDF {
  const totals = computeShiftTotals(waybills, trips);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 14;

  const ensurePageSpace = (neededMm: number) => {
    if (y + neededMm > 282) {
      doc.addPage();
      y = 16;
    }
  };

  // Royal Blue Header Bar
  doc.setFillColor(0, 47, 129);
  doc.rect(10, 10, pageWidth - 20, 24, 'F');
  doc.setFillColor(223, 33, 96);
  doc.rect(10, 34, pageWidth - 20, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('RAJAGOPAL ROADWAYS — DAILY CLOSING MANIFEST', 14, 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Coimbatore - Thalavadi - Chamarajanagar - Nanjangud - Mysore (NH-209)', 14, 25);
  doc.text(
    `Depot: CBE-01  |  Supervisor: R. Rajesh (CBE-08)  |  ${shiftDateLabel}  |  Status: ${
      closingSubmitted ? 'SUBMITTED' : 'OPEN'
    }`,
    14,
    30
  );

  y = 44;

  // Consolidated Shift Ledger Section
  doc.setTextColor(0, 47, 129);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Consolidated Shift Ledger', 12, y);
  y += 5;

  const summaryRows: [string, string][] = [
    ['Total LR Bookings', `${totals.totalLRs} LRs (${totals.totalPackages} Packages)`],
    ['Paid - Counter Cash', `Rs. ${formatINR(totals.paidCash)}`],
    ['Paid - UPI (GPay / PhonePe)', `Rs. ${formatINR(totals.paidUpi)}`],
    ['To-Pay Due (Depot Collection)', `Rs. ${formatINR(totals.toPayTotal)}`],
    ['Credit Account (Monthly Ledger)', `Rs. ${formatINR(totals.accountTotal)}`],
    ['Grand Total Shift Freight', `Rs. ${formatINR(totals.grandTotal)}`],
  ];

  doc.setFontSize(9.5);
  for (const [idx, [label, val]] of summaryRows.entries()) {
    ensurePageSpace(7);
    const isTotal = idx === summaryRows.length - 1;
    doc.setFillColor(isTotal ? 220 : idx % 2 === 0 ? 239 : 248, isTotal ? 233 : idx % 2 === 0 ? 244 : 249, 255);
    doc.rect(12, y - 4, pageWidth - 24, 6.5, 'F');
    doc.setTextColor(isTotal ? 0 : 11, isTotal ? 47 : 28, isTotal ? 129 : 48);
    doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
    doc.text(label, 15, y);
    doc.setFont('helvetica', 'bold');
    doc.text(val, pageWidth - 15, y, { align: 'right' });
    y += 6.8;
  }

  y += 5;
  ensurePageSpace(20);

  // Driver Cash Reconciliation Section
  doc.setTextColor(184, 0, 74);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(
    `2. Driver Cash Reconciliation (Pending: Rs. ${formatINR(totals.pendingDriverCash)})`,
    12,
    y
  );
  y += 5;

  doc.setFontSize(9);
  for (const [idx, tr] of trips.entries()) {
    ensurePageSpace(8);
    doc.setFillColor(idx % 2 === 0 ? 239 : 248, idx % 2 === 0 ? 244 : 249, 255);
    doc.rect(12, y - 4, pageWidth - 24, 6.5, 'F');
    doc.setTextColor(11, 28, 48);
    doc.setFont('helvetica', 'bold');
    doc.text(`${tr.plate} — ${tr.driver}`, 15, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`${tr.currentCheckpoint} (${tr.loadedPackages}/${tr.capacityPackages} Pkgs)`, 92, y);
    doc.setFont('helvetica', 'bold');
    doc.text(
      `Rs. ${formatINR(tr.cashToReconcile)} [${tr.reconciled ? 'Settled' : 'Pending'}]`,
      pageWidth - 15,
      y,
      { align: 'right' }
    );
    y += 6.8;
  }

  y += 5;
  ensurePageSpace(20);

  // Waybill Register Section
  doc.setTextColor(0, 47, 129);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`3. Manifested Waybills in Current Register (${waybills.length})`, 12, y);
  y += 5;

  doc.setFontSize(8.5);
  for (const [idx, wb] of waybills.entries()) {
    ensurePageSpace(8);
    doc.setFillColor(idx % 2 === 0 ? 239 : 248, idx % 2 === 0 ? 244 : 249, 255);
    doc.rect(12, y - 4, pageWidth - 24, 6.5, 'F');
    doc.setTextColor(0, 47, 129);
    doc.setFont('helvetica', 'bold');
    doc.text(wb.lrCode, 15, y);
    doc.setTextColor(11, 28, 48);
    doc.setFont('helvetica', 'normal');
    const summaryText = `${wb.senderName.slice(0, 22)} -> ${wb.destinationCity} (${wb.totalPackages} Pkgs)`;
    doc.text(summaryText, 40, y);
    doc.setFont('helvetica', 'bold');
    const payTag =
      wb.paymentType === 'paid'
        ? `Paid/${wb.paidInstrument?.toUpperCase() ?? 'CASH'}`
        : wb.paymentType === 'to-pay'
          ? 'To-Pay'
          : 'Account';
    doc.text(`Rs. ${formatINR(wb.totalFreight)} (${payTag})`, pageWidth - 15, y, {
      align: 'right',
    });
    y += 6.8;
  }

  return doc;
}

export function exportDailyClosingPdf(options: DailyClosingExportOptions): string {
  const filename = 'rajagopal-daily-closing-2026-12-09.pdf';
  const doc = buildDailyClosingPdfDoc(options);
  doc.save(filename);
  return filename;
}
