import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from '../utils/AppError';

interface DecodedAccessToken {
  sub: string;
  role: string;
  type?: string;
}

export function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const cookieToken = req.cookies?.cineverse_access_token as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : undefined;

    const token = cookieToken || bearerToken;

    if (!token) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256'],
    }) as DecodedAccessToken;

    if (decoded.type && decoded.type !== 'access') {
      throw new AppError(401, 'INVALID_TOKEN_TYPE', 'Access token required.');
    }

    req.user = {
      id: decoded.sub,
      role: decoded.role,
    };

    next();
  } catch (err) {
    if (err instanceof AppError) {
      return next(err);
    }
    next(new AppError(401, 'TOKEN_EXPIRED', 'Session expired or invalid.'));
  }
}