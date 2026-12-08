import {
  DepotNode,
  DestinationCode,
  DestinationOption,
  FrequentSender,
  LogisticsException,
  ParcelItem,
  ParcelType,
  TripUnit,
  Waybill,
} from '../types';

export const DESTINATION_OPTIONS: DestinationOption[] = [
  { code: 'THL', label: 'Thalavadi (THL)', city: 'Thalavadi', badge: 'THALAVADI DELIVERY', baseRatePerPkg: 95 },
  { code: 'CMR', label: 'Chamarajanagar (CMR)', city: 'Chamarajanagar', badge: 'CHAMARAJANAGAR DELIVERY', baseRatePerPkg: 115 },
  { code: 'NJG', label: 'Nanjangud (NJG)', city: 'Nanjangud', badge: 'NANJANGUD DELIVERY', baseRatePerPkg: 130 },
  { code: 'MYS', label: 'Mysuru (Direct MYS)', city: 'Mysuru', badge: 'MYSURU DELIVERY', baseRatePerPkg: 140 },
  { code: 'CONN', label: 'Beyond Mysuru (Connecting)', city: 'Hassan / Hubballi', badge: 'CONNECTING FORWARDING', baseRatePerPkg: 175 },
];

export const FREQUENT_SENDERS: FrequentSender[] = [
  { name: 'Sri Krishna Textiles & Spares', shortLabel: 'Sri Krishna Textiles (98430...)', phone: '98430 11224', city: 'Coimbatore' },
  { name: 'Lakshmi Yarn Traders', shortLabel: 'Lakshmi Yarn Traders', phone: '98422 54190', city: 'Coimbatore' },
  { name: 'PSG Industrial Textiles', shortLabel: 'PSG Industrial Textiles', phone: '94431 77812', city: 'Coimbatore' },
];

