import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  LogisticsException,
  TabId,
  TripUnit,
  Waybill,
  WaybillStatus,
} from './types';
import {
  INITIAL_DEPOTS,
  INITIAL_EXCEPTIONS,
  INITIAL_TRIPS,
  INITIAL_WAYBILLS,
} from './data/initialData';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { DashboardView } from './components/DashboardView';
import { NewBookingView } from './components/NewBookingView';
import { TrackLrView } from './components/TrackLrView';
import { TripsView } from './components/TripsView';
import { AccountsView } from './components/AccountsView';
import { WaybillReceiptModal } from './components/WaybillReceiptModal';
import { useI18n } from './i18n/I18nContext';

const STORAGE_KEY = 'rajagopal_roadways_state_v1';

interface PersistedState {
  waybills: Waybill[];
  exceptions: LogisticsException[];
  trips: TripUnit[];
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedState;
      if (Array.isArray(parsed.waybills) && Array.isArray(parsed.exceptions) && Array.isArray(parsed.trips)) {
        return parsed;
      }
    }
  } catch {
    // Ignore storage parse errors and use defaults
  }
  return {
    waybills: INITIAL_WAYBILLS,
    exceptions: INITIAL_EXCEPTIONS,
    trips: INITIAL_TRIPS,
  };
}

export function App() {
  const { t } = useI18n();
  const [initial] = useState<PersistedState>(() => loadInitialState());
  const [activeTab, setActiveTab] = useState<TabId>('dashboard');
  const [isOnline, setIsOnline] = useState(true);
  const [waybills, setWaybills] = useState<Waybill[]>(initial.waybills);
  const [exceptions, setExceptions] = useState<LogisticsException[]>(initial.exceptions);
  const [trips, setTrips] = useState<TripUnit[]>(initial.trips);
  const [highlightedPlate, setHighlightedPlate] = useState<string | null>(null);
  const [receiptWaybill, setReceiptWaybill] = useState<Waybill | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ waybills, exceptions, trips })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [waybills, exceptions, trips]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  };

  const queuedCount = waybills.filter((w) => !w.synced).length;
  const unresolvedExceptions = exceptions.filter((e) => !e.resolved).length;

  const handleSaveBooking = (newWaybill: Waybill) => {
    setWaybills((prev) => [newWaybill, ...prev]);
    setReceiptWaybill(newWaybill);
    showToast(
      isOnline
        ? `Saved ${newWaybill.lrCode} — Dashboard & Register updated.`
        : `Saved ${newWaybill.lrCode} offline — queued for sync.`
    );
  };

  const handleSyncQueued = () => {
    setWaybills((prev) => prev.map((w) => ({ ...w, synced: true })));
    showToast('All queued offline waybills synced to Coimbatore Hub.');
  };

  const handleResolveException = (id: string, note: string) => {
    setExceptions((prev) =>
      prev.map((exc) => (exc.id === id ? { ...exc, resolved: true, resolutionNote: note } : exc))
    );
    showToast('Exception marked resolved.');
  };

  const handleUpdateWaybillStatus = (id: string, status: WaybillStatus) => {
    setWaybills((prev) => prev.map((w) => (w.id === id ? { ...w, status } : w)));
    showToast(`Updated LR status to ${status}.`);
  };

  const handleAcknowledgeHandover = (tripId: string) => {
    setTrips((prev) =>
      prev.map((t) => (t.id === tripId ? { ...t, reconciled: true } : t))
    );
    showToast('Handover & driver cash reconciled.');
  };

  const handleSelectTripPlate = (plate: string) => {
    setHighlightedPlate(plate);
    setActiveTab('trips');
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2.5 focus:text-xs focus:font-bold focus:text-white focus:shadow-lg"
      >
        {t('skipToContent')}
      </a>
      <Header
        isOnline={isOnline}
        queuedCount={queuedCount}
        onToggleOnline={() => {
          setIsOnline((prev) => {
            const next = !prev;
            showToast(
              next
                ? 'Network reconnected — ready to sync.'
                : 'Switched to Offline Buffer mode.'
            );
            return next;
          });
        }}
        onSyncQueued={handleSyncQueued}
        onGoHome={() => setActiveTab('dashboard')}
      />

      <main id="main-content" tabIndex={-1} className="w-full focus:outline-none">
        {activeTab === 'dashboard' && (
          <DashboardView
            waybills={waybills}
            exceptions={exceptions}
            depots={INITIAL_DEPOTS}
            trips={trips}
            onNavigate={setActiveTab}
            onSelectTripPlate={handleSelectTripPlate}
            onOpenReceipt={setReceiptWaybill}
            onResolveException={handleResolveException}
          />
        )}

        {activeTab === 'new-booking' && (
          <NewBookingView
            existingLrNumbers={waybills.map((w) => w.lrNumber)}
            isOnline={isOnline}
            onSaveBooking={handleSaveBooking}
            onPreviewWaybill={setReceiptWaybill}
            onNotify={showToast}
          />
        )}

        {activeTab === 'track-lr' && (
          <TrackLrView
            waybills={waybills}
            onOpenReceipt={setReceiptWaybill}
            onUpdateStatus={handleUpdateWaybillStatus}
          />
        )}

        {activeTab === 'trips' && (
          <TripsView
            trips={trips}
            depots={INITIAL_DEPOTS}
            waybills={waybills}
            highlightedPlate={highlightedPlate}
            onAcknowledgeHandover={handleAcknowledgeHandover}
            onOpenReceipt={setReceiptWaybill}
          />
        )}

        {activeTab === 'accounts' && (
          <AccountsView
            waybills={waybills}
            trips={trips}
            onAcknowledgeHandover={handleAcknowledgeHandover}
            onNotify={showToast}
          />
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="no-print fixed left-1/2 top-3 z-[80] flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-on-surface px-4 py-2 text-xs font-bold text-white shadow-xl"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <BottomNav
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab !== 'trips') setHighlightedPlate(null);
          setActiveTab(tab);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        exceptionCount={unresolvedExceptions}
      />

      <WaybillReceiptModal
        waybill={receiptWaybill}
        onClose={() => setReceiptWaybill(null)}
      />
    </div>
  );
}

export default App;
