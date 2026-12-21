import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';
import {
  scheduleBookingExpiration,
  removeBookingExpiration,
} from '../../workers/expiration.queue.js';

export const SEAT_HOLD_TTL_SECONDS = 600; // 10 minutes
// [ADDED] Maximum active held (unpaid) seats allowed per user on a single show
export const MAX_HELD_SEATS_PER_SHOW = 6;

const buildSeatLockKey = (showId: string, seatId: string): string =>
  `lock:show:${showId}:seat:${seatId}`;

export const bookingService = {
  async lockSeats(userId: string, showId: string, rawSeatIds: string[]) {
    // Deduplicate and sort seat IDs deterministically to prevent PostgreSQL deadlocks
    const seatIds = Array.from(new Set(rawSeatIds)).sort();

    // Verify show exists and hasn't already started
    const show = await prisma.show.findUnique({
      where: { id: showId },
      select: { id: true, startTime: true },
    });

    if (!show) {
      throw new AppError(404, 'SHOW_NOT_FOUND', 'Show not found.');
    }

    if (new Date(show.startTime) <= new Date()) {
      throw new AppError(400, 'SHOW_ALREADY_STARTED', 'Cannot book seats for a show that has already started.');
    }

    // [ADDED] Fast pre-check before touching Redis: count active unpaid seats already held by this user for this show
    const preCheckHeldCount = await prisma.bookingItem.count({
      where: {
        booking: {
          userId,
          showId,
          status: 'PENDING',
          expiresAt: { gt: new Date() },
        },
      },
    });

    if (preCheckHeldCount + seatIds.length > MAX_HELD_SEATS_PER_SHOW) {
      const remainingAllowed = Math.max(0, MAX_HELD_SEATS_PER_SHOW - preCheckHeldCount);
      throw new AppError(
        400,
        'HOLD_LIMIT_EXCEEDED',
        remainingAllowed === 0
          ? `You already have ${preCheckHeldCount} seats on hold for this show. Please complete payment or release your existing hold first.`
          : `You already have ${preCheckHeldCount} seats on hold for this show. You can only lock ${remainingAllowed} more seat(s).`
      );
    }

    // LAYER 1: Fast atomic Redis lock (SET key val NX EX 600)
    const acquiredRedisKeys: string[] = [];

    try {
      for (const seatId of seatIds) {
        const key = buildSeatLockKey(showId, seatId);
        const result = await redis.set(key, userId, 'EX', SEAT_HOLD_TTL_SECONDS, 'NX');

        if (result !== 'OK') {
          throw new AppError(
            409,
            'SEAT_ALREADY_LOCKED',
            'One or more selected seats were just locked by another user.'
          );
        }

        acquiredRedisKeys.push(key);
      }

      // LAYER 2: PostgreSQL Pessimistic Row-Level Lock (SELECT ... FOR UPDATE)
      const expiresAt = new Date(Date.now() + SEAT_HOLD_TTL_SECONDS * 1000);

      const booking = await prisma.$transaction(async (tx) => {
        // [ADDED] Serialize concurrent lock requests from the same user so two tabs clicking at 0ms cannot bypass the 6-seat cap
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "User"
          WHERE id = ${userId}
          FOR UPDATE
        `;

        // [ADDED] Authoritative inside-transaction count after acquiring the user lock
        const activeHeldCount = await tx.bookingItem.count({
          where: {
            booking: {
              userId,
              showId,
              status: 'PENDING',
              expiresAt: { gt: new Date() },
            },
          },
        });

        if (activeHeldCount + seatIds.length > MAX_HELD_SEATS_PER_SHOW) {
          const remainingAllowed = Math.max(0, MAX_HELD_SEATS_PER_SHOW - activeHeldCount);
          throw new AppError(
            400,
            'HOLD_LIMIT_EXCEEDED',
            remainingAllowed === 0
              ? `You already have ${activeHeldCount} seats on hold for this show. Please complete payment or release your existing hold first.`
              : `You already have ${activeHeldCount} seats on hold for this show. You can only lock ${remainingAllowed} more seat(s).`
          );
        }

        const lockedSeats = await tx.$queryRaw<
          Array<{
            id: string;
            status: string;
            price: number;
            rowLabel: string;
            seatNumber: number;
          }>
        >`
          SELECT id, status, price, "rowLabel", "seatNumber"
          FROM "Seat"
          WHERE id IN (${Prisma.join(seatIds)})
            AND "showId" = ${showId}
          FOR UPDATE
        `;

        if (lockedSeats.length !== seatIds.length) {
          throw new AppError(400, 'INVALID_SEATS', 'One or more seats do not belong to this show.');
        }

        const unavailableSeat = lockedSeats.find((s) => s.status !== 'AVAILABLE');
        if (unavailableSeat) {
          throw new AppError(
            409,
            'SEAT_UNAVAILABLE',
            `Seat ${unavailableSeat.rowLabel}${unavailableSeat.seatNumber} is no longer available.`
          );
        }

        const totalAmount = lockedSeats.reduce((sum, seat) => sum + seat.price, 0);

        await tx.seat.updateMany({
          where: { id: { in: seatIds } },
          data: { status: 'LOCKED' },
        });

        return tx.booking.create({
          data: {
            userId,
            showId,
            totalAmount,
            status: 'PENDING',
            expiresAt,
            items: {
              create: lockedSeats.map((seat) => ({
                seatId: seat.id,
                price: seat.price,
              })),
            },
          },
          include: {
            items: {
              include: {
                seat: {
                  select: {
                    id: true,
                    rowLabel: true,
                    seatNumber: true,
                    tier: true,
                    price: true,
                  },
                },
              },
            },
            show: {
              include: {
                event: {
                  select: {
                    id: true,
                    title: true,
                    venue: true,
                    city: true,
                  },
                },
              },
            },
          },
        });
      });

      // Schedule BullMQ delayed expiration job for 10 minutes
      await scheduleBookingExpiration(booking.id, SEAT_HOLD_TTL_SECONDS * 1000);

      return booking;
    } catch (error) {
      // Roll back any Redis locks acquired before the failure so seats aren't stranded
      if (acquiredRedisKeys.length > 0) {
        await redis.del(...acquiredRedisKeys);
      }
      throw error;
    }
  },

  async releaseBookingSeats(
    bookingId: string,
    targetStatus: 'EXPIRED' | 'CANCELLED'
  ): Promise<boolean> {
    const result = await prisma.$transaction(async (tx) => {
      const bookings = await tx.$queryRaw<
        Array<{ id: string; status: string; showId: string }>
      >`
        SELECT id, status, "showId"
        FROM "Booking"
        WHERE id = ${bookingId}
        FOR UPDATE
      `;

      const booking = bookings[0];
      if (!booking || booking.status !== 'PENDING') {
        return null;
      }

      const items = await tx.bookingItem.findMany({
        where: { bookingId },
        select: { seatId: true },
      });

      const seatIds = items.map((item) => item.seatId);

      await tx.booking.update({
        where: { id: bookingId },
        data: { status: targetStatus },
      });

      if (seatIds.length > 0) {
        await tx.seat.updateMany({
          where: {
            id: { in: seatIds },
            status: 'LOCKED',
          },
          data: { status: 'AVAILABLE' },
        });
      }

      return { showId: booking.showId, seatIds };
    });

    if (!result) {
      return false;
    }

    // Delete Redis hold keys after PostgreSQL transaction commits
    if (result.seatIds.length > 0) {
      const keys = result.seatIds.map((seatId) => buildSeatLockKey(result.showId, seatId));
      await redis.del(...keys);
    }

    return true;
  },

  async cancelBooking(userId: string, bookingId: string) {
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { id: true, userId: true, status: true },
    });

    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    if (booking.userId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot cancel another user’s booking.');
    }

    if (booking.status !== 'PENDING') {
      throw new AppError(
        400,
        'BOOKING_NOT_PENDING',
        `Cannot cancel a booking with status ${booking.status}.`
      );
    }

    await this.releaseBookingSeats(bookingId, 'CANCELLED');
    await removeBookingExpiration(bookingId);
  },

  async getUserBookings(userId: string) {
    return prisma.booking.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        show: {
          include: {
            event: {
              select: {
                id: true,
                title: true,
                category: true,
                venue: true,
                city: true,
                posterUrl: true,
              },
            },
          },
        },
        items: {
          include: {
            seat: {
              select: {
                id: true,
                rowLabel: true,
                seatNumber: true,
                tier: true,
              },
            },
          },
        },
      },
    });
  },
};