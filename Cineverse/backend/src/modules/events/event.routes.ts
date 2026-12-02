import { Router } from 'express';
import { eventController } from './event.controller.js';
import { validate } from '../../middlewares/validate.middleware.js';
import { optionalAuthenticate } from '../../middlewares/optionalAuth.middleware.js';
import { eventIdParamSchema, showIdParamSchema } from './event.schema.js';

const router = Router();

router.get('/', eventController.listEvents);
router.get('/:eventId', validate(eventIdParamSchema), eventController.getEventById);
router.get(
  '/shows/:showId/seats',
  optionalAuthenticate,
  validate(showIdParamSchema),
  eventController.getShowSeatMap
);

export { router as eventRoutes };

