import type { INestApplication } from '@nestjs/common';
import { request as httpRequest } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { App } from 'supertest/types';
import { FakeConversationRepository } from '../src/assistant/testing/fake-conversation.repository';
import { FakeFinancialClient } from '../src/financial/testing/fake-financial.client';
import { FakeKnowledgeRepository } from '../src/knowledge/testing/fake-knowledge.repository';
import { LlmProviderError } from '../src/llm/domain/llm-provider.error';
import type {
  FakeLlmProvider,
  FakeReply,
} from '../src/llm/testing/fake-llm.provider';
import { FakeRateLimiter } from '../src/rate-limit/testing/fake-rate-limiter';
import type { TestAppOptions } from './support/create-test-app';
import { createTestApp } from './support/create-test-app';

interface SseEvent {
  event: string;
  data: unknown;
}

// Lê o corpo text/event-stream: blocos separados por linha em branco, com "event:" e "data:"
const parseSse = (body: string): SseEvent[] =>
  body
    .split('\n\n')
    .filter((block) => block.trim() !== '')
    .map((block) => {
      const lines = block.split('\n');
      const event = lines.find((l) => l.startsWith('event: '))!.slice(7);
      const data = lines.find((l) => l.startsWith('data: '))!.slice(6);
      return { event, data: JSON.parse(data) as unknown };
    });

const financial = new FakeFinancialClient({
  'user-1': [{ id: 'acc-1', type: 'CHECKING', balance: 1500.5 }],
});

