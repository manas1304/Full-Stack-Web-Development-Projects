import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { paymentController } from './payment.controller.js';
import { createOrderSchema, verifyPaymentSchema } from './payment.schema.js';

const router = Router();

router.post(
  '/create-order',
  authenticate,
  validate(createOrderSchema),
  paymentController.createOrder
);

router.post(
  '/verify',
  authenticate,
  validate(verifyPaymentSchema),
  paymentController.verifyPayment
);

router.post('/webhook', paymentController.handleWebhook);

export const paymentRoutes = router;
export default router;
