'use client';

import React, { Suspense, useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Ticket,
  Calendar,
  Clock,
  MapPin,
  CheckCircle2,
  Timer,
  XCircle,
  ArrowRight,
  Loader2,
  AlertCircle,
  QrCode,
  Lock,
} from 'lucide-react';
import { apiFetch, ApiError, formatINR } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import type { Booking } from '@/types/cineverse';

function BookingsContent() {
  const { user, isLoading: authLoading, openAuthModal } = useAuth();
  const searchParams = useSearchParams();
  const confirmedBookingId = searchParams.get('confirmed');

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());

  const loadBookings = useCallback(async () => {
    if (!user) {
      setBookings([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ bookings: Booking[] }>('/bookings/my-bookings');
      setBookings(data.bookings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load your bookings.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      loadBookings();
    }
  }, [authLoading, loadBookings]);

  useEffect(() => {
    const hasPending = bookings.some((b) => b.status === 'PENDING');
    if (!hasPending) return;

    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [bookings]);

  const handleReleaseHold = async (bookingId: string) => {
    setCancellingId(bookingId);
    setError(null);
    try {
      await apiFetch(`/bookings/${bookingId}/cancel`, { method: 'POST' });
      await loadBookings();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to release seat hold.');
    } finally {
      setCancellingId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <p className="text-sm font-medium">Fetching your tickets and active holds...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md space-y-4 rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-200 bg-indigo-50 text-indigo-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-xl font-extrabold text-slate-900">Sign in to view your tickets</h1>
        <p className="text-xs leading-relaxed text-slate-600">
          Access your confirmed e-tickets, resume active 10-minute seat holds, or check past
          bookings.
        </p>
        <button
          onClick={() => openAuthModal('Sign in to access your Cineverse bookings')}
          className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-700"
        >
          Sign In
        </button>
      </div>
    );
  }

  const activeHolds = bookings.filter(
    (b) => b.status === 'PENDING' && new Date(b.expiresAt).getTime() > now
  );
  const confirmedTickets = bookings.filter((b) => b.status === 'CONFIRMED');
  const pastBookings = bookings.filter(
    (b) =>
      b.status === 'EXPIRED' ||
      b.status === 'CANCELLED' ||
      (b.status === 'PENDING' && new Date(b.expiresAt).getTime() <= now)
  );

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">My Tickets & Holds</h1>
          <p className="text-xs font-medium text-slate-600 sm:text-sm">
            Signed in as <span className="font-bold text-slate-900">{user.email}</span>
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-700"
        >
          <span>Browse Events</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Newly Confirmed Celebration Banner */}
      {confirmedBookingId && (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          <div>
            <p className="font-bold text-emerald-950">Booking Confirmed!</p>
            <p className="text-xs text-emerald-800">
              Your seats are permanently locked in PostgreSQL and your digital pass is ready below.
            </p>
          </div>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* SECTION 1: Active 10-Minute Seat Holds */}
      {activeHolds.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-amber-700">
            <Timer className="h-4 w-4 text-amber-600" />
            Active Seat Holds ({activeHolds.length})
          </h2>

          <div className="grid gap-4 md:grid-cols-2">
            {activeHolds.map((booking) => {
              const remainingSec = Math.max(
                0,
                Math.floor((new Date(booking.expiresAt).getTime() - now) / 1000)
              );
              const countdown = `${String(Math.floor(remainingSec / 60)).padStart(
                2,
                '0'
              )}:${String(remainingSec % 60).padStart(2, '0')}`;

              return (
                <div
                  key={booking.id}
                  className="space-y-4 rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="inline-block rounded-md bg-amber-200 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-950">
                        Awaiting Payment
                      </span>
                      <h3 className="mt-1.5 text-base font-extrabold text-slate-900">
                        {booking.show.event.title}
                      </h3>
                      <p className="text-xs font-medium text-slate-600">
                        {booking.show.event.venue} • {booking.show.screenName}
                      </p>
                    </div>

                    <div className="rounded-xl border border-amber-300 bg-white px-3 py-1.5 text-right shadow-xs">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Expires In</p>
                      <p className="font-mono text-sm font-extrabold text-amber-700">{countdown}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {booking.items.map((item) => (
                      <span
                        key={item.id}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-800"
                      >
                        {item.seat.rowLabel}
                        {item.seat.seatNumber} ({item.seat.tier})
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-amber-200 pt-3.5">
                    <span className="text-base font-extrabold text-slate-900">
                      {formatINR(booking.totalAmount)}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleReleaseHold(booking.id)}
                        disabled={cancellingId === booking.id}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                      >
                        {cancellingId === booking.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        Release
                      </button>

                      <Link
                        href={`/shows/${booking.showId}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
                      >
                        Resume Checkout
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* SECTION 2: Confirmed Digital E-Tickets */}
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-emerald-700">
          <Ticket className="h-4 w-4 text-emerald-600" />
          Confirmed E-Tickets ({confirmedTickets.length})
        </h2>

        {confirmedTickets.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <p className="text-sm font-medium text-slate-600">
              You don’t have any confirmed tickets yet.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
            >
              Explore Shows
            </Link>
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {confirmedTickets.map((booking) => {
              const showDt = new Date(booking.show.startTime);
              const isNewlyConfirmed = booking.id === confirmedBookingId;

              return (
                <article
                  key={booking.id}
                  className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                    isNewlyConfirmed
                      ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-4 p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                          <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                          Confirmed Pass
                        </span>
                        <h3 className="text-lg font-extrabold text-slate-900">
                          {booking.show.event.title}
                        </h3>
                      </div>

                      {/* Gate QR Badge */}
                      <div className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-indigo-600">
                        <QrCode className="h-8 w-8" />
                        <span className="mt-0.5 font-mono text-[8px] font-bold text-slate-600">
                          ENTRY
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs font-medium text-slate-700">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                        <span>
                          {showDt.toLocaleDateString('en-IN', {
                            weekday: 'short',
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-emerald-600" />
                        <span>
                          {showDt.toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <div className="col-span-2 flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                        <span className="truncate">
                          {booking.show.event.venue} • {booking.show.screenName}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {booking.items.map((item) => (
                        <span
                          key={item.id}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800"
                        >
                          {item.seat.rowLabel}
                          {item.seat.seatNumber} • {item.seat.tier}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Perforated Ticket Footer */}
                  <div className="flex items-center justify-between border-t border-dashed border-slate-200 bg-slate-50 px-5 py-3 text-xs">
                    <div>
                      <span className="font-medium text-slate-500">Booking ID: </span>
                      <span className="font-mono font-bold text-slate-800">
                        {booking.id.slice(0, 8)}...
                      </span>
                    </div>
                    <div className="font-extrabold text-slate-900">
                      Paid {formatINR(booking.totalAmount)}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION 3: Expired / Cancelled History */}
      {pastBookings.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            Expired & Cancelled History ({pastBookings.length})
          </h2>

          <div className="space-y-2.5">
            {pastBookings.map((booking) => {
              const effectiveStatus =
                booking.status === 'PENDING' ? 'EXPIRED' : booking.status;

              return (
                <div
                  key={booking.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 text-xs shadow-2xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-bold text-slate-900">{booking.show.event.title}</p>
                    <p className="text-[11px] font-medium text-slate-600">
                      Seats:{' '}
                      {booking.items
                        .map((i) => `${i.seat.rowLabel}${i.seat.seatNumber}`)
                        .join(', ')}{' '}
                      • {formatINR(booking.totalAmount)}
                    </p>
                  </div>

                  <span
                    className={`rounded-md px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider ${
                      effectiveStatus === 'EXPIRED'
                        ? 'border border-slate-300 bg-slate-100 text-slate-700'
                        : 'border border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    {effectiveStatus}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

export default function BookingsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        </div>
      }
    >
      <BookingsContent />
    </Suspense>
  );
}