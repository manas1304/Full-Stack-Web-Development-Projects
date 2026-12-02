import { Queue, type ConnectionOptions } from 'bullmq';
import { redis } from '../config/redis.js';

export const EXPIRATION_QUEUE_NAME = 'booking-expiration';

export interface ExpirationJobData {
  bookingId: string;
}

const bullConnection = redis as unknown as ConnectionOptions;

export const expirationQueue = new Queue<ExpirationJobData>(EXPIRATION_QUEUE_NAME, {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: true,
    removeOnFail: 100,
  },
});

export const scheduleBookingExpiration = async (
  bookingId: string,
  delayMs: number
): Promise<void> => {
  await expirationQueue.add(
    'expire-unpaid-booking',
    { bookingId },
    {
      jobId: `expire-booking-${bookingId}`,
      delay: delayMs,
    }
  );
};

export const removeBookingExpiration = async (bookingId: string): Promise<void> => {
  const job = await expirationQueue.getJob(`expire-booking-${bookingId}`);
  if (job) {
    await job.remove();
  }
};

