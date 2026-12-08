import crypto from 'crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { prisma } from '../../config/prisma';
import { redis } from '../../config/redis';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';
import type { SignupInput, LoginInput } from './auth.schema';

const ACCESS_TOKEN_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

interface AccessTokenPayload {
  sub: string;
  role: string;
  type: 'access';
}

interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export class AuthService {
  private async issueTokenPair(userId: string, role: string) {
    const jti = crypto.randomUUID();

    const accessToken = jwt.sign(
      { sub: userId, role, type: 'access' } satisfies AccessTokenPayload,
      env.JWT_SECRET,
      { expiresIn: ACCESS_TOKEN_TTL_SEC }
    );

    const refreshToken = jwt.sign(
      { sub: userId, jti, type: 'refresh' } satisfies RefreshTokenPayload,
      env.JWT_REFRESH_SECRET,
      { expiresIn: REFRESH_TOKEN_TTL_SEC }
    );

    // Store active refresh token ID in Redis for single-use rotation & instant revocation
    await redis.set(`refresh:${userId}:${jti}`, '1', 'EX', REFRESH_TOKEN_TTL_SEC);

    return { accessToken, refreshToken };
  }

  async signup(input: SignupInput) {
    const existing = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (existing) {
      throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
    }

    const passwordHash = await argon2.hash(input.password);

    const user = await prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        phone: input.phone,
        passwordHash,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
      },
    });

    const tokens = await this.issueTokenPair(user.id, user.role);
    return { user, ...tokens };
  }

  async login(input: LoginInput) {
    const user = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (!user) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const isPasswordValid = await argon2.verify(user.passwordHash, input.password);
    if (!isPasswordValid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const tokens = await this.issueTokenPair(user.id, user.role);

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
      },
      ...tokens,
    };
  }

  async rotateRefreshToken(rawRefreshToken: string) {
    let decoded: RefreshTokenPayload;
    try {
      decoded = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET, {
        algorithms: ['HS256'],
      }) as RefreshTokenPayload;
    } catch {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');
    }

    if (decoded.type !== 'refresh' || !decoded.sub || !decoded.jti) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Malformed refresh token.');
    }

    const redisKey = `refresh:${decoded.sub}:${decoded.jti}`;
    const exists = await redis.get(redisKey);

    // REUSE DETECTION: Valid signature, but jti was already rotated -> potential token theft!
    if (!exists) {
      const allSessionKeys = await redis.keys(`refresh:${decoded.sub}:*`);
      if (allSessionKeys.length > 0) {
        await redis.del(...allSessionKeys);
      }
      throw new AppError(
        401,
        'TOKEN_REUSE_DETECTED',
        'Security alert: session invalidated. Please sign in again.'
      );
    }

    // Invalidate the old refresh token immediately (one-time use)
    await redis.del(redisKey);

    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: { id: true, name: true, email: true, phone: true, role: true },
    });

    if (!user) {
      throw new AppError(401, 'USER_NOT_FOUND', 'User account no longer exists.');
    }

    const tokens = await this.issueTokenPair(user.id, user.role);
    return { user, ...tokens };
  }

  async revokeRefreshToken(rawRefreshToken?: string) {
    if (!rawRefreshToken) return;
    try {
      const decoded = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET, {
        algorithms: ['HS256'],
      }) as RefreshTokenPayload;
      if (decoded.sub && decoded.jti) {
        await redis.del(`refresh:${decoded.sub}:${decoded.jti}`);
      }
    } catch {
      // Ignore expired/invalid tokens during logout
    }
  }

  async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }

    return user;
  }
}

export const authService = new AuthService();