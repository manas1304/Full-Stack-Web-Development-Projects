import crypto from "node:crypto";
import express, { type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { env } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { redis } from "./config/redis.js";
import { logger } from "./utils/logger.js";
import { AppError } from "./utils/AppError.js";
import { apiRateLimiter } from "./middlewares/rateLimiter.middleware.js";
import { globalErrorHandler } from "./middlewares/error.middleware.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { eventRoutes } from "./modules/events/event.routes.js";
import { bookingRoutes } from "./modules/bookings/booking.routes.js";
import { paymentRoutes } from "./modules/payments/payment.routes.js";
import cookieParser from "cookie-parser";

declare global {
  namespace Express {
    interface Request {
      rawBody?: Buffer;
    }
  }
}

export const createApp = () => {
  const app = express();

  // Trust reverse proxy headers (e.g., Render/Railway/Nginx) so rate-limiters use real client IPs
  app.set("trust proxy", env.TRUST_PROXY);

  // 1. Attach unique X-Request-Id to every incoming request
  app.use((req, res, next) => {
    const requestId =
      (req.headers["x-request-id"] as string) || crypto.randomUUID();
    req.headers["x-request-id"] = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });

  // 2. Structured HTTP logging
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.headers["x-request-id"] as string,
      autoLogging: {
        ignore: (req) => req.url === "/health/live",
      },
    }),
  );

  // 3. Security headers & CORS
  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL,
      credentials: true,
    }),
  );

  // 4. JSON body parser with rawBuffer capture for Razorpay webhooks
  app.use(
    express.json({
      limit: "100kb",
      verify: (req: Request, _res, buf) => {
        req.rawBody = buf;
      },
    }),
  );
  app.use(cookieParser());

  // 5. Health Check Endpoints (Liveness & Readiness)
  app.get("/health/live", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok", uptime: process.uptime() });
  });

  app.get("/health/ready", async (_req: Request, res: Response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const pong = await redis.ping();
      if (pong !== "PONG") throw new Error("Redis PING failed");

      res.status(200).json({
        status: "ready",
        postgres: "connected",
        redis: "connected",
      });
    } catch (error) {
      res.status(503).json({
        status: "unavailable",
        error:
          error instanceof Error ? error.message : "Dependency check failed",
      });
    }
  });

  // 6. Rate-limited API v1 routes (excluding Razorpay webhooks)
  app.use("/api/v1", (req, res, next) => {
    if (req.originalUrl.includes("/payments/webhook")) {
      return next();
    }
    return apiRateLimiter(req, res, next);
  });

  app.use("/api/v1/auth", authRoutes);
  app.use("/api/v1/events", eventRoutes);
  app.use("/api/v1/bookings", bookingRoutes);
  app.use("/api/v1/payments", paymentRoutes);

  // 7. 404 Catch-all & Centralized Error Handler
  app.use((req: Request, _res: Response) => {
    throw new AppError(
      404,
      "ROUTE_NOT_FOUND",
      `Cannot ${req.method} ${req.originalUrl}`,
    );
  });

  app.use(globalErrorHandler);

  return app;
};
