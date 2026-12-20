import { z } from 'zod';

export const createOrderSchema = z.object({
  body: z.object({
    bookingId: z.string().uuid('Invalid booking ID'),
  }),
});

export const verifyPaymentSchema = z.object({
  body: z.object({
    bookingId: z.string().uuid('Invalid booking ID'),
    razorpayOrderId: z.string().trim().min(1, 'Order ID is required'),
    razorpayPaymentId: z.string().trim().min(1, 'Payment ID is required'),
    razorpaySignature: z.string().trim().min(1, 'Signature is required'),
  }),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>['body'];
export type VerifyPaymentInput = z.infer<typeof verifyPaymentSchema>['body'];
