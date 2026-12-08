import type { Request, Response, NextFunction, CookieOptions } from 'express';
import { authService } from './auth.service';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: string };
    }
  }
}

const isProduction = env.NODE_ENV === 'production';

const ACCESS_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
  maxAge: 15 * 60 * 1000, // 15 minutes
};

const REFRESH_COOKIE_OPTIONS: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/api/v1/auth', // Browser only sends this cookie to /auth/refresh & /auth/logout
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  res.cookie('cineverse_access_token', accessToken, ACCESS_COOKIE_OPTIONS);
  res.cookie('cineverse_refresh_token', refreshToken, REFRESH_COOKIE_OPTIONS);
}

function clearAuthCookies(res: Response) {
  res.clearCookie('cineverse_access_token', {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie('cineverse_refresh_token', {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/api/v1/auth',
  });
}

export class AuthController {
  async signup(req: Request, res: Response, next: NextFunction) {
    try {
      const { user, accessToken, refreshToken } = await authService.signup(req.body);
      setAuthCookies(res, accessToken, refreshToken);

      res.status(201).json({
        success: true,
        data: { user, accessToken }, // accessToken kept for CLI/stressTest compatibility
      });
    } catch (err) {
      next(err);
    }
  }

  async login(req: Request, res: Response, next: NextFunction) {
    try {
      const { user, accessToken, refreshToken } = await authService.login(req.body);
      setAuthCookies(res, accessToken, refreshToken);

      res.status(200).json({
        success: true,
        data: { user, accessToken },
      });
    } catch (err) {
      next(err);
    }
  }

  async refresh(req: Request, res: Response, next: NextFunction) {
    try {
      const rawRefreshToken = req.cookies?.cineverse_refresh_token;
      if (!rawRefreshToken) {
        clearAuthCookies(res);
        throw new AppError(401, 'NO_REFRESH_TOKEN', 'Refresh token missing. Please sign in.');
      }

      const { user, accessToken, refreshToken } =
        await authService.rotateRefreshToken(rawRefreshToken);
      setAuthCookies(res, accessToken, refreshToken);

      res.status(200).json({
        success: true,
        data: { user },
      });
    } catch (err) {
      clearAuthCookies(res);
      next(err);
    }
  }

  async logout(req: Request, res: Response, next: NextFunction) {
    try {
      const rawRefreshToken = req.cookies?.cineverse_refresh_token;
      await authService.revokeRefreshToken(rawRefreshToken);
      clearAuthCookies(res);

      res.status(200).json({
        success: true,
        data: { message: 'Logged out successfully.' },
      });
    } catch (err) {
      next(err);
    }
  }

  async getMe(req: Request, res: Response, next: NextFunction) {
    try {
      const user = await authService.getMe(req.user!.id);
      res.status(200).json({
        success: true,
        data: { user },
      });
    } catch (err) {
      next(err);
    }
  }
}

export const authController = new AuthController();