import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { redis } from './config/redis.js';
import { logger } from './utils/logger.js';

const startServer = async () => {
  try {
    await prisma.$connect();
    logger.info('✅ Connected to PostgreSQL');

    const app = createApp();
    const server = app.listen(env.PORT, () => {
      logger.info(`🚀 Cineverse API running on http://localhost:${env.PORT}`);
    });

    const gracefulShutdown = async (signal: string) => {
      logger.info({ signal }, 'Received shutdown signal, closing resources gracefully...');

      server.close(async () => {
        await prisma.$disconnect();
        await redis.quit();
        logger.info('All connections closed. Exiting cleanly.');
        process.exit(0);
      });

      // Force exit if in-flight requests hang beyond 10 seconds
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10_000).unref();
    };

    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  } catch (error) {
    console.error('EXACT STARTUP ERROR:', error);
    logger.fatal({ error }, 'Failed to start Cineverse API server');
    process.exit(1);
  }
};

startServer();