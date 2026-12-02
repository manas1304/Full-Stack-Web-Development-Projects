import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { removeBookingExpiration } from '../../workers/expiration.queue.js';
import type { VerifyPaymentInput } from './payment.schema.js';

const razorpay = new Razorpay({
  key_id: env.RAZORPAY_KEY_ID,
  key_secret: env.RAZORPAY_KEY_SECRET,
});

const verifyHmacSha256 = (payload: string | Buffer, secret: string, signature: string): boolean => {
  const expectedHex = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const expectedBuffer = Buffer.from(expectedHex, 'utf8');
  const signatureBuffer = Buffer.from(signature, 'utf8');

  if (expectedBuffer.length !== signatureBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, signatureBuffer);
};

export const paymentService = {
  async createOrder(userId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        userId: true,
        status: true,
        totalAmount: true,
        expiresAt: true,
        razorpayOrderId: true,
      },
    });

    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    if (booking.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this booking.');
    }

    if (booking.status !== 'PENDING') {
      throw new AppError(
        400,
        'INVALID_BOOKING_STATUS',
        `Cannot initiate payment for a booking with status ${booking.status}.`
      );
    }

    if (new Date(booking.expiresAt) <= new Date()) {
      throw new AppError(400, 'BOOKING_EXPIRED', 'Your 10-minute seat hold has expired.');
    }

    // Return existing order if user refreshes during checkout (idempotent order creation)
    if (booking.razorpayOrderId) {
      return {
        orderId: booking.razorpayOrderId,
        amount: booking.totalAmount,
        currency: 'INR',
        keyId: env.RAZORPAY_KEY_ID,
        bookingId: booking.id,
      };
    }

    let orderId: string;

    if (env.RAZORPAY_KEY_ID === 'rzp_test_placeholder') {
      // Allows end-to-end local testing before plugging in real Razorpay Test keys
      orderId = `order_test_${crypto.randomBytes(8).toString('hex')}`;
    } else {
      const order = await razorpay.orders.create({
        amount: booking.totalAmount,
        currency: 'INR',
        receipt: booking.id,
        notes: {
          bookingId: booking.id,
          userId,
        },
      });
      orderId = order.id;
    }

    await prisma.booking.update({
      where: { id: booking.id },
      data: { razorpayOrderId: orderId },
    });

    return {
      orderId,
      amount: booking.totalAmount,
      currency: 'INR',
      keyId: env.RAZORPAY_KEY_ID,
      bookingId: booking.id,
    };
  },

  async confirmBookingPayment(
    razorpayOrderId: string,
    razorpayPaymentId: string,
    webhookMeta?: { eventId: string; eventType: string }
  ) {
    const outcome = await prisma.$transaction(async (tx) => {
      // 1. Record webhook eventId inside the same transaction so duplicate retries roll back or short-circuit
      if (webhookMeta) {
        const existingEvent = await tx.processedWebhookEvent.findUnique({
          where: { eventId: webhookMeta.eventId },
        });

        if (existingEvent) {
          return { status: 'DUPLICATE_EVENT' as const };
        }

        await tx.processedWebhookEvent.create({
          data: {
            eventId: webhookMeta.eventId,
            eventType: webhookMeta.eventType,
          },
        });
      }

      // 2. Lock the Booking row exclusively (FOR UPDATE)
      const bookings = await tx.$queryRaw<
        Array<{ id: string; status: string; showId: string }>
      >`
        SELECT id, status, "showId"
        FROM "Booking"
        WHERE "razorpayOrderId" = ${razorpayOrderId}
        FOR UPDATE
      `;

      const booking = bookings[0];
      if (!booking) {
        throw new AppError(404, 'BOOKING_NOT_FOUND', 'No booking matches this Razorpay order.');
      }

      if (booking.status === 'CONFIRMED') {
        return { status: 'ALREADY_CONFIRMED' as const, bookingId: booking.id };
      }

      if (booking.status !== 'PENDING') {
        throw new AppError(
          409,
          'BOOKING_HOLD_EXPIRED',
          'Seat hold expired before payment was captured.'
        );
      }

      const items = await tx.bookingItem.findMany({
        where: { bookingId: booking.id },
        select: { seatId: true },
      });
      const seatIds = items.map((item) => item.seatId);

      // 3. Confirm booking and permanently mark seats as BOOKED
      await tx.booking.update({
        where: { id: booking.id },
        data: {
          status: 'CONFIRMED',
          razorpayPaymentId,
        },
      });

      await tx.seat.updateMany({
        where: { id: { in: seatIds } },
        data: { status: 'BOOKED' },
      });

      return {
        status: 'CONFIRMED' as const,
        bookingId: booking.id,
        showId: booking.showId,
        seatIds,
      };
    });

    if (outcome.status === 'CONFIRMED') {
      // Clean up temporary Redis TTL keys and cancel the 10-minute BullMQ expiration timer
      const redisKeys = outcome.seatIds.map(
        (seatId) => `lock:show:${outcome.showId}:seat:${seatId}`
      );
      if (redisKeys.length > 0) {
        await redis.del(...redisKeys);
      }
      await removeBookingExpiration(outcome.bookingId);
    }

    return outcome;
  },

  async verifyClientPayment(userId: string, input: VerifyPaymentInput) {
    const booking = await prisma.booking.findUnique({
      where: { id: input.bookingId },
      select: { id: true, userId: true, razorpayOrderId: true },
    });

    if (!booking || booking.userId !== userId) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    if (booking.razorpayOrderId !== input.razorpay_order_id) {
      throw new AppError(400, 'ORDER_MISMATCH', 'Razorpay order ID does not match this booking.');
    }

    const isMockMode =
      env.RAZORPAY_KEY_ID === 'rzp_test_placeholder' &&
      input.razorpay_signature === 'test_bypass_signature';

    if (!isMockMode) {
      const signedPayload = `${input.razorpay_order_id}|${input.razorpay_payment_id}`;
      const isValid = verifyHmacSha256(
        signedPayload,
        env.RAZORPAY_KEY_SECRET,
        input.razorpay_signature
      );

      if (!isValid) {
        throw new AppError(401, 'INVALID_SIGNATURE', 'Payment signature verification failed.');
      }
    }

    return this.confirmBookingPayment(input.razorpay_order_id, input.razorpay_payment_id);
  },

  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    eventId: string | undefined,
    payload: any
  ) {
    if (!rawBody || !signature) {
      throw new AppError(400, 'MISSING_WEBHOOK_SIGNATURE', 'Missing raw body or webhook signature.');
    }

    const isAuthentic = verifyHmacSha256(rawBody, env.RAZORPAY_WEBHOOK_SECRET, signature);
    if (!isAuthentic) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Razorpay webhook signature.');
    }

    const resolvedEventId = eventId || payload?.payload?.payment?.entity?.id;
    const eventType: string = payload?.event ?? 'unknown';

    if (!resolvedEventId) {
      throw new AppError(400, 'MISSING_EVENT_ID', 'Webhook event ID is missing.');
    }

    // Only capture/paid events confirm tickets; safely acknowledge others
    if (eventType !== 'payment.captured' && eventType !== 'order.paid') {
      logger.info({ eventId: resolvedEventId, eventType }, 'Ignoring non-capture Razorpay event');
      return { status: 'IGNORED' };
    }

    const paymentEntity = payload?.payload?.payment?.entity;
    const razorpayOrderId: string | undefined = paymentEntity?.order_id;
    const razorpayPaymentId: string | undefined = paymentEntity?.id;

    if (!razorpayOrderId || !razorpayPaymentId) {
      throw new AppError(400, 'MALFORMED_WEBHOOK_PAYLOAD', 'Missing order_id or payment id.');
    }

    try {
      return await this.confirmBookingPayment(razorpayOrderId, razorpayPaymentId, {
        eventId: resolvedEventId,
        eventType,
      });
    } catch (error) {
      // Handle simultaneous duplicate webhook race conditions gracefully
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { status: 'DUPLICATE_EVENT' };
      }
      throw error;
    }
  },
};