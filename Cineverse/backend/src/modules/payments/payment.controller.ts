import type { Request, Response } from 'express';
import { paymentService } from './payment.service.js';
import type { CreateOrderInput, VerifyPaymentInput } from './payment.schema.js';

export const paymentController = {
  async createOrder(req: Request, res: Response): Promise<void> {
    const { bookingId } = req.body as CreateOrderInput;
    const orderData = await paymentService.createPaymentOrder(req.user!.id, bookingId);

    res.status(200).json({
      success: true,
      data: orderData,
    });
  },

  async verifyPayment(req: Request, res: Response): Promise<void> {
    const booking = await paymentService.verifyAndConfirmPayment(
      req.user!.id,
      req.body as VerifyPaymentInput
    );

    res.status(200).json({
      success: true,
      data: { booking },
    });
  },

  async handleWebhook(req: Request, res: Response): Promise<void> {
    const signature = req.headers['x-razorpay-signature'] as string | undefined;
    const eventId = req.headers['x-razorpay-event-id'] as string | undefined;

    const result = await paymentService.handleWebhook(
      req.rawBody,
      signature,
      eventId,
      req.body
    );

    // Return 200 OK for valid/duplicate webhooks so Razorpay stops retrying
    res.status(200).json({
      success: true,
      data: result,
    });
  },
};