export const INITIAL_WAYBILLS: Waybill[] = [
  {
    id: 'wb-40892',
    lrNumber: '40892',
    lrCode: 'CBE-40892',
    createdAt: '2026-12-09T10:14:00',
    timestampLabel: '10:14 AM',
    origin: 'Coimbatore (Main Hub CBE-01)',
    destinationCode: 'MYS',
    destinationCity: 'Mysuru',
    senderName: 'Kovai Loom Spares',
    senderPhone: '98431 20019',
    receiverName: 'VRL Logistics Counter',
    receiverPhone: '94480 41002',
    deliveryMode: 'depot',
    items: [
      { id: 'i-1', type: 'Carton Box', qty: 6, unitLabel: 'Boxes', description: 'Loom Gear Assembly', weightKg: 95, volumeLabel: 'Standard', handlingTag: 'Non-Fragile' },
    ],
    totalPackages: 6,
    totalWeightKg: 95,
    baseFreight: 1450,
    doorSurcharge: 0,
    stationeryCharge: 0,
    totalFreight: 1450,
    paymentType: 'paid',
    paidInstrument: 'upi',
    ewayAttached: true,
    ewayNumber: '2418 9031 8821',
    status: 'Connecting Mysuru',
    subtitle: 'VRL Logistics Handover Ref #MYS-8821',
    detailLine: 'Coimbatore ➔ Mysuru Terminus',
    synced: true,
    smsAck: true,
  },
  {
    id: 'wb-40889',
    lrNumber: '40889',
    lrCode: 'CBE-40889',
    createdAt: '2026-12-09T09:58:00',
    timestampLabel: '09:58 AM',
    origin: 'Coimbatore (Main Hub CBE-01)',
    destinationCode: 'CONN',
    destinationCity: 'Hassan',
    senderName: 'Annapoorna Agro Mills',
    senderPhone: '98940 77112',
    receiverName: 'Hassan City Center Depot',
    receiverPhone: '94483 11904',
    deliveryMode: 'depot',
    items: [
      { id: 'i-2', type: 'Gunny Bag', qty: 4, unitLabel: 'Bags', description: 'Coffee Hulling Parts', weightKg: 70, volumeLabel: 'Medium Sack', handlingTag: 'Keep Dry' },
    ],
    totalPackages: 4,
    totalWeightKg: 70,
    baseFreight: 820,
    doorSurcharge: 0,
    stationeryCharge: 0,
    totalFreight: 820,
    paymentType: 'to-pay',
    ewayAttached: false,
    status: 'Connecting Transit',
    subtitle: 'Destination: Hassan City Center Depot',
    detailLine: 'Forwarder: SRS Inter-state #SR-409',
    synced: true,
    smsAck: true,
  },
  {
    id: 'wb-40881',
    lrNumber: '40881',
    lrCode: 'CBE-40881',
    createdAt: '2026-12-09T09:30:00',
    timestampLabel: '09:30 AM',
    origin: 'Coimbatore (Main Hub CBE-01)',
    destinationCode: 'CMR',
    destinationCity: 'Chamarajanagar',
    senderName: 'Pollachi Spice Exports',
    senderPhone: '98425 88320',
    receiverName: 'S. Murugan (Depot Agent)',
    receiverPhone: '94482 30981',
    deliveryMode: 'depot',
    items: [
      { id: 'i-3', type: 'Gunny Bag', qty: 6, unitLabel: 'Bags', description: 'Spices / Agro Machinery', weightKg: 140, volumeLabel: 'Large Sack', handlingTag: 'Keep Dry' },
    ],
    totalPackages: 6,
    totalWeightKg: 140,
    baseFreight: 2100,
    doorSurcharge: 0,
    stationeryCharge: 0,
    totalFreight: 2100,
    paymentType: 'to-pay',
    ewayAttached: true,
    ewayNumber: '2418 7702 3391',
    status: 'Received At CMR',
    subtitle: 'Custody Signed by S. Murugan (Depot Agent)',
    detailLine: '6 Gunny Bags • Spices / Agro Machinery',
    synced: true,
    smsAck: true,
  },
  {
    id: 'wb-40875',
    lrNumber: '40875',
    lrCode: 'CBE-40875',
    createdAt: '2026-12-09T08:45:00',
    timestampLabel: '08:45 AM',
    origin: 'Coimbatore (Main Hub CBE-01)',
    destinationCode: 'NJG',
    destinationCity: 'Nanjangud',
    senderName: 'PSG Industrial Textiles, Peelamedu',
    senderPhone: '94431 77812',
    receiverName: 'Sri Nanjundeshwara Weaving',
    receiverPhone: '94489 65410',
    deliveryMode: 'office',
    items: [
      { id: 'i-4', type: 'Poly Bag', qty: 3, unitLabel: 'Rolls', description: 'Polyester Warp Yarn', weightKg: 48, volumeLabel: 'Medium Roll', handlingTag: 'Non-Fragile' },
    ],
    totalPackages: 3,
    totalWeightKg: 48,
    baseFreight: 680,
    doorSurcharge: 0,
    stationeryCharge: 0,
    totalFreight: 680,
    paymentType: 'account',
    ewayAttached: false,
    status: 'Booked & Manifested',
    subtitle: 'Sender: PSG Industrial Textiles, Peelamedu',
    detailLine: 'Consignee: Sri Nanjundeshwara Weaving',
    synced: true,
    smsAck: false,
  },
];

export const INITIAL_EXCEPTIONS: LogisticsException[] = [
  {
    id: 'exc-1',
    lrNumber: '40812',
    title: 'LR #40812 • Consignee Unreachable',
    detail: 'Nanjangud Industrial Area • 3 Call Attempts',
    actionLabel: 'Hold',
    severity: 'warning',
    resolved: false,
  },
  {
    id: 'exc-2',
    lrNumber: '40845',
    title: 'LR #40845 • Thalavadi Depot Held',
    detail: 'Checkpost clearance stamp awaiting officer',
    actionLabel: 'Retry',
    severity: 'warning',
    resolved: false,
  },
  {
    id: 'exc-3',
    lrNumber: '40288',
    title: 'LR #40288 • Fare Cash Discrepancy',
    detail: '₹175 Expected vs ₹150 Collected (-₹25)',
    actionLabel: 'Verify',
    severity: 'danger',
    resolved: false,
  },
];

