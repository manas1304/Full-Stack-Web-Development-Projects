import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

interface DecodedAccessToken {
  sub: string;
  role: string;
  type?: string;
}

export function optionalAuthenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    const cookieToken = req.cookies?.cineverse_access_token as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : undefined;

    const token = cookieToken || bearerToken;

    if (!token) {
      return next();
    }

    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256'],
    }) as DecodedAccessToken;

    if (!decoded.type || decoded.type === 'access') {
      req.user = {
        id: decoded.sub,
        role: decoded.role,
      };
    }
  } catch {
    // Guest or expired token: ignore silently so public seat map still loads
  }

  next();
}

// Alias export in case event.routes.ts imports either name
export const optionalAuth = optionalAuthenticate;