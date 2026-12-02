import type { Request, Response } from 'express';
import { bookingService } from './booking.service.js';
import type { LockSeatsInput } from './booking.schema.js';

export const bookingController = {
  async lockSeats(req: Request, res: Response): Promise<void> {
    const { showId, seatIds } = req.body as LockSeatsInput;
    const booking = await bookingService.lockSeats(req.user!.id, showId, seatIds);

    res.status(201).json({
      success: true,
      data: { booking },
    });
  },

  async cancelBooking(req: Request, res: Response): Promise<void> {
    await bookingService.cancelBooking(req.user!.id, req.params.bookingId as string);

    res.status(200).json({
      success: true,
      message: 'Seat hold released and booking cancelled.',
    });
  },

  async getMyBookings(req: Request, res: Response): Promise<void> {
    const bookings = await bookingService.getUserBookings(req.user!.id);

    res.status(200).json({
      success: true,
      data: { bookings },
    });
  },
};