import { z } from 'zod';

export const lockSeatsSchema = z.object({
  body: z.object({
    showId: z.string().uuid('Invalid show ID'),
    seatIds: z
      .array(z.string().uuid('Invalid seat ID'))
      .min(1, 'Select at least 1 seat')
      .max(6, 'You can book a maximum of 6 seats per transaction'),
  }),
});

export const bookingIdParamSchema = z.object({
  params: z.object({
    bookingId: z.string().uuid('Invalid booking ID'),
  }),
});

export type LockSeatsInput = z.infer<typeof lockSeatsSchema>['body'];