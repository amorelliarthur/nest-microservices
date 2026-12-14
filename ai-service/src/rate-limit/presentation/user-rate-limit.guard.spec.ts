import { HttpException, HttpStatus } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { FakeRateLimiter } from '../testing/fake-rate-limiter';
import { UserRateLimitGuard } from './user-rate-limit.guard';

const contextFor = (userId: string) => {
  const headers: Record<string, string> = {};
  const request = { user: { id: userId, role: 'USER', internalToken: 't' } };
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  };
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  return { context, headers };
};

describe('UserRateLimitGuard', () => {
  it('lets a request through while the user is under the limit', async () => {
    const guard = new UserRateLimitGuard(new FakeRateLimiter(2));
    const { context } = contextFor('user-1');

    await expect(guard.canActivate(context)).resolves.toBe(true);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  it('answers 429 with Retry-After once the user goes over the limit', async () => {
    const limiter = new FakeRateLimiter(1, 120);
    const guard = new UserRateLimitGuard(limiter);
    await guard.canActivate(contextFor('user-1').context);
    const { context, headers } = contextFor('user-1');

    const error = await guard.canActivate(context).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect((error as HttpException).getResponse()).toEqual({
      statusCode: 429,
      message: 'Too many requests to the AI service. Please try again later.',
    });
    expect(headers['Retry-After']).toBe('120');
  });

  it('counts each user separately, by the id of the authenticated user', async () => {
    const limiter = new FakeRateLimiter(1);
    const guard = new UserRateLimitGuard(limiter);
    await guard.canActivate(contextFor('user-1').context);

    await expect(guard.canActivate(contextFor('user-2').context)).resolves.toBe(
      true,
    );
    expect(limiter.hits).toEqual(['user-1', 'user-2']);
  });
});
