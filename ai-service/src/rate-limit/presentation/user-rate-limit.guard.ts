import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import type { RequestWithUser } from '../../shared/auth/authenticated-user';
import { RATE_LIMITER } from '../domain/rate-limiter.port';
import type { RateLimiter } from '../domain/rate-limiter.port';

// Limits the requests that reach the LLM, per user. Runs after the global
// UserContextGuard, so request.user is already the authenticated user
@Injectable()
export class UserRateLimitGuard implements CanActivate {
  constructor(@Inject(RATE_LIMITER) private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const { user } = http.getRequest<RequestWithUser>();
    // Sem usuário não há o que contar: nunca deixa passar uma rota pública por engano
    if (!user) throw new UnauthorizedException('Missing user context');

    const { allowed, retryAfterSeconds } = await this.limiter.hit(user.id);
    if (allowed) return true;

    http
      .getResponse<Response>()
      .setHeader('Retry-After', String(retryAfterSeconds));
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Too many requests to the AI service. Please try again later.',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
