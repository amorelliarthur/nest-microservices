import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types';
import type { FakeLlmProvider } from '../src/llm/testing/fake-llm.provider';
import { FakeRateLimiter } from '../src/rate-limit/testing/fake-rate-limiter';
import { createTestApp } from './support/create-test-app';

describe('Rate limit per user (e2e)', () => {
  let app: INestApplication<App>;
  let llm: FakeLlmProvider;
  let authHeaders: (userId: string) => Record<string, string>;

  beforeEach(async () => {
    ({ app, llm, authHeaders } = await createTestApp({
      llmReplies: ['Olá!', '{"category":"transporte","confidence":0.9}'],
      rateLimiter: new FakeRateLimiter(1, 60),
    }));
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers 429 on /assistant/ask over the limit without calling the model', async () => {
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo?' })
      .expect(200);
    const callsBefore = llm.requests.length;

    const response = await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo agora?' })
      .expect(429);

    expect(response.headers['retry-after']).toBe('60');
    expect(llm.requests).toHaveLength(callsBefore);
  });

  it('shares the same limit between /assistant/ask and /transactions/classify', async () => {
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo?' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/transactions/classify')
      .set(authHeaders('user-1'))
      .send({ description: 'Uber para o aeroporto' })
      .expect(429);
  });

  it('does not limit the approval of proposals, which never call the model', async () => {
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo?' })
      .expect(200);

    await request(app.getHttpServer())
      .post('/assistant/proposals/00000000-0000-4000-8000-000000000000/reject')
      .set(authHeaders('user-1'))
      .expect(404);
  });

  it('checks the internal token before counting', async () => {
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .send({ question: 'Qual é o meu saldo?' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo?' })
      .expect(200);
  });
});
