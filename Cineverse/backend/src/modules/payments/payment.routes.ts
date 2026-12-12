import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware';
import * as paymentService from './payment.service';

const router = Router();

router.post('/create-order', authenticate, async (req, res, next) => {
  try {
    const data = await paymentService.createPaymentOrder(req.user!.id, req.body.bookingId);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

router.post('/verify', authenticate, async (req, res, next) => {
  try {
    const booking = await paymentService.verifyAndConfirmPayment({
      userId: req.user!.id,
      bookingId: req.body.bookingId,
      razorpayOrderId: req.body.razorpayOrderId,
      razorpayPaymentId: req.body.razorpayPaymentId,
      razorpaySignature: req.body.razorpaySignature,
    });
    res.status(200).json({ success: true, data: { booking } });
  } catch (err) {
    next(err);
  }
});

export const paymentRoutes = router;
export default router;