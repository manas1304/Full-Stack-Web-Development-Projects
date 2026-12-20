"use client";

import React, {
  useEffect,
  useState,
  useCallback,
  useMemo,
  Suspense,
} from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  Clock,
  MapPin,
  Lock,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Timer,
  XCircle,
  CreditCard,
  RefreshCw,
} from "lucide-react";
import { apiFetch, ApiError, formatINR } from "@/lib/api";
import {
  loadRazorpayCheckout,
  type RazorpayCheckoutOptions,
  type RazorpayFailureResponse,
  type RazorpaySuccessResponse,
} from "@/lib/razorpay";
import {
  PaymentErrorModal,
  type PaymentErrorInfo,
} from "@/components/PaymentErrorModal";
import { useAuth } from "@/context/AuthContext";
import type { ShowSeatMapData, SeatItem, Booking } from "@/types/cineverse";

const MAX_SEATS_PER_BOOKING = 6;
const EXPIRED_HOLD_ERROR_CODES = new Set([
  "BOOKING_EXPIRED",
  "BOOKING_CANCELLED",
  "INVALID_BOOKING_STATE",
  "SEAT_STATE_CONFLICT",
]);

interface CreatePaymentOrderResponse {
  keyId: string;
  razorpayOrderId: string;
  amountPaise: number;
  currency: string;
  bookingId: string;
}

