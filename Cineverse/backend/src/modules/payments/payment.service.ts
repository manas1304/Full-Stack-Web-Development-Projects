import crypto from 'crypto';
import Razorpay from 'razorpay';
import { prisma } from '../../config/prisma';
import { redis } from '../../config/redis';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';

const razorpay = new Razorpay({
  key_id: env.RAZORPAY_KEY_ID,
  key_secret: env.RAZORPAY_KEY_SECRET,
});

export async function createPaymentOrder(userId: string, bookingId: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
  });

  if (!booking || booking.userId !== userId) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  }
  if (booking.status !== 'PENDING') {
    throw new AppError(400, 'INVALID_BOOKING_STATE', `Booking is already ${booking.status}.`);
  }
  if (booking.expiresAt <= new Date()) {
    throw new AppError(410, 'BOOKING_EXPIRED', 'Your 10-minute seat hold has expired.');
  }

  // Razorpay expects amount in paise (₹650 -> 65000)
  const amountPaise = booking.totalAmount;

  const order = await razorpay.orders.create({
    amount: amountPaise,
    currency: 'INR',
    receipt: booking.id,
    notes: { bookingId: booking.id, userId },
  });

  await prisma.booking.update({
    where: { id: booking.id },
    data: { razorpayOrderId: order.id },
  });

  return {
    keyId: env.RAZORPAY_KEY_ID,
    razorpayOrderId: order.id,
    amountPaise,
    currency: 'INR',
    bookingId: booking.id,
  };
}

export async function verifyAndConfirmPayment(params: {
  userId: string;
  bookingId: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}) {
  const { userId, bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = params;

  // 1. Cryptographically verify Razorpay Checkout signature
  const body = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(body)
    .digest('hex');

  const isValid =
    expectedSignature.length === razorpaySignature.length &&
    crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(razorpaySignature));

  if (!isValid) {
    throw new AppError(400, 'INVALID_SIGNATURE', 'Payment signature verification failed.');
  }

  // 2. Confirm Booking & Seats atomically in PostgreSQL
  const confirmedBooking = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id: bookingId },
      include: { items: true }, 
    });

    if (!booking || booking.userId !== userId) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (booking.status === 'CONFIRMED') {
      return booking;
    }

    const seatIds = booking.items.map((bs) => bs.seatId);

    await tx.seat.updateMany({
      where: { id: { in: seatIds } },
      data: { status: 'BOOKED' },
    });

    return tx.booking.update({
      where: { id: bookingId },
      data: {
        status: 'CONFIRMED',
        razorpayPaymentId,
      },
      include: { items: true },
    });
  });

  // 3. Delete temporary Redis locks now that seats are permanently BOOKED
  const seatIds = confirmedBooking.items.map((bs) => bs.seatId);
  if (seatIds.length > 0) {
    const lockKeys = seatIds.map((seatId) => `lock:show:${confirmedBooking.showId}:seat:${seatId}`);
    await redis.del(...lockKeys);
  }

  return confirmedBooking;
}