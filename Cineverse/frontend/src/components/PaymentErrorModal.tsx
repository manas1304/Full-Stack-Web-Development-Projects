'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, X, RefreshCw, Timer, RotateCcw } from 'lucide-react';

export interface PaymentErrorInfo {
  title: string;
  message: string;
  code?: string;
  reason?: string;
  holdStillActive: boolean;
}

interface PaymentErrorModalProps {
  error: PaymentErrorInfo | null;
  onClose: () => void;
  onRetry?: () => void;
}

export function PaymentErrorModal({
  error,
  onClose,
  onRetry,
}: PaymentErrorModalProps) {
  useEffect(() => {
    if (!error) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [error, onClose]);

  if (!error) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-error-title"
    >
      <div
        className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          aria-label="Close payment error dialog"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-start gap-3.5 pr-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h2
              id="payment-error-title"
              className="text-lg font-extrabold text-slate-900"
            >
              {error.title}
            </h2>
            {(error.code || error.reason) && (
              <div className="flex flex-wrap gap-1.5">
                {error.code && (
                  <span className="inline-block rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-rose-700">
                    {error.code}
                  </span>
                )}
                {error.reason && (
                  <span className="inline-block rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                    {error.reason}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-sm font-medium leading-relaxed text-rose-900">
          {error.message}
        </div>

        {error.holdStillActive ? (
          <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-900">
            <Timer className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              Your selected seats are still reserved for you while your 10-minute timer is running.
              You can safely try paying again.
            </span>
          </div>
        ) : (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-medium text-slate-700">
            Your seat hold is no longer active and the seats have been released. If any amount was
            debited, Razorpay will refund it automatically.
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          {error.holdStillActive ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                Dismiss
              </button>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Payment
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Back to Seat Map
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
