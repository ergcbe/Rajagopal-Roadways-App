import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccountsView } from './AccountsView';
import { I18nProvider } from '../i18n/I18nContext';
import { INITIAL_TRIPS, INITIAL_WAYBILLS } from '../data/initialData';
import * as dailyClosing from '../utils/dailyClosing';

function renderAccounts(
  props?: Partial<React.ComponentProps<typeof AccountsView>>
) {
  const onAcknowledgeHandover = vi.fn();
  const onNotify = vi.fn();
  const utils = render(
    <I18nProvider>
      <AccountsView
        waybills={INITIAL_WAYBILLS}
        trips={INITIAL_TRIPS}
        onAcknowledgeHandover={onAcknowledgeHandover}
        onNotify={onNotify}
        {...props}
      />
    </I18nProvider>
  );
  return { ...utils, onAcknowledgeHandover, onNotify };
}

describe('AccountsView', () => {
  it('displays shift ledger totals, pending driver cash, and export actions', () => {
    renderAccounts();

    expect(screen.getByText('Accounts & Daily Closing')).toBeInTheDocument();
    expect(screen.getByText('₹84,250')).toBeInTheDocument();
    expect(screen.getByText('₹28,000')).toBeInTheDocument();
    expect(screen.getByText('₹18,800')).toBeInTheDocument();
    expect(screen.getByText('Pending: ₹22,250')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export PDF' })).toBeInTheDocument();
  });

  it('triggers CSV and PDF downloads and notifies user', async () => {
    const user = userEvent.setup();
    const csvSpy = vi
      .spyOn(dailyClosing, 'downloadDailyClosingCsv')
      .mockReturnValue('rajagopal-daily-closing-2026-12-09.csv');
    const pdfSpy = vi
      .spyOn(dailyClosing, 'exportDailyClosingPdf')
      .mockReturnValue('rajagopal-daily-closing-2026-12-09.pdf');

    const { onNotify } = renderAccounts();

    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(csvSpy).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith('Daily Closing CSV downloaded.');

    await user.click(screen.getByRole('button', { name: 'Export PDF' }));
    expect(pdfSpy).toHaveBeenCalledTimes(1);
    expect(onNotify).toHaveBeenCalledWith('Daily Closing PDF downloaded.');

    csvSpy.mockRestore();
    pdfSpy.mockRestore();
  });

  it('reconciles driver cash and locks Daily Closing Manifest on submit', async () => {
    const user = userEvent.setup();
    const { onAcknowledgeHandover, onNotify } = renderAccounts();

    const reconcileBtns = screen.getAllByRole('button', { name: 'Reconcile Cash' });
    expect(reconcileBtns).toHaveLength(2);
    await user.click(reconcileBtns[0]);
    expect(onAcknowledgeHandover).toHaveBeenCalledWith('trip-1');

    const submitBtn = screen.getByRole('button', { name: 'Submit Daily Closing' });
    await user.click(submitBtn);
    expect(screen.getByRole('button', { name: '✓ Closing Submitted' })).toBeDisabled();
    expect(onNotify).toHaveBeenCalledWith(
      'Daily Closing Manifest submitted to Coimbatore Head Office.'
    );
  });
});
