import React, { useEffect, useId, useRef, useState } from 'react';
import { Delete, X, Check } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { useAccessibleDialog } from '../hooks/useAccessibleDialog';

export interface KeypadTarget {
  id: string;
  title: string;
  initialValue: string;
  maxLength: number;
  prefix?: string;
  suffix?: string;
  allowSteppers?: boolean;
  minNumericValue?: number;
  onApply: (value: string) => void;
}

interface NumericKeypadDrawerProps {
  target: KeypadTarget | null;
  onClose: () => void;
}

const DIGIT_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
] as const;

export const NumericKeypadDrawer: React.FC<NumericKeypadDrawerProps> = ({ target, onClose }) => {
  const { t } = useI18n();
  const titleId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (target) {
      setDraft(target.initialValue.replace(/\D/g, '').slice(0, target.maxLength));
    }
  }, [target]);

  useAccessibleDialog(Boolean(target), onClose, containerRef, closeBtnRef);

  // Support physical keyboard typing (0-9, Backspace, Enter) while drawer is open
  useEffect(() => {
    if (!target) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        setDraft((prev) => (prev.length < target.maxLength ? prev + e.key : prev));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setDraft((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
        e.preventDefault();
        const finalVal = draft || (target.minNumericValue !== undefined ? String(target.minNumericValue) : '');
        target.onApply(finalVal);
        onClose();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [target, draft, onClose]);

  if (!target) return null;

  const triggerHaptic = () => {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(12);
    }
  };

  const appendDigit = (d: string) => {
    triggerHaptic();
    setDraft((prev) => {
      if (prev.length >= target.maxLength) return prev;
      // Avoid leading zero stacking for stepper fields like qty/weight
      if (target.allowSteppers && prev === '0') return d;
      return prev + d;
    });
  };

  const stepValue = (delta: number) => {
    triggerHaptic();
    const min = target.minNumericValue ?? 0;
    const current = Number(draft || '0');
    const next = Math.max(min, current + delta);
    setDraft(String(next).slice(0, target.maxLength));
  };

  const handleApply = () => {
    triggerHaptic();
    const min = target.minNumericValue;
    let finalVal = draft;
    if (min !== undefined && (finalVal === '' || Number(finalVal) < min)) {
      finalVal = String(min);
    }
    target.onApply(finalVal);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end justify-center bg-[#0b1c30]/55 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={containerRef}
        className="w-full max-w-md rounded-t-2xl bg-white shadow-[0_10px_25px_-3px_rgba(15,23,42,0.22)] sm:rounded-2xl"
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-outline-variant/40 px-4 py-3">
          <h2 id={titleId} className="text-base font-bold text-primary">
            {target.title}
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={t('closeDialog')}
            className="flex h-12 w-12 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-3 p-4">
          {/* Numeric Readout */}
          <div
            aria-live="polite"
            className="flex min-h-[60px] items-center justify-between rounded-xl border-2 border-primary-container bg-surface-container-low px-4 py-2"
          >
            <span className="text-sm font-bold text-on-surface-variant">
              {target.prefix ?? ''}
            </span>
            <span className="text-3xl font-extrabold tracking-wider text-primary tabular-nums">
              {draft || '0'}
              {target.suffix ? (
                <span className="ml-1.5 text-base font-bold text-on-surface-variant">
                  {target.suffix}
                </span>
              ) : null}
            </span>
          </div>

          {/* Rapid Gloved Increment Steppers (+1, +5, +10) per DESIGN.md */}
          {target.allowSteppers && (
            <div className="grid grid-cols-4 gap-2">
              {[-1, 1, 5, 10].map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => stepValue(delta)}
                  className="min-h-[48px] rounded-lg bg-surface-container-high text-sm font-extrabold text-primary transition-colors active:bg-primary active:text-white"
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ))}
            </div>
          )}

          {/* 60dp Oversized Key Grid */}
          <div className="grid grid-cols-3 gap-2">
            {DIGIT_ROWS.flat().map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="min-h-[60px] rounded-xl border border-outline-variant/40 bg-surface text-2xl font-bold text-on-surface shadow-sm transition-colors active:bg-primary active:text-white hover:bg-surface-container"
              >
                {digit}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                setDraft('');
              }}
              className="min-h-[60px] rounded-xl bg-secondary-fixed text-sm font-extrabold text-secondary transition-colors active:bg-secondary active:text-white"
            >
              {t('keypadClear')}
            </button>

            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="min-h-[60px] rounded-xl border border-outline-variant/40 bg-surface text-2xl font-bold text-on-surface shadow-sm transition-colors active:bg-primary active:text-white hover:bg-surface-container"
            >
              0
            </button>

            <button
              type="button"
              aria-label={t('keypadBackspace')}
              onClick={() => {
                triggerHaptic();
                setDraft((prev) => prev.slice(0, -1));
              }}
              className="flex min-h-[60px] items-center justify-center rounded-xl bg-surface-container text-primary transition-colors active:bg-primary active:text-white hover:bg-surface-container-high"
            >
              <Delete className="h-6 w-6" />
            </button>
          </div>

          {/* Primary Confirm Action */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[56px] rounded-xl bg-surface-container text-sm font-bold text-on-surface hover:bg-surface-container-high"
            >
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="col-span-2 flex min-h-[56px] items-center justify-center gap-2 rounded-xl bg-primary text-base font-bold text-white shadow-md hover:bg-primary-container"
            >
              <Check className="h-5 w-5" />
              <span>{t('keypadApply')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