describe('POST /assistant/ask/stream (e2e)', () => {
  let app: INestApplication<App>;
  let llm: FakeLlmProvider;
  let authHeaders: (userId: string) => Record<string, string>;

  const createApp = async (
    llmReplies: FakeReply[],
    options: TestAppOptions = {},
  ) => {
    ({ app, llm, authHeaders } = await createTestApp({
      llmReplies,
      financial,
      ...options,
    }));
  };

  afterEach(async () => {
    await app?.close();
  });

  const ask = (body: Record<string, unknown>, userId = 'user-1') =>
    request(app.getHttpServer())
      .post('/assistant/ask/stream')
      .set(authHeaders(userId))
      .send(body);

  it('streams the tools, the answer in chunks and a final event with the full answer', async () => {
    await createApp([
      { toolCalls: [{ id: 'call-1', name: 'list_accounts', arguments: {} }] },
      { chunks: ['Você tem', ' R$ 1.500,50.'] },
    ]);

    const response = await ask({ question: 'Qual é o meu saldo?' }).expect(200);

    expect(response.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(response.headers['cache-control']).toContain('no-cache');
    expect(parseSse(response.text)).toEqual([
      { event: 'tool', data: { name: 'list_accounts' } },
      { event: 'text', data: { text: 'Você tem' } },
      { event: 'text', data: { text: ' R$ 1.500,50.' } },
      {
        event: 'done',
        data: {
          conversationId: expect.any(String) as string,
          answer: 'Você tem R$ 1.500,50.',
          sources: [],
          proposals: [],
          toolsUsed: ['list_accounts'],
        },
      },
    ]);
  });

  it('numbers citations without ever sending a raw sourceId', async () => {
    const knowledge = new FakeKnowledgeRepository();
    knowledge.searchResults = [
      {
        documentId: 'produto-transacoes',
        documentTitle: 'Transações',
        section: 'Saldo insuficiente',
        category: 'produto',
        content: 'Saques sem saldo são recusados.',
        distance: 0.1,
      },
    ];
    await createApp(
      [
        {
          toolCalls: [
            {
              id: 'c1',
              name: 'search_knowledge',
              arguments: { query: 'saldo' },
            },
          ],
        },
        {
          chunks: [
            'Saques sem saldo são recusados [produto-transacoes#saldo',
            '-insuficiente].',
          ],
        },
      ],
      { knowledge },
    );

    const response = await ask({ question: 'Posso sacar sem saldo?' }).expect(
      200,
    );

    expect(response.text).not.toContain('produto-transacoes#');
    expect(parseSse(response.text).at(-1)).toMatchObject({
      event: 'done',
      data: {
        answer: 'Saques sem saldo são recusados [1].',
        sources: [
          { id: 1, document: 'Transações', section: 'Saldo insuficiente' },
        ],
      },
    });
  });

  it('continues a conversation sent in conversationId', async () => {
    const conversations = new FakeConversationRepository();
    const id = await conversations.start('user-1');
    await createApp(['Claro.'], { conversations });

    const response = await ask({
      question: 'E o saldo dela?',
      conversationId: id,
    }).expect(200);

    expect(parseSse(response.text).at(-1)).toMatchObject({
      data: { conversationId: id },
    });
    expect(conversations.turnsOf(id)).toHaveLength(1);
  });

  it('answers 401 without an internal token', async () => {
    await createApp(['Olá']);

    await request(app.getHttpServer())
      .post('/assistant/ask/stream')
      .send({ question: 'Qual é o meu saldo?' })
      .expect(401);
  });

  it('answers 400 for an invalid question, without calling the model', async () => {
    await createApp(['Olá']);

    await ask({ question: 'a' }).expect(400);

    expect(llm.requests).toHaveLength(0);
  });

  it('answers 404 for a conversation of another user, before any event', async () => {
    const conversations = new FakeConversationRepository();
    const id = await conversations.start('user-2');
    await createApp(['Olá'], { conversations });

    const response = await ask({
      question: 'Qual é o meu saldo?',
      conversationId: id,
    }).expect(404);

    expect(response.headers['content-type']).toMatch(/json/);
    expect(llm.requests).toHaveLength(0);
  });

  it('answers 429 over the rate limit, shared with POST /assistant/ask', async () => {
    await createApp(['Olá', 'Olá'], { rateLimiter: new FakeRateLimiter(1) });
    await request(app.getHttpServer())
      .post('/assistant/ask')
      .set(authHeaders('user-1'))
      .send({ question: 'Qual é o meu saldo?' })
      .expect(200);

    await ask({ question: 'Qual é o meu saldo?' }).expect(429);
  });

  it('ends with a generic error event when the model fails in the middle', async () => {
    const conversations = new FakeConversationRepository();
    const id = await conversations.start('user-1');
    await createApp(
      [
        {
          chunks: ['Você tem'],
          error: new LlmProviderError('secret provider detail', true, 503),
        },
      ],
      { conversations },
    );

    const response = await ask({
      question: 'Qual é o meu saldo?',
      conversationId: id,
    }).expect(200);

    expect(parseSse(response.text)).toEqual([
      { event: 'text', data: { text: 'Você tem' } },
      {
        event: 'error',
        data: {
          statusCode: 503,
          message:
            'The AI service is temporarily unavailable. Please try again shortly.',
        },
      },
    ]);
    expect(response.text).not.toContain('secret provider detail');
    expect(conversations.turnsOf(id)).toEqual([]);
  });

  it('ends with a generic 500 error event for an unexpected failure', async () => {
    await createApp([{ chunks: [], error: new TypeError('bug detail') }]);

    const response = await ask({ question: 'Qual é o meu saldo?' }).expect(200);

    expect(parseSse(response.text)).toEqual([
      {
        event: 'error',
        data: { statusCode: 500, message: 'Internal server error' },
      },
    ]);
  });

  it('never calls the model when the client disconnects while the conversation loads', async () => {
    // O histórico só volta quando o teste libera: o cliente desconecta antes disso
    let releaseHistory!: () => void;
    const historyReleased = new Promise<void>((r) => (releaseHistory = r));
    class SlowConversationRepository extends FakeConversationRepository {
      override async recentTurns(
        userId: string,
        conversationId: string,
        limit: number,
      ) {
        await historyReleased;
        return super.recentTurns(userId, conversationId, limit);
      }
    }
    const conversations = new SlowConversationRepository();
    const id = await conversations.start('user-1');
    await createApp([{ chunks: ['Você tem R$ 1.500,50.'] }], { conversations });
    await app.listen(0);
    const server = app.getHttpServer() as unknown as Server;
    const { port } = server.address() as AddressInfo;

    const req = httpRequest({
      port,
      method: 'POST',
      path: '/assistant/ask/stream',
      headers: {
        ...authHeaders('user-1'),
        'content-type': 'application/json',
      },
    });
    req.on('error', () => undefined);
    req.end(
      JSON.stringify({ question: 'Qual é o meu saldo?', conversationId: id }),
    );
    // Espera a requisição chegar ao repositório e então desconecta
    await new Promise((r) => setTimeout(r, 100));
    req.destroy();
    await new Promise((r) => setTimeout(r, 100));
    releaseHistory();
    await new Promise((r) => setTimeout(r, 100));

    expect(llm.requests).toHaveLength(0);
    expect(conversations.turnsOf(id)).toEqual([]);
  });

  it('cancels the model call and stores nothing when the client disconnects', async () => {
    const conversations = new FakeConversationRepository();
    const id = await conversations.start('user-1');
    // Muitos pedaços: o cliente desconecta logo depois do primeiro
    await createApp(
      [{ chunks: Array.from({ length: 1000 }, (_, i) => `${i} `) }],
      { conversations },
    );
    await app.listen(0);
    const server = app.getHttpServer() as unknown as Server;
    const { port } = server.address() as AddressInfo;
    const body = JSON.stringify({
      question: 'Qual é o meu saldo?',
      conversationId: id,
    });

    await new Promise<void>((resolve, reject) => {
      const req = httpRequest(
        {
          port,
          method: 'POST',
          path: '/assistant/ask/stream',
          headers: {
            ...authHeaders('user-1'),
            'content-type': 'application/json',
          },
        },
        (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        },
      );
      req.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ECONNRESET') reject(error);
      });
      req.end(body);
    });

    // Espera o servidor perceber a desconexão
    const signal = llm.requests[0].signal!;
    for (let i = 0; i < 50 && !signal.aborted; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(signal.aborted).toBe(true);
    expect(conversations.turnsOf(id)).toEqual([]);
  });
});
