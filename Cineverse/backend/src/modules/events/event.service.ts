import { prisma } from '../../config/prisma.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../utils/AppError.js';

export type LiveSeatStatus = 'AVAILABLE' | 'SELECTED_BY_ME' | 'LOCKED_BY_OTHER' | 'BOOKED';

export const eventService = {
  async listEvents() {
    return prisma.event.findMany({
      include: {
        shows: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            screenName: true,
            startTime: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  },

  async getEventById(eventId: string) {
    const event = await prisma.event.findUnique({
      where: { id: eventId },
      include: {
        shows: {
          orderBy: { startTime: 'asc' },
          select: {
            id: true,
            screenName: true,
            startTime: true,
          },
        },
      },
    });

    if (!event) {
      throw new AppError(404, 'EVENT_NOT_FOUND', 'Event not found.');
    }

    return event;
  },

  async getShowSeatMap(showId: string, currentUserId?: string) {
    const show = await prisma.show.findUnique({
      where: { id: showId },
      include: {
        event: {
          select: {
            id: true,
            title: true,
            category: true,
            venue: true,
            city: true,
          },
        },
        seats: {
          orderBy: [{ rowLabel: 'asc' }, { seatNumber: 'asc' }],
        },
      },
    });

    if (!show) {
      throw new AppError(404, 'SHOW_NOT_FOUND', 'Show not found.');
    }

    // Fetch all active Redis lock owners and remaining TTLs in a single network round-trip
    const pipeline = redis.pipeline();
    for (const seat of show.seats) {
      const key = `lock:show:${showId}:seat:${seat.id}`;
      pipeline.get(key);
      pipeline.ttl(key);
    }
    const redisResults = await pipeline.exec();

    let myHoldExpiresInSeconds: number | null = null;

    const liveSeats = show.seats.map((seat, index) => {
      const lockOwner = (redisResults?.[index * 2]?.[1] as string | null) ?? null;
      const ttl = (redisResults?.[index * 2 + 1]?.[1] as number | null) ?? -2;

      let liveStatus: LiveSeatStatus = 'AVAILABLE';

      if (seat.status === 'BOOKED') {
        liveStatus = 'BOOKED';
      } else if (lockOwner && ttl > 0) {
        if (currentUserId && lockOwner === currentUserId) {
          liveStatus = 'SELECTED_BY_ME';
          if (myHoldExpiresInSeconds === null || ttl < myHoldExpiresInSeconds) {
            myHoldExpiresInSeconds = ttl;
          }
        } else {
          liveStatus = 'LOCKED_BY_OTHER';
        }
      }

      return {
        id: seat.id,
        rowLabel: seat.rowLabel,
        seatNumber: seat.seatNumber,
        label: `${seat.rowLabel}${seat.seatNumber}`,
        tier: seat.tier,
        price: seat.price,
        status: liveStatus,
      };
    });

    return {
      show: {
        id: show.id,
        screenName: show.screenName,
        startTime: show.startTime,
        event: show.event,
      },
      myHoldExpiresInSeconds,
      seats: liveSeats,
    };
  },
};