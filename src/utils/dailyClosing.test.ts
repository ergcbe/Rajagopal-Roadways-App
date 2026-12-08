import { describe, expect, it } from 'vitest';
import {
  BASELINE_SHIFT,
  INITIAL_TRIPS,
  INITIAL_WAYBILLS,
} from '../data/initialData';
import { Waybill } from '../types';
import {
  buildDailyClosingCsv,
  buildDailyClosingPdfDoc,
  computeShiftTotals,
} from './dailyClosing';

function makeSampleWaybill(overrides: Partial<Waybill> = {}): Waybill {
  return {
    id: 'wb-40895-test',
    lrNumber: '40895',
    lrCode: 'CBE-40895',
    createdAt: '2026-12-09T10:30:00',
    timestampLabel: '10:30 AM',
    origin: 'Coimbatore (Main Hub CBE-01)',
    destinationCode: 'MYS',
    destinationCity: 'Mysuru',
    senderName: 'Sri Krishna Textiles & Spares',
    senderPhone: '98430 11224',
    receiverName: 'Mysuru Power Loom Works',
    receiverPhone: '94481 99201',
    deliveryMode: 'door',
    doorAddress: 'Plot 14-B, Hebbal 2nd Stage, Mysuru',
    items: [
      {
        id: 'i-test-1',
        type: 'Carton Box',
        qty: 4,
        unitLabel: 'Boxes',
        description: 'Textile Spares',
        weightKg: 80,
        volumeLabel: 'Standard',
        handlingTag: 'Non-Fragile',
      },
      {
        id: 'i-test-2',
        type: 'Gunny Bag',
        qty: 2,
        unitLabel: 'Bags',
        description: 'Cotton Spools',
        weightKg: null,
        volumeLabel: 'Medium Sack',
        handlingTag: 'Keep Dry',
      },
    ],
    totalPackages: 6,
    totalWeightKg: 110,
    baseFreight: 850,
    doorSurcharge: 150,
    stationeryCharge: 0,
    totalFreight: 1000,
    paymentType: 'paid',
    paidInstrument: 'cash',
    ewayAttached: true,
    ewayNumber: '2418 9032 1104',
    status: 'Booked & Manifested',
    subtitle: 'Sender: Sri Krishna Textiles & Spares',
    detailLine: 'Coimbatore ➔ Mysuru (6 Pkgs • Door Delivery)',
    synced: true,
    smsAck: true,
    ...overrides,
  };
}

describe('dailyClosing calculations and exports', () => {
  it('computes baseline shift totals accurately when only initial waybills exist', () => {
    const totals = computeShiftTotals(INITIAL_WAYBILLS, INITIAL_TRIPS);

    expect(totals.totalLRs).toBe(BASELINE_SHIFT.totalLRs);
    expect(totals.totalPackages).toBe(412);
    expect(totals.paidCash).toBe(28000);
    expect(totals.paidUpi).toBe(18800);
    expect(totals.paidTotal).toBe(46800);
    expect(totals.toPayTotal).toBe(28450);
    expect(totals.accountTotal).toBe(9000);
    expect(totals.grandTotal).toBe(84250);
    expect(totals.pendingDriverCash).toBe(22250);
    expect(totals.settledDriverCash).toBe(5750);
  });

  it('adds Paid (Cash/UPI), To-Pay, Account, and Connecting deltas from new bookings', () => {
    const addedBookings: Waybill[] = [
      makeSampleWaybill({
        id: 'wb-cash',
        lrNumber: '40895',
        lrCode: 'CBE-40895',
        paymentType: 'paid',
        paidInstrument: 'cash',
        totalFreight: 1000,
      }),
      makeSampleWaybill({
        id: 'wb-upi',
        lrNumber: '40896',
        lrCode: 'CBE-40896',
        paymentType: 'paid',
        paidInstrument: 'upi',
        totalFreight: 500,
        destinationCode: 'CONN',
        totalPackages: 3,
        items: [
          {
            id: 'i-p',
            type: 'Poly Bag',
            qty: 3,
            unitLabel: 'Bags',
            description: 'Yarn',
            weightKg: 30,
            volumeLabel: 'Medium',
            handlingTag: 'Non-Fragile',
          },
        ],
      }),
      makeSampleWaybill({
        id: 'wb-topay',
        lrNumber: '40897',
        lrCode: 'CBE-40897',
        paymentType: 'to-pay',
        paidInstrument: undefined,
        totalFreight: 750,
      }),
    ];

    const totals = computeShiftTotals(
      [...addedBookings, ...INITIAL_WAYBILLS],
      INITIAL_TRIPS
    );

    expect(totals.totalLRs).toBe(151);
    expect(totals.paidCash).toBe(29000);
    expect(totals.paidUpi).toBe(19300);
    expect(totals.toPayTotal).toBe(29200);
    expect(totals.grandTotal).toBe(86500);
    expect(totals.connectingTotal).toBe(35);
    expect(totals.inConnectingTransit).toBe(17);
  });

  it('builds an RFC-4180 UTF-8 CSV with BOM, totals, drivers, waybills, and safe escaping', () => {
    const wb = makeSampleWaybill({
      senderName: '=CMD("danger"), "Textiles"',
    });
    const csv = buildDailyClosingCsv({
      waybills: [wb, ...INITIAL_WAYBILLS],
      trips: INITIAL_TRIPS,
      closingSubmitted: true,
    });

    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toContain('RAJAGOPAL ROADWAYS — DAILY CLOSING MANIFEST');
    expect(csv).toContain('Closing Status,Submitted & Locked');
    expect(csv).toContain('Total LR Bookings,149');
    expect(csv).toContain('Grand Total Freight (INR),85250');
    expect(csv).toContain('TN 38 AB 4219,K. Shanmugam');
    expect(csv).toContain('CBE-40895');
    // Formula prefix neutralized and quotes escaped cleanly
    expect(csv).toContain('"\'=CMD(""danger""), ""Textiles"""');
  });

  it('generates a valid binary PDF document containing Daily Closing manifest data', () => {
    const wb = makeSampleWaybill();
    const doc = buildDailyClosingPdfDoc({
      waybills: [wb, ...INITIAL_WAYBILLS],
      trips: INITIAL_TRIPS,
      closingSubmitted: false,
    });

    const buffer = doc.output('arraybuffer');
    const bytes = new Uint8Array(buffer);
    const header = String.fromCharCode(...bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(1000);
  });
});
