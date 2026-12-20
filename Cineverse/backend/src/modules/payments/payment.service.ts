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

interface RazorpayWebhookPayload {
  event?: string;
  payload?: {
    payment?: {
      entity?: {
        id?: string;
        order_id?: string;
        error_description?: string;
      };
    };
    order?: {
      entity?: {
        id?: string;
      };
    };
  };
}

function timingSafeHexCompare(expectedHex: string, actualHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const actualBuf = Buffer.from(actualHex, 'utf8');
  return expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
}

async function cleanupBookingHoldArtifacts(
  bookingId: string,
  showId: string,
  seatIds: string[]
): Promise<void> {
  if (seatIds.length > 0) {
    const lockKeys = seatIds.map((seatId) => `lock:show:${showId}:seat:${seatId}`);
    await redis.del(...lockKeys).catch((err) => {
      logger.warn({ err, bookingId }, 'Failed to delete Redis seat locks after booking confirmation');
    });
  }

  await removeBookingExpiration(bookingId).catch((err) => {
    logger.warn({ err, bookingId }, 'Failed to remove BullMQ expiration job after confirmation');
  });
}

export const paymentService = {
  async createPaymentOrder(userId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
    });

    if (!booking || booking.userId !== userId) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (booking.status !== 'PENDING') {
      throw new AppError(
        409,
        booking.status === 'EXPIRED' ? 'BOOKING_EXPIRED' : 'INVALID_BOOKING_STATE',
        `Booking is already ${booking.status}.`
      );
    }
    if (booking.expiresAt <= new Date()) {
      throw new AppError(410, 'BOOKING_EXPIRED', 'Your 10-minute seat hold has expired.');
    }

    // Reuse an existing Razorpay order if the user re-opens checkout during the same hold
    if (booking.razorpayOrderId) {
      return {
        keyId: env.RAZORPAY_KEY_ID,
        razorpayOrderId: booking.razorpayOrderId,
        amountPaise: booking.totalAmount,
        currency: 'INR',
        bookingId: booking.id,
      };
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
  },

  async verifyAndConfirmPayment(
    userId: string,
    params: VerifyPaymentInput
  ) {
    const { bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = params;

    // 1. Cryptographically verify Razorpay Checkout signature
    const body = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto
      .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest('hex');

    if (!timingSafeHexCompare(expectedSignature, razorpaySignature)) {
      throw new AppError(400, 'INVALID_SIGNATURE', 'Payment signature verification failed.');
    }

    // 2. Lock booking row with FOR UPDATE and enforce hold/order invariants atomically
    const confirmedBooking = await prisma.$transaction(async (tx) => {
      const bookings = await tx.$queryRaw<
        Array<{
          id: string;
          userId: string;
          showId: string;
          status: string;
          expiresAt: Date;
          razorpayOrderId: string | null;
        }>
      >`
        SELECT id, "userId", "showId", status, "expiresAt", "razorpayOrderId"
        FROM "Booking"
        WHERE id = ${bookingId}
        FOR UPDATE
      `;

      const booking = bookings[0];

      if (!booking || booking.userId !== userId) {
        throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
      }

      if (booking.razorpayOrderId !== razorpayOrderId) {
        throw new AppError(
          400,
          'ORDER_MISMATCH',
          'Payment order does not match this booking.'
        );
      }

      if (booking.status === 'CONFIRMED') {
        return tx.booking.findUniqueOrThrow({
          where: { id: bookingId },
          include: { items: true },
        });
      }

      if (booking.status === 'EXPIRED' || new Date(booking.expiresAt) <= new Date()) {
        throw new AppError(
          410,
          'BOOKING_EXPIRED',
          'Your 10-minute seat hold expired before payment could be confirmed. If money was debited, it will be refunded.'
        );
      }

      if (booking.status !== 'PENDING') {
        throw new AppError(
          409,
          'INVALID_BOOKING_STATE',
          `Cannot confirm payment for a booking with status ${booking.status}.`
        );
      }

      const items = await tx.bookingItem.findMany({
        where: { bookingId },
        select: { seatId: true },
      });
      const seatIds = items.map((item) => item.seatId);

      if (seatIds.length > 0) {
        const updatedSeats = await tx.seat.updateMany({
          where: {
            id: { in: seatIds },
            status: 'LOCKED',
          },
          data: { status: 'BOOKED' },
        });

        if (updatedSeats.count !== seatIds.length) {
          throw new AppError(
            409,
            'SEAT_STATE_CONFLICT',
            'One or more seats are no longer locked for this booking.'
          );
        }
      }

      return tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'CONFIRMED',
          razorpayPaymentId,
        },
        include: { items: true },
      });
    });

    // 3. Clean up Redis seat locks and cancel BullMQ expiration job
    const seatIds = confirmedBooking.items.map((bs) => bs.seatId);
    await cleanupBookingHoldArtifacts(confirmedBooking.id, confirmedBooking.showId, seatIds);

    return confirmedBooking;
  },

  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    eventIdHeader: string | undefined,
    rawPayload: unknown
  ) {
    if (!rawBody || !signature) {
      throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Missing webhook payload or signature.');
    }

    const expectedSignature = crypto
      .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');

    if (!timingSafeHexCompare(expectedSignature, signature)) {
      throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Razorpay webhook signature.');
    }

    const payload = (rawPayload ?? {}) as RazorpayWebhookPayload;
    const eventType = payload.event ?? 'unknown';
    const paymentEntity = payload.payload?.payment?.entity;
    const orderEntity = payload.payload?.order?.entity;
    const orderId = paymentEntity?.order_id ?? orderEntity?.id;
    const paymentId = paymentEntity?.id;

    const dedupeEventId =
      eventIdHeader?.trim() || (orderId || paymentId ? `${eventType}:${paymentId ?? orderId}` : undefined);

    try {
      const outcome = await prisma.$transaction(async (tx) => {
        if (dedupeEventId) {
          const existingEvent = await tx.processedWebhookEvent.findUnique({
            where: { eventId: dedupeEventId },
          });
          if (existingEvent) {
            return { received: true, duplicate: true, confirmedBooking: null };
          }

          await tx.processedWebhookEvent.create({
            data: {
              eventId: dedupeEventId,
              eventType,
            },
          });
        }

        if ((eventType === 'payment.captured' || eventType === 'order.paid') && orderId) {
          const bookings = await tx.$queryRaw<
            Array<{
              id: string;
              showId: string;
              status: string;
              expiresAt: Date;
            }>
          >`
            SELECT id, "showId", status, "expiresAt"
            FROM "Booking"
            WHERE "razorpayOrderId" = ${orderId}
            FOR UPDATE
          `;

          const booking = bookings[0];
          if (!booking) {
            logger.warn({ orderId, paymentId, eventType }, 'Webhook received for unknown Razorpay order');
            return { received: true, duplicate: false, confirmedBooking: null };
          }

          if (booking.status === 'CONFIRMED') {
            return { received: true, duplicate: false, confirmedBooking: null };
          }

          if (booking.status !== 'PENDING' || new Date(booking.expiresAt) <= new Date()) {
            logger.error(
              { bookingId: booking.id, orderId, paymentId, status: booking.status },
              'Late payment captured webhook for non-pending/expired booking; manual refund required'
            );
            return { received: true, duplicate: false, confirmedBooking: null };
          }

          const items = await tx.bookingItem.findMany({
            where: { bookingId: booking.id },
            select: { seatId: true },
          });
          const seatIds = items.map((item) => item.seatId);

          if (seatIds.length > 0) {
            const updatedSeats = await tx.seat.updateMany({
              where: {
                id: { in: seatIds },
                status: 'LOCKED',
              },
              data: { status: 'BOOKED' },
            });

            if (updatedSeats.count !== seatIds.length) {
              logger.error(
                { bookingId: booking.id, orderId, paymentId },
                'Seat state conflict during webhook confirmation; manual review required'
              );
              return { received: true, duplicate: false, confirmedBooking: null };
            }
          }

          await tx.booking.update({
            where: { id: booking.id },
            data: {
              status: 'CONFIRMED',
              ...(paymentId ? { razorpayPaymentId: paymentId } : {}),
            },
          });

          return {
            received: true,
            duplicate: false,
            confirmedBooking: {
              id: booking.id,
              showId: booking.showId,
              seatIds,
            },
          };
        }

        if (eventType === 'payment.failed') {
          logger.info(
            { orderId, paymentId, reason: paymentEntity?.error_description },
            'Razorpay payment.failed webhook received; keeping pending hold active until TTL'
          );
        }

        return { received: true, duplicate: false, confirmedBooking: null };
      });

      if (outcome.confirmedBooking) {
        await cleanupBookingHoldArtifacts(
          outcome.confirmedBooking.id,
          outcome.confirmedBooking.showId,
          outcome.confirmedBooking.seatIds
        );
        logger.info(
          { bookingId: outcome.confirmedBooking.id, orderId, paymentId },
          'Booking confirmed via Razorpay webhook'
        );
      }

      return {
        received: outcome.received,
        duplicate: outcome.duplicate,
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { received: true, duplicate: true };
      }
      throw error;
    }
  },
};
