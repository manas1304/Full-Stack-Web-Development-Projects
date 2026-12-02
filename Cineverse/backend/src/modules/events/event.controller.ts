import type { Request, Response } from 'express';
import { eventService } from './event.service.js';

export const eventController = {
  async listEvents(_req: Request, res: Response): Promise<void> {
    const events = await eventService.listEvents();
    res.status(200).json({
      success: true,
      data: { events },
    });
  },

  async getEventById(req: Request, res: Response): Promise<void> {
    const event = await eventService.getEventById(req.params.eventId as string);
    res.status(200).json({
      success: true,
      data: { event },
    });
  },

  async getShowSeatMap(req: Request, res: Response): Promise<void> {
    const data = await eventService.getShowSeatMap(req.params.showId as string, req.user?.id);
    res.status(200).json({
      success: true,
      data,
    });
  },
};