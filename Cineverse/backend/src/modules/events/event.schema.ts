import { z } from 'zod';

export const eventIdParamSchema = z.object({
  params: z.object({
    eventId: z.string().uuid('Invalid event ID format'),
  }),
});

export const showIdParamSchema = z.object({
  params: z.object({
    showId: z.string().uuid('Invalid show ID format'),
  }),
});