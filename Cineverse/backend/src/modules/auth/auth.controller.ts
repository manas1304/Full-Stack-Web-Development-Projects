import type { Request, Response } from 'express';
import { authService } from './auth.service.js';
import type { SignupInput, LoginInput } from './auth.schema.js';

export const authController = {
  async signup(req: Request, res: Response): Promise<void> {
    const result = await authService.signup(req.body as SignupInput);
    res.status(201).json({
      success: true,
      data: result,
    });
  },

  async login(req: Request, res: Response): Promise<void> {
    const result = await authService.login(req.body as LoginInput);
    res.status(200).json({
      success: true,
      data: result,
    });
  },

  async getMe(req: Request, res: Response): Promise<void> {
    const user = await authService.getMe(req.user!.id);
    res.status(200).json({
      success: true,
      data: { user },
    });
  },
};

