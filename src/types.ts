export type TabId = 'dashboard' | 'new-booking' | 'track-lr' | 'trips' | 'accounts';

export type DestinationCode = 'THL' | 'CMR' | 'NJG' | 'MYS' | 'CONN';

export type DeliveryMode = 'depot' | 'office' | 'door';

export type PaymentType = 'paid' | 'to-pay' | 'account';

export type PaidInstrument = 'cash' | 'upi';

export type ParcelType =
  | 'Carton Box'
  | 'Poly Bag'
  | 'Gunny Bag'
  | 'Wooden Box'
  | 'Rod (Length)'
  | 'Other';

export interface ParcelItem {
  id: string;
  type: ParcelType;
  qty: number;
  unitLabel: string;
  description: string;
  weightKg: number | null;
  volumeLabel: string;
  handlingTag: string;
}

export type WaybillStatus =
  | 'Booked & Manifested'
  | 'In Transit'
  | 'Received At CMR'
  | 'Connecting Transit'
  | 'Connecting Mysuru'
  | 'Delivered';

export interface Waybill {
  id: string;
  lrNumber: string; // e.g. "40895"
  lrCode: string; // e.g. "CBE-40895"
  createdAt: string;
  timestampLabel: string;
  origin: string;
  destinationCode: DestinationCode;
  destinationCity: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  deliveryMode: DeliveryMode;
  doorAddress?: string;
  items: ParcelItem[];
  totalPackages: number;
  totalWeightKg: number;
  baseFreight: number;
  doorSurcharge: number;
  stationeryCharge: number;
  totalFreight: number;
  paymentType: PaymentType;
  paidInstrument?: PaidInstrument;
  ewayAttached: boolean;
  ewayNumber?: string;
  status: WaybillStatus;
  subtitle: string;
  detailLine: string;
  synced: boolean;
  smsAck: boolean;
}

export interface LogisticsException {
  id: string;
  lrNumber: string;
  title: string;
  detail: string;
  actionLabel: 'Hold' | 'Retry' | 'Verify';
  severity: 'warning' | 'danger';
  resolved: boolean;
  resolutionNote?: string;
}

export interface DepotNode {
  code: 'THL' | 'CMR' | 'NJG' | 'MYS';
  name: string;
  subtitle: string;
  packages: number;
  subRight: string;
  footerLeft: string;
  footerRight: string;
  badgeTone: 'primary' | 'secondary' | 'tint' | 'deep';
  highlightRight?: boolean;
}

export interface TripUnit {
  id: string;
  plate: string;
  driver: string;
  driverPhone: string;
  routeStatus: string;
  currentCheckpoint: string;
  eta: string;
  loadedPackages: number;
  capacityPackages: number;
  cashToReconcile: number;
  reconciled: boolean;
}

export interface FrequentSender {
  name: string;
  shortLabel: string;
  phone: string;
  city: string;
}

export interface DestinationOption {
  code: DestinationCode;
  label: string;
  city: string;
  badge: string;
  baseRatePerPkg: number;
}