function ShowSeatMapContent() {
  const params = useParams<{ showId: string }>();
  const showId = params.showId;
  const router = useRouter();
  const { user, openAuthModal } = useAuth();

  const [seatMap, setSeatMap] = useState<ShowSeatMapData | null>(null);
  const [selectedSeatIds, setSelectedSeatIds] = useState<string[]>([]);
  const [activeBooking, setActiveBooking] = useState<Booking | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [locking, setLocking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<PaymentErrorInfo | null>(null);

  const fetchSeatMap = useCallback(
    async (silent = false) => {
      if (!showId) return;
      if (!silent) setLoading(true);
      try {
        const data = await apiFetch<ShowSeatMapData>(
          `/events/shows/${showId}/seats`,
        );
        setSeatMap(data);

        setSelectedSeatIds((prev) =>
          prev.filter((id) => {
            const seat = data.seats.find((s) => s.id === id);
            return seat && seat.status === "AVAILABLE";
          }),
        );
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Failed to load auditorium seat map.",
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [showId],
  );

  const syncActiveHold = useCallback(async () => {
    if (!user || !showId) {
      setActiveBooking(null);
      setSecondsLeft(null);
      return;
    }

    try {
      const data = await apiFetch<{ bookings: Booking[] }>(
        "/bookings/my-bookings",
      );
      const pendingForShow = data.bookings.find(
        (b) =>
          b.showId === showId &&
          b.status === "PENDING" &&
          new Date(b.expiresAt).getTime() > Date.now(),
      );
      setActiveBooking(pendingForShow || null);
    } catch {
      // Ignore silent sync errors
    }
  }, [user, showId]);

  useEffect(() => {
    fetchSeatMap();
  }, [fetchSeatMap]);

  useEffect(() => {
    syncActiveHold();
  }, [syncActiveHold]);

  useEffect(() => {
    const interval = setInterval(() => {
      fetchSeatMap(true);
    }, 4000);
    return () => clearInterval(interval);
  }, [fetchSeatMap]);

  useEffect(() => {
    if (!activeBooking) {
      setSecondsLeft(null);
      return;
    }

    const updateTimer = () => {
      const remaining = Math.max(
        0,
        Math.floor(
          (new Date(activeBooking.expiresAt).getTime() - Date.now()) / 1000,
        ),
      );
      setSecondsLeft(remaining);

      if (remaining === 0) {
        setActiveBooking(null);
        setError(
          "Your 10-minute seat hold expired and seats were released back to the pool.",
        );
        fetchSeatMap(true);
      }
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [activeBooking, fetchSeatMap]);

  const groupedRows = useMemo(() => {
    if (!seatMap) return [];
    const map = new Map<
      string,
      { tier: string; price: number; seats: SeatItem[] }
    >();

    for (const seat of seatMap.seats) {
      if (!map.has(seat.rowLabel)) {
        map.set(seat.rowLabel, {
          tier: seat.tier,
          price: seat.price,
          seats: [],
        });
      }
      map.get(seat.rowLabel)!.seats.push(seat);
    }

    return Array.from(map.entries()).map(([rowLabel, info]) => ({
      rowLabel,
      ...info,
    }));
  }, [seatMap]);

  const toggleSeatSelection = (seat: SeatItem) => {
    if (activeBooking) return;
    if (seat.status !== "AVAILABLE") return;

    setError(null);
    setSelectedSeatIds((prev) => {
      if (prev.includes(seat.id)) {
        return prev.filter((id) => id !== seat.id);
      }
      if (prev.length >= MAX_SEATS_PER_BOOKING) {
        setError(
          `You can select a maximum of ${MAX_SEATS_PER_BOOKING} seats per booking.`,
        );
        return prev;
      }
      return [...prev, seat.id];
    });
  };

  const executeLockSeats = async () => {
    if (selectedSeatIds.length === 0) return;
    setLocking(true);
    setError(null);

    try {
      const data = await apiFetch<{ booking: Booking }>("/bookings/lock", {
        method: "POST",
        body: JSON.stringify({
          showId,
          seatIds: selectedSeatIds,
        }),
      });

      setActiveBooking(data.booking);
      setSelectedSeatIds([]);
      await fetchSeatMap(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to lock selected seats. Please try again.");
      }
      await fetchSeatMap(true);
    } finally {
      setLocking(false);
    }
  };

  const handleLockClick = () => {
    if (!user) {
      openAuthModal(
        "Sign in to lock your selected seats for 10 minutes",
        () => {
          executeLockSeats();
        },
      );
      return;
    }
    executeLockSeats();
  };

  const handleReleaseHold = async () => {
    if (!activeBooking) return;
    setCancelling(true);
    setError(null);

    try {
      await apiFetch(`/bookings/${activeBooking.id}/cancel`, {
        method: "POST",
      });
      setActiveBooking(null);
      setSecondsLeft(null);
      await fetchSeatMap(true);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to release seat hold.",
      );
    } finally {
      setCancelling(false);
    }
  };

  const handlePayment = async () => {
    if (!activeBooking || paying) return;
    setPaying(true);
    setPaymentError(null);
    setError(null);

    const isHoldActive = () =>
      new Date(activeBooking.expiresAt).getTime() > Date.now();

    try {
      // 1. Load Razorpay Checkout SDK script
      const sdkLoaded = await loadRazorpayCheckout();
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error(
          "Failed to load Razorpay Checkout SDK. Check your internet connection.",
        );
      }

      // 2. Ask backend to create (or reuse) a Razorpay Order for this active hold
      const orderData = await apiFetch<CreatePaymentOrderResponse>(
        "/payments/create-order",
        {
          method: "POST",
          body: JSON.stringify({ bookingId: activeBooking.id }),
        },
      );

      const { keyId, razorpayOrderId, amountPaise, currency, bookingId } =
        orderData;

      // 3. Open Razorpay Checkout Popup
      const options: RazorpayCheckoutOptions = {
        key: keyId,
        amount: amountPaise,
        currency,
        name: "Cineverse",
        description: `Ticket Booking #${bookingId.slice(0, 8).toUpperCase()}`,
        order_id: razorpayOrderId,
        prefill: {
          name: user?.name || "",
          email: user?.email || "",
        },
        theme: {
          color: "#4F46E5",
        },
        handler: async (response: RazorpaySuccessResponse) => {
          try {
            await apiFetch<{ booking: Booking }>("/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                bookingId,
                razorpayOrderId: response.razorpay_order_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpaySignature: response.razorpay_signature,
              }),
            });

            router.push(`/bookings?confirmed=${bookingId}`);
          } catch (verifyErr: unknown) {
            const isApiErr = verifyErr instanceof ApiError;
            const errorCode = isApiErr ? verifyErr.code : "VERIFICATION_FAILED";
            const holdExpired = isApiErr && EXPIRED_HOLD_ERROR_CODES.has(verifyErr.code);

            if (holdExpired) {
              setActiveBooking(null);
              await fetchSeatMap(true);
            }

            setPaymentError({
              title: holdExpired
                ? "Seat Hold No Longer Active"
                : "Payment Verification Failed",
              message:
                verifyErr instanceof Error
                  ? verifyErr.message
                  : "We could not verify your payment. Please try again.",
              code: errorCode,
              holdStillActive: !holdExpired && isHoldActive(),
            });
            setPaying(false);
          }
        },
        modal: {
          ondismiss: () => {
            // User closed the Razorpay modal without paying -> keep seat hold active
            setPaying(false);
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (failureRes: RazorpayFailureResponse) => {
        const description =
          failureRes.error?.description ||
          "Your payment could not be completed by Razorpay.";
        const reason = failureRes.error?.reason || failureRes.error?.step;
        const code = failureRes.error?.code || "PAYMENT_FAILED";

        setPaymentError({
          title: "Payment Failed",
          message: description,
          code,
          reason,
          holdStillActive: isHoldActive(),
        });
        setPaying(false);
      });
      rzp.open();
    } catch (err: unknown) {
      const isApiErr = err instanceof ApiError;
      const errorCode = isApiErr ? err.code : "PAYMENT_INIT_ERROR";
      const holdExpired = isApiErr && EXPIRED_HOLD_ERROR_CODES.has(err.code);

      if (holdExpired) {
        setActiveBooking(null);
        await fetchSeatMap(true);
      }

      setPaymentError({
        title: holdExpired ? "Seat Hold Expired" : "Unable to Start Payment",
        message:
          err instanceof Error
            ? err.message
            : "Something went wrong while starting checkout.",
        code: errorCode,
        holdStillActive: !holdExpired && isHoldActive(),
      });
      setPaying(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
        <p className="text-sm font-medium">
          Loading real-time auditorium map...
        </p>
      </div>
    );
  }

  if (!seatMap) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800">
        <p className="mb-4 text-sm font-medium">{error || "Show not found."}</p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Events
        </Link>
      </div>
    );
  }

  const selectedSeats = seatMap.seats.filter((s) =>
    selectedSeatIds.includes(s.id),
  );
  const selectedTotalPaise = selectedSeats.reduce((sum, s) => sum + s.price, 0);

  const formattedCountdown =
    secondsLeft !== null
      ? `${String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:${String(
          secondsLeft % 60,
        ).padStart(2, "0")}`
      : null;

  const showDate = new Date(seatMap.show.startTime);

  return (
    <div className="space-y-6">
      {/* Top Show Metadata Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="space-y-1.5">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Events
          </Link>
          <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
            {seatMap.show.event.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-slate-600">
            <span className="flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-indigo-600" />
              {seatMap.show.event.venue}, {seatMap.show.event.city}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-emerald-600" />
              {showDate.toLocaleDateString("en-IN", {
                weekday: "short",
                day: "numeric",
                month: "short",
              })}{" "}
              at{" "}
              {showDate.toLocaleTimeString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-bold text-slate-800">
              {seatMap.show.screenName}
            </span>
          </div>
        </div>

        <button
          onClick={() => fetchSeatMap(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
          title="Refresh live seat statuses"
        >
          <RefreshCw className="h-3.5 w-3.5 text-emerald-600" />
          <span>Live Sync (4s)</span>
        </button>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-medium text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Layout: Seat Map (Left) + Checkout Summary Drawer (Right) */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Auditorium Seat Matrix */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7 lg:col-span-2">
          {/* High-Contrast Status Legend */}
          <div className="mb-8 flex flex-wrap items-center justify-center gap-5 border-b border-slate-200 pb-5 text-xs font-semibold text-slate-700">
            <div className="flex items-center gap-2">
              <span className="h-4 w-4 rounded border-2 border-emerald-600 bg-emerald-50" />
              <span>Available</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 w-4 rounded bg-indigo-600" />
              <span>Selected</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 w-4 rounded border-2 border-amber-500 bg-amber-100" />
              <span>Locked / Held</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-4 w-4 rounded border border-slate-300 bg-slate-200" />
              <span>Booked</span>
            </div>
          </div>

          {/* Screen Indicator */}
          <div className="mx-auto mb-10 max-w-md text-center">
            <div className="h-2.5 w-full rounded-t-full bg-gradient-to-r from-indigo-200 via-indigo-600 to-indigo-200 shadow-[0_6px_18px_rgba(79,70,229,0.28)]" />
            <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.25em] text-slate-500">
              Screen This Way
            </p>
          </div>

          {/* Seat Rows */}
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[460px] space-y-3">
              {groupedRows.map((row, rowIdx) => {
                const prevRow = groupedRows[rowIdx - 1];
                const showTierBanner = !prevRow || prevRow.tier !== row.tier;

                return (
                  <React.Fragment key={row.rowLabel}>
                    {showTierBanner && (
                      <div className="pb-1 pt-2 text-center">
                        <span className="rounded-full border border-slate-200 bg-slate-100 px-3.5 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                          {row.tier} • {formatINR(row.price)}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-center gap-2.5">
                      <span className="w-6 text-right text-xs font-extrabold text-slate-500">
                        {row.rowLabel}
                      </span>

                      <div className="flex items-center gap-1.5">
                        {row.seats.map((seat, seatIdx) => {
                          const isSelectedLocally = selectedSeatIds.includes(
                            seat.id,
                          );
                          const isLockedByMe = seat.status === "SELECTED_BY_ME";
                          const isLockedByOther =
                            seat.status === "LOCKED_BY_OTHER";
                          const isBooked = seat.status === "BOOKED";

                          let buttonStyle =
                            "border-emerald-600 bg-emerald-50 text-emerald-950 hover:bg-emerald-600 hover:text-white";

                          if (isSelectedLocally) {
                            buttonStyle =
                              "border-indigo-700 bg-indigo-600 text-white shadow-sm scale-105";
                          } else if (isLockedByMe) {
                            buttonStyle =
                              "border-amber-600 bg-amber-100 text-amber-950 ring-2 ring-amber-400";
                          } else if (isLockedByOther) {
                            buttonStyle =
                              "border-amber-400 bg-amber-50 text-amber-800 cursor-not-allowed";
                          } else if (isBooked) {
                            buttonStyle =
                              "border-slate-300 bg-slate-200 text-slate-500 cursor-not-allowed";
                          }

                          return (
                            <React.Fragment key={seat.id}>
                              {seatIdx === 5 && <div className="w-5" />}

                              <button
                                type="button"
                                disabled={
                                  seat.status !== "AVAILABLE" ||
                                  Boolean(activeBooking)
                                }
                                onClick={() => toggleSeatSelection(seat)}
                                title={`${seat.label} (${seat.tier}) - ${formatINR(seat.price)} [${seat.status}]`}
                                className={`flex h-8 w-8 items-center justify-center rounded-lg border-2 text-xs font-bold transition ${buttonStyle}`}
                              >
                                {isLockedByOther ? (
                                  <Lock className="h-3.5 w-3.5" />
                                ) : (
                                  seat.seatNumber
                                )}
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </div>

                      <span className="w-6 text-left text-xs font-extrabold text-slate-500">
                        {row.rowLabel}
                      </span>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Booking & 10-Minute Checkout Card */}
        <div className="h-fit space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {activeBooking ? (
            <>
              <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
                  <Timer className="h-4 w-4 animate-pulse text-amber-600" />
                  <span>Seats Locked For You</span>
                </div>
                <span className="font-mono text-sm font-extrabold text-amber-900">
                  {formattedCountdown}
                </span>
              </div>

              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  Held Seats ({activeBooking.items.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeBooking.items.map((item) => (
                    <span
                      key={item.id}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800"
                    >
                      {item.seat.rowLabel}
                      {item.seat.seatNumber} • {formatINR(item.price)}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-4">
                <span className="text-sm font-semibold text-slate-600">
                  Total Payable
                </span>
                <span className="text-xl font-extrabold text-slate-900">
                  {formatINR(activeBooking.totalAmount)}
                </span>
              </div>

              <div className="space-y-2.5">
                <button
                  onClick={handlePayment}
                  disabled={paying || cancelling}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {paying ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CreditCard className="h-4 w-4" />
                  )}
                  Pay {formatINR(activeBooking.totalAmount)} & Confirm
                </button>

                <button
                  onClick={handleReleaseHold}
                  disabled={paying || cancelling}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50"
                >
                  {cancelling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  Release Hold & Change Seats
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <h2 className="text-base font-extrabold text-slate-900">
                  Booking Summary
                </h2>
                <p className="text-xs leading-relaxed text-slate-600">
                  Select up to {MAX_SEATS_PER_BOOKING} available seats to place
                  an atomic 10-minute hold.
                </p>
              </div>

              {selectedSeats.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-8 text-center text-xs font-medium text-slate-600">
                  Click any green seat on the auditorium map to begin.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {selectedSeats.map((seat) => (
                      <span
                        key={seat.id}
                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-800"
                      >
                        {seat.label} ({seat.tier}) • {formatINR(seat.price)}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-200 pt-3">
                    <span className="text-sm font-semibold text-slate-600">
                      Subtotal ({selectedSeats.length}{" "}
                      {selectedSeats.length === 1 ? "seat" : "seats"})
                    </span>
                    <span className="text-xl font-extrabold text-slate-900">
                      {formatINR(selectedTotalPaise)}
                    </span>
                  </div>
                </div>
              )}

              <button
                onClick={handleLockClick}
                disabled={selectedSeats.length === 0 || locking}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition ${
                  selectedSeats.length > 0
                    ? "bg-indigo-600 text-white shadow-sm hover:bg-indigo-700"
                    : "cursor-not-allowed border border-slate-300 bg-slate-200 text-slate-600"
                }`}
              >
                {locking ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="h-4 w-4" />
                )}
                {selectedSeats.length > 0
                  ? `Lock ${selectedSeats.length} ${
                      selectedSeats.length === 1 ? "Seat" : "Seats"
                    } (10 Min Hold)`
                  : "Select Seats to Continue"}
              </button>
            </>
          )}
        </div>
      </div>

      <PaymentErrorModal
        error={paymentError}
        onClose={() => {
          setPaymentError(null);
          fetchSeatMap(true);
        }}
        onRetry={() => {
          setPaymentError(null);
          handlePayment();
        }}
      />
    </div>
  );
}

export default function ShowSeatMapPage() {
  return (
    <Suspense fallback={null}>
      <ShowSeatMapContent />
    </Suspense>
  );
}