export const INITIAL_DEPOTS: DepotNode[] = [
  {
    code: 'THL',
    name: 'Thalavadi Mountain Depot',
    subtitle: 'Ghat corridor sorting point',
    packages: 42,
    subRight: '38 Loaded / 4 Recv',
    footerLeft: 'Departed CBE: 07:15 AM',
    footerRight: 'Scheduled Clear 10:30 AM',
    badgeTone: 'primary',
  },
  {
    code: 'CMR',
    name: 'Chamarajanagar Depot',
    subtitle: 'Platform 2 Cargo Unloading',
    packages: 86,
    subRight: 'Vehicle KA 09 EA 8820',
    footerLeft: 'Unloading in Progress (46/86)',
    footerRight: 'Bay 2 Allocated',
    badgeTone: 'secondary',
    highlightRight: true,
  },
  {
    code: 'NJG',
    name: 'Nanjangud Industrial Hub',
    subtitle: 'Vehicle TN 38 AB 4219 Approaching',
    packages: 64,
    subRight: 'ETA 45 Mins',
    footerLeft: 'Driver: K. Shanmugam',
    footerRight: 'Active GPS Signal',
    badgeTone: 'tint',
  },
  {
    code: 'MYS',
    name: 'Mysuru Central Terminus',
    subtitle: 'Hubballi/Hassan interconnect terminal',
    packages: 188,
    subRight: '32 For Forwarding',
    footerLeft: 'Receiving Manifest #0921 Ready',
    footerRight: 'Depot Open',
    badgeTone: 'deep',
    highlightRight: true,
  },
];

export const INITIAL_TRIPS: TripUnit[] = [
  {
    id: 'trip-1',
    plate: 'TN 38 AB 4219',
    driver: 'K. Shanmugam',
    driverPhone: '98422 10394',
    routeStatus: 'Approaching Nanjangud (NH-209)',
    currentCheckpoint: 'Nanjangud Industrial Hub',
    eta: '45 mins to MYS',
    loadedPackages: 146,
    capacityPackages: 180,
    cashToReconcile: 12450,
    reconciled: false,
  },
  {
    id: 'trip-2',
    plate: 'KA 09 EA 8820',
    driver: 'M. Basavaraju',
    driverPhone: '94481 77210',
    routeStatus: 'Platform 2 Unloading',
    currentCheckpoint: 'Chamarajanagar Depot',
    eta: '1 hr 40 mins to MYS',
    loadedPackages: 162,
    capacityPackages: 180,
    cashToReconcile: 9800,
    reconciled: false,
  },
  {
    id: 'trip-3',
    plate: 'TN 43 C 1104',
    driver: 'S. Arumugam',
    driverPhone: '98947 33219',
    routeStatus: 'Crossing Thalavadi Ghat',
    currentCheckpoint: 'Thalavadi Mountain Depot',
    eta: '2 hrs 50 mins to MYS',
    loadedPackages: 104,
    capacityPackages: 150,
    cashToReconcile: 5750,
    reconciled: true,
  },
];

// Baseline shift aggregates matching the Dashboard design BEFORE new user bookings
export const BASELINE_SHIFT = {
  totalLRs: 148,
  totalPackages: 412,
  cartonCount: 230,
  gunnyCount: 110,
  polyCount: 48,
  woodRodCount: 24,
  paidTotal: 46800,
  paidCash: 28000,
  paidUpi: 18800,
  toPayTotal: 28450,
  accountTotal: 9000,
  connectingTotal: 32,
  handoverDone: 18,
  inConnectingTransit: 14,
  pendingCustody: 14,
};

export function getDestinationOption(code: DestinationCode): DestinationOption {
  return DESTINATION_OPTIONS.find((d) => d.code === code) ?? DESTINATION_OPTIONS[3];
}

export function getUnitLabelForParcelType(type: ParcelType): string {
  switch (type) {
    case 'Carton Box':
      return 'Boxes';
    case 'Gunny Bag':
    case 'Poly Bag':
      return 'Bags';
    case 'Wooden Box':
      return 'Crates';
    case 'Rod (Length)':
      return 'Bundles';
    default:
      return 'Units';
  }
}

export function calculateBaseFreight(items: ParcelItem[], destinationCode: DestinationCode): number {
  const dest = getDestinationOption(destinationCode);
  const totalPkgs = items.reduce((sum, item) => sum + Math.max(0, item.qty), 0);
  const totalWeight = items.reduce((sum, item) => sum + (item.weightKg ?? item.qty * 15), 0);
  if (totalPkgs === 0) return 0;

  // Matches the prototype example: 6 pkgs / ~110 effective kg to Mysuru => ₹850
  const pkgComponent = totalPkgs * Math.round(dest.baseRatePerPkg * 0.72);
  const weightComponent = Math.round(totalWeight * 2.2);
  const raw = Math.max(150, pkgComponent + weightComponent);
  return Math.round(raw / 10) * 10;
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN').format(Math.round(amount));
}
