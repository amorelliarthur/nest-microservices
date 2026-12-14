import { Logger } from '@nestjs/common';
import { LlmProviderError } from '../../llm/domain/llm-provider.error';
import { StructuredOutputError } from '../../llm/domain/structured-output.error';
import { AgentLoopLimitError } from '../domain/agent-loop-limit.error';
import { toStreamError } from './stream-error';

describe('toStreamError', () => {
  const logger = new Logger('test');
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(logger, 'warn').mockImplementation();
    error = jest.spyOn(logger, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('maps a temporary provider failure to 503 and logs a warning', () => {
    expect(
      toStreamError(new LlmProviderError('quota exceeded', true), logger),
    ).toEqual({
      statusCode: 503,
      message:
        'The AI service is temporarily unavailable. Please try again shortly.',
    });
    expect(warn).toHaveBeenCalledWith('quota exceeded');
    expect(error).not.toHaveBeenCalled();
  });

  it('maps a permanent provider failure to 502 and logs an error', () => {
    expect(
      toStreamError(new LlmProviderError('model not found', false), logger),
    ).toEqual({
      statusCode: 502,
      message: 'The AI service could not process the request.',
    });
    expect(error).toHaveBeenCalledWith('model not found');
    expect(warn).not.toHaveBeenCalled();
  });

  it('maps invalid structured output to 502 without the reason', () => {
    const result = toStreamError(
      new StructuredOutputError('bad json', 3),
      logger,
    );

    expect(result).toEqual({
      statusCode: 502,
      message: 'The AI model returned an invalid response. Please try again.',
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('bad json') as string,
    );
  });

  it('maps the agent loop limit to 502', () => {
    expect(toStreamError(new AgentLoopLimitError(5), logger)).toEqual({
      statusCode: 502,
      message: 'The assistant could not complete the answer. Please try again.',
    });
    expect(warn).toHaveBeenCalledWith(
      'Agent did not finish within 5 iterations',
    );
  });

  it('hides unexpected errors behind a generic 500 and logs the stack', () => {
    const bug = new TypeError('secret detail');

    expect(toStreamError(bug, logger)).toEqual({
      statusCode: 500,
      message: 'Internal server error',
    });
    expect(error).toHaveBeenCalledWith(
      'Unexpected error while streaming the answer',
      bug.stack,
    );
  });
});
