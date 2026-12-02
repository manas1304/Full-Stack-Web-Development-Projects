import 'dotenv/config';
import { Worker, type Job, type ConnectionOptions } from 'bullmq';
import { redis } from '../config/redis.js';
import { prisma } from '../config/prisma.js';
import { logger } from '../utils/logger.js';
import { EXPIRATION_QUEUE_NAME, type ExpirationJobData } from './expiration.queue.js';
import { bookingService } from '../modules/bookings/booking.service.js';

const bullConnection = redis as unknown as ConnectionOptions;

const worker = new Worker<ExpirationJobData>(
  EXPIRATION_QUEUE_NAME,
  async (job: Job<ExpirationJobData>) => {
    const { bookingId } = job.data;
    logger.info({ jobId: job.id, bookingId }, 'Processing seat hold expiration check');

    const released = await bookingService.releaseBookingSeats(bookingId, 'EXPIRED');

    if (released) {
      logger.info({ bookingId }, 'Unpaid booking expired and seats released back to pool');
    } else {
      logger.info({ bookingId }, 'Skipped expiration (booking already confirmed or cancelled)');
    }
  },
  {
    connection: bullConnection,
    concurrency: 5,
  }
);

worker.on('ready', () => {
  logger.info('🚀 BullMQ Expiration Worker is running and listening for jobs');
});

worker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, err }, 'BullMQ Expiration Worker job failed');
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