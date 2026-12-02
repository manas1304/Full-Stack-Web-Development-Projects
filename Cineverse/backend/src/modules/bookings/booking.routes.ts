import { Router } from 'express';
import { bookingController } from './booking.controller.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { seatLockRateLimiter } from '../../middlewares/rateLimiter.middleware.js';
import { lockSeatsSchema, bookingIdParamSchema } from './booking.schema.js';

const router = Router();

router.post(
  '/lock',
  authenticate,
  seatLockRateLimiter,
  validate(lockSeatsSchema),
  bookingController.lockSeats
);

router.post(
  '/:bookingId/cancel',
  authenticate,
  validate(bookingIdParamSchema),
  bookingController.cancelBooking
);

router.get('/my-bookings', authenticate, bookingController.getMyBookings);

export { router as bookingRoutes };