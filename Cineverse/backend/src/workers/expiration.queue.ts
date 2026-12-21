import { Queue, type ConnectionOptions } from 'bullmq';
import { redis } from '../config/redis.js';

export const EXPIRATION_QUEUE_NAME = 'booking-expiration';

// [ADDED] Job name constants to distinguish single-booking timers from the DB fallback sweeper
export const EXPIRE_SINGLE_JOB = 'expire-unpaid-booking';
export const SWEEP_EXPIRED_JOB = 'sweep-expired-bookings';
export const SWEEPER_SCHEDULER_ID = 'db-expiration-sweeper';

// [UPDATED] Union type keeps backwards compatibility with any already-queued jobs in Redis
export type ExpirationJobData =
  | { type?: 'SINGLE'; bookingId: string }
  | { type: 'SWEEP' };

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
    EXPIRE_SINGLE_JOB, // [UPDATED] Uses constant instead of magic string
    { type: 'SINGLE', bookingId }, // [UPDATED] Explicitly tagged as SINGLE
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

// [ADDED] Idempotent 60-second repeatable job scheduler acting as a PostgreSQL safety net
export const registerExpirationSweeper = async (): Promise<void> => {
  await expirationQueue.upsertJobScheduler(
    SWEEPER_SCHEDULER_ID,
    {
      every: 60_000, // Runs every 60 seconds
    },
    {
      name: SWEEP_EXPIRED_JOB,
      data: { type: 'SWEEP' },
    }
  );
};