import 'dotenv/config';
import { Worker, type Job, type ConnectionOptions } from 'bullmq';
import { redis } from '../config/redis.js';
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
// [UPDATED] Imported job constants, sweeper registration, and single-job cleanup helper
import {
  EXPIRATION_QUEUE_NAME,
  SWEEP_EXPIRED_JOB,
  registerExpirationSweeper,
  removeBookingExpiration,
  type ExpirationJobData,
} from './expiration.queue.js';
import { bookingService } from '../modules/bookings/booking.service.js';

const bullConnection = redis as unknown as ConnectionOptions;

// [ADDED] Extracted single-booking expiration logic so both timers and sweeper share it
const handleSingleBookingExpiration = async (
  jobId: string | undefined,
  bookingId: string
): Promise<void> => {
  logger.info({ jobId, bookingId }, 'Processing seat hold expiration check');

  const released = await bookingService.releaseBookingSeats(bookingId, 'EXPIRED');

  if (released) {
    logger.info({ bookingId }, 'Unpaid booking expired and seats released back to pool');
  } else {
    logger.info({ bookingId }, 'Skipped expiration (booking already confirmed or cancelled)');
  }
};

// [ADDED] Scans PostgreSQL directly for overdue PENDING bookings missed by individual timers
const handleDatabaseSweep = async (): Promise<void> => {
  const overdueBookings = await prisma.booking.findMany({
    where: {
      status: 'PENDING',
      expiresAt: {
        lt: new Date(),
      },
    },
    select: { id: true },
    take: 100, // Process in safe batches of 100 per cycle to avoid DB spikes
  });

  if (overdueBookings.length === 0) {
    return; // Stay silent when no stale bookings exist so logs remain clean
  }

  let releasedCount = 0;

  for (const booking of overdueBookings) {
    const released = await bookingService.releaseBookingSeats(booking.id, 'EXPIRED');
    if (released) {
      releasedCount++;
      // Clean up any orphaned delayed job in BullMQ if it still exists
      await removeBookingExpiration(booking.id).catch(() => {});
    }
  }

  logger.warn(
    { found: overdueBookings.length, releasedCount },
    'DB fallback sweeper recovered overdue PENDING bookings'
  );
};

const worker = new Worker<ExpirationJobData>(
  EXPIRATION_QUEUE_NAME,
  async (job: Job<ExpirationJobData>) => {
    // [UPDATED] Route between the 60s database sweep and individual 10-minute timers
    if (job.name === SWEEP_EXPIRED_JOB || job.data.type === 'SWEEP') {
      await handleDatabaseSweep();
      return;
    }

    await handleSingleBookingExpiration(job.id, job.data.bookingId);
  },
  {
    connection: bullConnection,
    concurrency: 5,
  }
);

// [UPDATED] Register the 60-second repeatable sweeper as soon as the worker connects
worker.on('ready', async () => {
  logger.info('🚀 BullMQ Expiration Worker is running and listening for jobs');
  try {
    await registerExpirationSweeper();
    logger.info('🛡️ 60-second PostgreSQL fallback expiration sweeper registered');
  } catch (err) {
    logger.error({ err }, 'Failed to register 60-second expiration sweeper');
  }
});

worker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, jobName: job?.name, err }, 'BullMQ Expiration Worker job failed');
});

const shutdown = async () => {
  logger.info('Shutting down BullMQ Expiration Worker...');
  await worker.close();
  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);