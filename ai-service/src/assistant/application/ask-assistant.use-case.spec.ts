import { z } from 'zod';
import type { ToolCall } from '../../llm/domain/llm-provider.port';
import { FakeLlmProvider } from '../../llm/testing/fake-llm.provider';
import type { FakeReply } from '../../llm/testing/fake-llm.provider';
import { AgentLoopLimitError } from '../domain/agent-loop-limit.error';
import { ConversationNotFoundError } from '../domain/conversation-not-found.error';
import { FakeConversationRepository } from '../testing/fake-conversation.repository';
import {
  AskAssistantUseCase,
  MAX_HISTORY_TURNS,
  MAX_ITERATIONS,
} from './ask-assistant.use-case';
import type { AssistantStreamEvent } from './ask-assistant.use-case';
import { defineTool } from './tools/tool';
import { ToolRegistry } from './tools/tool-registry';

// Tool que registra uma proposta, como a propose_transaction faz
const proposeTool = defineTool({
  name: 'propose',
  description: 'Proposes a transaction',
  schema: z.object({}),
  execute: (_args, context) => {
    context.proposals?.push({
      id: 'prop-1',
      accountId: 'acc-1',
      type: 'TRANSFER',
      amountCents: 30050,
      description: 'Reserva',
      targetAccountId: 'acc-2',
      status: 'PENDING',
      transactionId: null,
      expiresAt: new Date('2026-10-20T12:10:00Z'),
    });
    return Promise.resolve({ proposalId: 'prop-1' });
  },
});

// Tool simples: o teste do loop não deve depender das regras financeiras
const getValueTool = defineTool({
  name: 'get_value',
  description: 'Returns a value for a key',
  schema: z.object({ key: z.string() }),
  execute: ({ key }, { caller }) =>
    Promise.resolve({
      value: `${key}-${caller.userId}-${caller.internalToken}`,
    }),
});

// Tool que registra uma fonte citável, como a search_knowledge faz
const findDocTool = defineTool({
  name: 'find_doc',
  description: 'Finds a document',
  schema: z.object({}),
  execute: (_args, context) => {
    context.sources?.add({
      sourceId: 'doc#secao',
      document: 'Documento',
      section: 'Seção',
    });
    return Promise.resolve({ ok: true });
  },
});

const toolCall = (
  name: string,
  args: Record<string, unknown>,
  id = 'call-1',
): ToolCall => ({
  id,
  name,
  arguments: args,
  providerData: { thoughtSignature: 'sig-1' },
});

const caller = { userId: 'user-1', internalToken: 'internal-token-1' };

const makeSut = (
  replies: FakeReply[],
  conversations = new FakeConversationRepository(),
  now = new Date('2026-10-20T12:00:00Z'),
) => {
  const llm = new FakeLlmProvider(replies);
  const useCase = new AskAssistantUseCase(
    llm,
    new ToolRegistry([getValueTool, findDocTool, proposeTool]),
    () => now,
    conversations,
    'America/Sao_Paulo',
  );
  return { llm, useCase, conversations };
};

