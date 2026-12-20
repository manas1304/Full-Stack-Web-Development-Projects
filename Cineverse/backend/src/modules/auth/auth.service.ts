import crypto from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { prisma } from '../../config/prisma.js';
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import type { SignupInput, LoginInput } from './auth.schema.js';

const ACCESS_TOKEN_TTL_SEC = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

const buildRefreshSessionKey = (userId: string, jti: string): string =>
  `refresh:${userId}:${jti}`;

const buildUserSessionsSetKey = (userId: string): string =>
  `refresh:user:${userId}`;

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

    // Store active refresh token ID and index it in the user's Redis SET (avoids blocking KEYS scans)
    const sessionKey = buildRefreshSessionKey(userId, jti);
    const userSessionsKey = buildUserSessionsSetKey(userId);
    const pipeline = redis.pipeline();
    pipeline.set(sessionKey, '1', 'EX', REFRESH_TOKEN_TTL_SEC);
    pipeline.sadd(userSessionsKey, jti);
    pipeline.expire(userSessionsKey, REFRESH_TOKEN_TTL_SEC);
    await pipeline.exec();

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

    const redisKey = buildRefreshSessionKey(decoded.sub, decoded.jti);
    const userSessionsKey = buildUserSessionsSetKey(decoded.sub);

    // Atomically consume the one-time refresh token (returns 1 if present, 0 if already used/revoked)
    const consumed = await redis.del(redisKey);

    // REUSE DETECTION: Valid signature, but jti was already rotated -> potential token theft!
    if (consumed === 0) {
      const activeJtis = await redis.smembers(userSessionsKey);
      const keysToDelete = [
        userSessionsKey,
        ...activeJtis.map((activeJti) => buildRefreshSessionKey(decoded.sub, activeJti)),
      ];
      await redis.del(...keysToDelete);

      throw new AppError(
        401,
        'TOKEN_REUSE_DETECTED',
        'Security alert: session invalidated. Please sign in again.'
      );
    }

    await redis.srem(userSessionsKey, decoded.jti);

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
        const pipeline = redis.pipeline();
        pipeline.del(buildRefreshSessionKey(decoded.sub, decoded.jti));
        pipeline.srem(buildUserSessionsSetKey(decoded.sub), decoded.jti);
        await pipeline.exec();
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