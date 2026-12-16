import { validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('accepts an empty environment, like the CI without .env', () => {
    expect(() => validateEnv({})).not.toThrow();
  });

  it('applies the defaults', () => {
    expect(validateEnv({})).toMatchObject({
      PORT: 3006,
      GEMINI_TIMEOUT_MS: 20_000,
      EMBEDDING_DIMENSIONS: 768,
      FINANCIAL_TIMEOUT_MS: 3000,
      AI_RATE_LIMIT_MAX_REQUESTS: 30,
      AI_RATE_LIMIT_WINDOW_SECONDS: 3600,
      KNOWLEDGE_MAX_DISTANCE: 0.35,
      AI_TIMEZONE: 'America/Sao_Paulo',
    });
  });

  it('converts numeric values read as text', () => {
    expect(
      validateEnv({
        PORT: '4000',
        GEMINI_TIMEOUT_MS: '5000',
        EMBEDDING_DIMENSIONS: '1536',
        FINANCIAL_TIMEOUT_MS: '1000',
        AI_RATE_LIMIT_MAX_REQUESTS: '5',
        AI_RATE_LIMIT_WINDOW_SECONDS: '60',
        KNOWLEDGE_MAX_DISTANCE: '0.5',
      }),
    ).toMatchObject({
      PORT: 4000,
      GEMINI_TIMEOUT_MS: 5000,
      EMBEDDING_DIMENSIONS: 1536,
      FINANCIAL_TIMEOUT_MS: 1000,
      AI_RATE_LIMIT_MAX_REQUESTS: 5,
      AI_RATE_LIMIT_WINDOW_SECONDS: 60,
      KNOWLEDGE_MAX_DISTANCE: 0.5,
    });
  });

  it('keeps the provided strings and variables it does not declare', () => {
    const env = {
      GEMINI_API_KEY: 'key',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      FINANCIAL_SERVER: 'http://localhost:3004',
      DATABASE_URL: 'postgres://admin:admin@localhost:5432/ai',
      AI_TIMEZONE: 'America/New_York',
      NODE_ENV: 'dev',
    };
    expect(validateEnv(env)).toMatchObject(env);
  });

  it.each([
    ['PORT', '0'],
    ['PORT', '70000'],
    ['GEMINI_TIMEOUT_MS', '0'],
    ['GEMINI_TIMEOUT_MS', '-1'],
    ['GEMINI_TIMEOUT_MS', 'abc'],
    ['GEMINI_TIMEOUT_MS', '1.5'],
    ['EMBEDDING_DIMENSIONS', 'abc'],
    ['EMBEDDING_DIMENSIONS', '0'],
    ['EMBEDDING_DIMENSIONS', '2001'],
    ['FINANCIAL_TIMEOUT_MS', '-1'],
    ['FINANCIAL_TIMEOUT_MS', '3s'],
    ['AI_RATE_LIMIT_MAX_REQUESTS', '0'],
    ['AI_RATE_LIMIT_MAX_REQUESTS', 'abc'],
    ['AI_RATE_LIMIT_WINDOW_SECONDS', '-1'],
    ['AI_RATE_LIMIT_WINDOW_SECONDS', '1.5'],
    ['KNOWLEDGE_MAX_DISTANCE', 'abc'],
    ['KNOWLEDGE_MAX_DISTANCE', '0'],
    ['KNOWLEDGE_MAX_DISTANCE', '2.1'],
    ['FINANCIAL_SERVER', 'localhost:3004'],
    ['FINANCIAL_SERVER', ''],
    ['AI_TIMEZONE', 'Mars/Olympus'],
    ['AI_TIMEZONE', ''],
  ])('refuses to start with %s "%s"', (name, value) => {
    expect(() => validateEnv({ [name]: value })).toThrow(new RegExp(`${name}`));
  });

  // getOrThrow only refuses a missing variable: an empty one would reach the providers
  it.each([
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'GEMINI_EMBEDDING_MODEL',
    'DATABASE_URL',
    'INTERNAL_JWT_PUBLIC_KEY_B64',
  ])('refuses to start with an empty %s', (name) => {
    expect(() => validateEnv({ [name]: '' })).toThrow(new RegExp(name));
  });

  it('accepts an empty GEMINI_FALLBACK_MODEL, meaning no fallback', () => {
    expect(() => validateEnv({ GEMINI_FALLBACK_MODEL: '' })).not.toThrow();
  });

  it('lists every invalid variable at once', () => {
    expect(() =>
      validateEnv({ GEMINI_TIMEOUT_MS: 'abc', KNOWLEDGE_MAX_DISTANCE: '5' }),
    ).toThrow(
      /Invalid environment variables[\s\S]*GEMINI_TIMEOUT_MS[\s\S]*KNOWLEDGE_MAX_DISTANCE/,
    );
  });

  it('does not echo the value of an invalid variable', () => {
    expect(() =>
      validateEnv({ FINANCIAL_SERVER: 'secret-looking-value' }),
    ).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('secret-looking-value'),
      }),
    );
  });
});