describe('AskAssistantUseCase', () => {
  it('returns the answer directly when no tool is requested', async () => {
    const { llm, useCase } = makeSut(['Olá! Como posso ajudar?']);

    await expect(useCase.execute('Oi', caller)).resolves.toEqual({
      conversationId: expect.any(String),
      answer: 'Olá! Como posso ajudar?',
      sources: [],
      proposals: [],
      toolsUsed: [],
    });

    const [request] = llm.requests;
    expect(request.tools?.map((t) => t.name)).toEqual([
      'get_value',
      'find_doc',
      'propose',
    ]);
    expect(request.system).toContain('2026-10-20');
    expect(request.system).toContain('search_knowledge');
  });

  // The case of issue #15: at 22h on October 31 in Brasília, it is already November 1 in UTC
  it('tells the model the local date of the configured time zone', async () => {
    const { llm, useCase } = makeSut(
      ['Ok'],
      new FakeConversationRepository(),
      new Date('2026-11-01T01:00:00Z'),
    );

    await useCase.execute('Quanto gastei este mês?', caller);

    const { system } = llm.requests[0];
    expect(system).toContain('Today is 2026-10-31');
    expect(system).toContain('America/Sao_Paulo');
    expect(system).not.toContain('(UTC)');
  });

  it('tells the model to use the categories computed in code and never leave amounts out', async () => {
    const { llm, useCase } = makeSut(['Ok']);

    await useCase.execute('Com o que eu gastei?', caller);

    const { system } = llm.requests[0];
    expect(system).toContain('use spendingByCategory');
    expect(system).toContain('Never classify transactions yourself');
    expect(system).toContain('never leave out a transaction');
    expect(system).toContain('need or a want');
  });

  it('runs the requested tools with the authenticated user and sends the results back', async () => {
    const call = toolCall('get_value', { key: 'a' });
    const { llm, useCase } = makeSut([
      { text: 'Vou verificar.', toolCalls: [call] },
      'O valor é a-user-1.',
    ]);

    await expect(useCase.execute('Qual o valor?', caller)).resolves.toEqual({
      conversationId: expect.any(String),
      answer: 'O valor é a-user-1.',
      sources: [],
      proposals: [],
      toolsUsed: ['get_value'],
    });

    expect(llm.requests[1].messages).toEqual([
      { role: 'user', content: 'Qual o valor?' },
      { role: 'assistant', content: 'Vou verificar.', toolCalls: [call] },
      {
        role: 'tool',
        toolCallId: 'call-1',
        toolName: 'get_value',
        content: '{"value":"a-user-1-internal-token-1"}',
        isError: false,
      },
    ]);
  });

  it('sends tool failures back to the model flagged as errors', async () => {
    const { llm, useCase } = makeSut([
      { toolCalls: [toolCall('delete_everything', {})] },
      'Não consigo fazer isso.',
    ]);

    await useCase.execute('Apague tudo', caller);

    expect(llm.requests[1].messages[2]).toEqual({
      role: 'tool',
      toolCallId: 'call-1',
      toolName: 'delete_everything',
      content: 'Unknown tool: delete_everything',
      isError: true,
    });
  });

  it('answers every tool call when the model requests several at once', async () => {
    const { llm, useCase } = makeSut([
      {
        toolCalls: [
          toolCall('get_value', { key: 'a' }, 'call-1'),
          toolCall('get_value', { key: 'b' }, 'call-2'),
        ],
      },
      'Pronto.',
    ]);

    await useCase.execute('Valores a e b?', caller);

    const toolMessages = llm.requests[1].messages.filter(
      (m) => m.role === 'tool',
    );
    expect(toolMessages).toEqual([
      expect.objectContaining({
        toolCallId: 'call-1',
        content: '{"value":"a-user-1-internal-token-1"}',
      }),
      expect.objectContaining({
        toolCallId: 'call-2',
        content: '{"value":"b-user-1-internal-token-1"}',
      }),
    ]);
  });

  it('replaces the citations of retrieved sources with numbers and lists them', async () => {
    const { useCase } = makeSut([
      { toolCalls: [toolCall('find_doc', {})] },
      'Texto [doc#secao].',
    ]);

    await expect(useCase.execute('Pergunta', caller)).resolves.toEqual({
      conversationId: expect.any(String),
      answer: 'Texto [1].',
      sources: [{ id: 1, document: 'Documento', section: 'Seção' }],
      proposals: [],
      toolsUsed: ['find_doc'],
    });
  });

  it('drops citations of sources that were not retrieved', async () => {
    const { useCase } = makeSut(['Texto [doc#inventada].']);

    const result = await useCase.execute('Pergunta', caller);

    expect(result.answer).toBe('Texto.');
    expect(result.sources).toEqual([]);
  });

  it('stops after the iteration limit', async () => {
    const endless = Array.from({ length: MAX_ITERATIONS + 1 }, () => ({
      toolCalls: [toolCall('get_value', { key: 'a' })],
    }));
    const { llm, useCase } = makeSut(endless);

    await expect(useCase.execute('Loop', caller)).rejects.toThrow(
      AgentLoopLimitError,
    );
    expect(llm.requests).toHaveLength(MAX_ITERATIONS);
  });

  describe('conversation memory', () => {
    it('starts a new conversation and stores the question with the final answer', async () => {
      const { useCase, conversations } = makeSut([
        { toolCalls: [toolCall('find_doc', {})] },
        'Texto [doc#secao].',
      ]);

      const result = await useCase.execute('Primeira pergunta', caller);

      expect(conversations.turnsOf(result.conversationId)).toEqual([
        { question: 'Primeira pergunta', answer: 'Texto [1].' },
      ]);
    });

    it('sends the earlier turns before the new question, without tool results', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-1');
      await conversations.addTurn('user-1', id, {
        question: 'Quais são minhas contas?',
        answer: 'Você tem uma conta corrente.',
      });
      const { llm, useCase } = makeSut(['R$ 10,00.'], conversations);

      const result = await useCase.execute('E o saldo dela?', caller, id);

      expect(result.conversationId).toBe(id);
      expect(llm.requests[0].messages).toEqual([
        { role: 'user', content: 'Quais são minhas contas?' },
        { role: 'assistant', content: 'Você tem uma conta corrente.' },
        { role: 'user', content: 'E o saldo dela?' },
      ]);
      expect(conversations.turnsOf(id)).toHaveLength(2);
    });

    it('sends at most the most recent turns', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-1');
      for (let i = 1; i <= MAX_HISTORY_TURNS + 2; i++) {
        await conversations.addTurn('user-1', id, {
          question: `pergunta ${i}`,
          answer: `resposta ${i}`,
        });
      }
      const { llm, useCase } = makeSut(['Ok'], conversations);

      await useCase.execute('Nova pergunta', caller, id);

      const { messages } = llm.requests[0];
      expect(messages).toHaveLength(MAX_HISTORY_TURNS * 2 + 1);
      expect(messages[0]).toEqual({ role: 'user', content: 'pergunta 3' });
    });

    it('tells the model that amounts from earlier turns may be out of date', async () => {
      const { llm, useCase } = makeSut(['Ok']);

      await useCase.execute('Oi', caller);

      expect(llm.requests[0].system).toContain('out of date');
    });

    it('rejects a conversation of another user without calling the model', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-2');
      const { llm, useCase } = makeSut(['Ok'], conversations);

      await expect(useCase.execute('Oi', caller, id)).rejects.toThrow(
        ConversationNotFoundError,
      );
      expect(llm.requests).toHaveLength(0);
      expect(conversations.turnsOf(id)).toEqual([]);
    });

    it('does not store a turn when the answer fails', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-1');
      const { useCase } = makeSut([new Error('boom')], conversations);

      await expect(useCase.execute('Oi', caller, id)).rejects.toThrow('boom');
      expect(conversations.turnsOf(id)).toEqual([]);
    });
  });

  describe('transaction proposals', () => {
    it('returns the proposals created while answering, for the user to approve', async () => {
      const { useCase } = makeSut([
        { toolCalls: [toolCall('propose', {})] },
        'Preparei a transferência. Aprove para executar.',
      ]);

      const result = await useCase.execute('Transfira R$ 300,50', caller);

      expect(result.proposals).toEqual([
        {
          id: 'prop-1',
          type: 'TRANSFER',
          amount: 300.5,
          accountId: 'acc-1',
          targetAccountId: 'acc-2',
          description: 'Reserva',
          expiresAt: '2026-10-20T12:10:00.000Z',
        },
      ]);
    });

    it('tells the model that it only proposes transactions and never executes them', async () => {
      const { llm, useCase } = makeSut(['Ok']);

      await useCase.execute('Oi', caller);

      const { system } = llm.requests[0];
      expect(system).toContain('propose_transaction');
      expect(system).toContain('never say that a transaction was done');
      expect(system).not.toContain('You can only read data');
    });
  });

  describe('stream', () => {
    const collect = async (events: AsyncIterable<AssistantStreamEvent>) => {
      const all: AssistantStreamEvent[] = [];
      for await (const event of events) all.push(event);
      return all;
    };

    it('streams the final answer in chunks and ends with the same result as execute', async () => {
      const { useCase, conversations } = makeSut([
        { chunks: ['Olá!', ' Como posso', ' ajudar?'] },
      ]);

      const events = await collect(await useCase.stream('Oi', caller));

      expect(events.slice(0, 3)).toEqual([
        { type: 'text', text: 'Olá!' },
        { type: 'text', text: ' Como posso' },
        { type: 'text', text: ' ajudar?' },
      ]);
      const done = events.at(-1);
      expect(done).toEqual({
        type: 'done',
        conversationId: expect.any(String) as string,
        answer: 'Olá! Como posso ajudar?',
        sources: [],
        proposals: [],
        toolsUsed: [],
      });
      expect(
        conversations.turnsOf(
          (done as { conversationId: string }).conversationId,
        ),
      ).toEqual([{ question: 'Oi', answer: 'Olá! Como posso ajudar?' }]);
    });

    it('announces each tool before running it and streams only the final answer', async () => {
      const { llm, useCase } = makeSut([
        { toolCalls: [toolCall('get_value', { key: 'saldo' })] },
        { chunks: ['Seu valor', ' é saldo-user-1.'] },
      ]);

      const events = await collect(await useCase.stream('Valor?', caller));

      expect(events.map((e) => e.type)).toEqual([
        'tool',
        'text',
        'text',
        'done',
      ]);
      expect(events[0]).toEqual({ type: 'tool', name: 'get_value' });
      expect(llm.requests[1].messages.at(-1)).toMatchObject({
        role: 'tool',
        content: JSON.stringify({ value: 'saldo-user-1-internal-token-1' }),
      });
    });

    it('resolves citations split between chunks, never sending a raw sourceId', async () => {
      const { useCase } = makeSut([
        { toolCalls: [toolCall('find_doc', {})] },
        { chunks: ['Texto [doc#se', 'cao].'] },
      ]);

      const events = await collect(await useCase.stream('Pergunta', caller));

      const text = events
        .map((e) => (e.type === 'text' ? e.text : ''))
        .join('');
      expect(text).toBe('Texto [1].');
      expect(events.at(-1)).toMatchObject({
        answer: 'Texto [1].',
        sources: [{ id: 1, document: 'Documento', section: 'Seção' }],
      });
    });

    it('tells the client to discard text of a step that ended up calling tools', async () => {
      const { useCase } = makeSut([
        {
          chunks: ['Vou verificar.'],
          toolCalls: [toolCall('get_value', { key: 'a' })],
        },
        { chunks: ['Pronto.'] },
      ]);

      const events = await collect(await useCase.stream('Valor?', caller));

      expect(events.map((e) => e.type)).toEqual([
        'text',
        'reset',
        'tool',
        'text',
        'done',
      ]);
      expect(events.at(-1)).toMatchObject({ answer: 'Pronto.' });
    });

    it('returns the proposals created while answering in the final event', async () => {
      const { useCase } = makeSut([
        { toolCalls: [toolCall('propose', {})] },
        'Preparei a transferência.',
      ]);

      const events = await collect(await useCase.stream('Transfira', caller));

      expect(events.at(-1)).toMatchObject({
        proposals: [{ id: 'prop-1', amount: 300.5 }],
        toolsUsed: ['propose'],
      });
    });

    it('rejects a conversation of another user before streaming anything', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-2');
      const { llm, useCase } = makeSut(['Ok'], conversations);

      await expect(useCase.stream('Oi', caller, id)).rejects.toThrow(
        ConversationNotFoundError,
      );
      expect(llm.requests).toHaveLength(0);
    });

    it('does not store a turn when the stream fails in the middle', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-1');
      const { useCase } = makeSut(
        [{ chunks: ['Olá'], error: new Error('boom') }],
        conversations,
      );

      await expect(
        collect(await useCase.stream('Oi', caller, id)),
      ).rejects.toThrow('boom');
      expect(conversations.turnsOf(id)).toEqual([]);
    });

    it('does not store a turn when the client stops reading', async () => {
      const conversations = new FakeConversationRepository();
      const id = await conversations.start('user-1');
      const { useCase } = makeSut(
        [{ chunks: ['Olá', ' mundo'] }],
        conversations,
      );

      for await (const event of await useCase.stream('Oi', caller, id)) {
        if (event.type === 'text') break;
      }

      expect(conversations.turnsOf(id)).toEqual([]);
    });

    it('passes the cancellation signal to every call to the model', async () => {
      const controller = new AbortController();
      const { llm, useCase } = makeSut([
        { toolCalls: [toolCall('get_value', { key: 'a' })] },
        'Pronto.',
      ]);

      await collect(
        await useCase.stream('Oi', caller, undefined, controller.signal),
      );

      expect(llm.requests.map((r) => r.signal)).toEqual([
        controller.signal,
        controller.signal,
      ]);
    });

    it('stops after the iteration limit', async () => {
      const endless = Array.from({ length: MAX_ITERATIONS + 1 }, () => ({
        toolCalls: [toolCall('get_value', { key: 'a' })],
      }));
      const { useCase } = makeSut(endless);

      await expect(
        collect(await useCase.stream('Loop', caller)),
      ).rejects.toThrow(AgentLoopLimitError);
    });
  });
});
