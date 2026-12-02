import { Router } from 'express';
import { paymentController } from './payment.controller.js';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { createOrderSchema, verifyPaymentSchema } from './payment.schema.js';

const router = Router();

router.post('/create-order', authenticate, validate(createOrderSchema), paymentController.createOrder);
router.post('/verify', authenticate, validate(verifyPaymentSchema), paymentController.verifyPayment);

// Public endpoint authenticated via HMAC-SHA256 x-razorpay-signature
router.post('/webhook', paymentController.handleWebhook);

export { router as paymentRoutes };
