import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { I18nProvider } from './i18n/I18nContext';

function renderApp() {
  return render(
    <I18nProvider>
      <App />
    </I18nProvider>
  );
}

describe('Rajagopal Roadways — Core Regression Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('renders the five-location route on Dashboard and creates a new LR booking end-to-end', async () => {
    const user = userEvent.setup();
    renderApp();

    // 1. Five-location route on Dashboard
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Coimbatore – Thalavadi – Chamarajanagar – Nanjangud – Mysore',
      })
    ).toBeInTheDocument();

    // 2. Navigate to New Booking
    const nav = screen.getByRole('navigation', { name: 'Primary Navigation' });
    await user.click(within(nav).getByRole('button', { name: 'New Booking' }));

    // Delivery mode toggle updates Door Delivery Surcharge & Total
    expect(screen.getByText('₹ 1,000')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Depot Delivery' }));
    expect(screen.getAllByText('₹ 850')).toHaveLength(2);
    await user.click(screen.getByRole('radio', { name: 'Door Delivery' }));
    expect(screen.getByText('₹ 1,000')).toBeInTheDocument();

    // Save CBE-40895
    await user.click(screen.getByRole('button', { name: /SAVE BOOKING.*40895/i }));

    // Receipt modal opens cleanly
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { level: 2, name: 'CBE-40895' })
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    // Dashboard reflects updated totals (148 -> 149 LRs, ₹84,250 -> ₹85,250)
    await user.click(within(nav).getByRole('button', { name: /^Dashboard/i }));
    expect(screen.getByText('149')).toBeInTheDocument();
    expect(screen.getByText('₹85,250')).toBeInTheDocument();
    expect(screen.getByText('LR #40895')).toBeInTheDocument();
  });

  it('supports TripsView & Interactive SVG CorridorTracker navigation and keyboard controls', async () => {
    const user = userEvent.setup();
    renderApp();

    // Deep-link from Dashboard vehicle plate pill
    await user.click(screen.getByRole('button', { name: 'View trip for KA 09 EA 8820' }));

    expect(
      screen.getByText('Trip progress visualisation (checkpoint-based — not live GPS)')
    ).toBeInTheDocument();

    // Selected KA 09 EA 8820 places current stop at Chamarajanagar
    const mysoreNode = screen.getAllByRole('button', {
      name: /5\. Mysore \(MYS\) — Upcoming/i,
    })[0];
    mysoreNode.focus();
    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('heading', { level: 3, name: '5. Mysore (MYS)' })
    ).toBeInTheDocument();

    // ArrowLeft steps focus and selection back to 4. Nanjangud
    await user.keyboard('{ArrowLeft}');
    expect(
      screen.getByRole('heading', { level: 3, name: '4. Nanjangud (NJG)' })
    ).toBeInTheDocument();
    expect(document.activeElement).toHaveAttribute(
      'aria-label',
      expect.stringContaining('4. Nanjangud (NJG)')
    );

    // Switch trip to TN 43 C 1104 -> Thalavadi becomes Current Stop
    await user.click(screen.getByRole('radio', { name: 'TN 43 C 1104' }));
    expect(
      screen.getByRole('heading', { level: 3, name: '2. Thalavadi (THL)' })
    ).toBeInTheDocument();
  });

  it('switches cleanly across English, Tamil, and Kannada including Daily Closing exports', async () => {
    const user = userEvent.setup();
    renderApp();

    const langGroup = screen.getByRole('group', { name: 'Select language' });

    // Tamil
    await user.click(within(langGroup).getByRole('button', { name: 'தமிழ்' }));
    expect(document.documentElement.lang).toBe('ta');
    expect(screen.getByText('எல்லம்மாள் துணை')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'கோயம்புத்தூர் – தாளவாடி – சாமராஜநகர் – நஞ்சன்கூடு – மைசூர்',
      })
    ).toBeInTheDocument();

    // Check Tamil on Accounts exports
    const nav = screen.getByRole('navigation', { name: 'Primary Navigation' });
    await user.click(within(nav).getByRole('button', { name: 'கணக்கு' }));
    expect(screen.getByRole('button', { name: 'CSV பதிவிறக்கம்' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PDF பதிவிறக்கம்' })).toBeInTheDocument();

    // Kannada
    const taLangGroup = screen.getByRole('group', { name: 'மொழியைத் தேர்ந்தெடுக்கவும்' });
    await user.click(within(taLangGroup).getByRole('button', { name: 'ಕನ್ನಡ' }));
    expect(document.documentElement.lang).toBe('kn');
    expect(screen.getByText('ಎಲ್ಲಾಮಲ್ ತುಣೈ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV ರಫ್ತು' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PDF ರಫ್ತು' })).toBeInTheDocument();

    // Restore English
    const knLangGroup = screen.getByRole('group', { name: 'ಭಾಷೆ ಆಯ್ಕೆಮಾಡಿ' });
    await user.click(within(knLangGroup).getByRole('button', { name: 'EN' }));
    expect(document.documentElement.lang).toBe('en');
  });
});
