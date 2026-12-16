import { z } from 'zod';
import { isValidTimeZone } from '../zoned-date';

const positiveInt = (message: string) =>
  z.coerce.number({ error: message }).int({ error: message }).positive({
    error: message,
  });

// Only formats and defaults are checked here. Required variables (Gemini key, financial
// server, database, public key) stay enforced by getOrThrow in the providers that use them:
// the e2e tests replace those providers with fakes and run without .env, like the CI
// getOrThrow only refuses a missing variable, so an empty one is refused here
const nonEmpty = z.string().min(1, { error: 'must not be empty' }).optional();

const envSchema = z.looseObject({
  PORT: positiveInt('expected a port between 1 and 65535')
    .max(65_535, { error: 'expected a port between 1 and 65535' })
    .default(3006),

  GEMINI_API_KEY: nonEmpty,
  GEMINI_MODEL: nonEmpty,
  // Empty means no fallback model
  GEMINI_FALLBACK_MODEL: z.string().optional(),
  GEMINI_EMBEDDING_MODEL: nonEmpty,
  // Without a deadline the SDK waits up to 10 minutes. In the worst case (3 attempts x 2 models
  // x 20s) a call takes about 2 minutes, plus the retry waits
  GEMINI_TIMEOUT_MS: positiveInt(
    'expected a positive integer in milliseconds',
  ).default(20_000),
  // The pgvector HNSW index accepts up to 2000 dimensions
  EMBEDDING_DIMENSIONS: positiveInt('expected a positive integer up to 2000')
    .max(2000, { error: 'expected a positive integer up to 2000' })
    .default(768),

  FINANCIAL_SERVER: z
    .url({ protocol: /^https?$/, error: 'expected an http(s) URL' })
    .optional(),
  FINANCIAL_TIMEOUT_MS: positiveInt(
    'expected a positive integer in milliseconds',
  ).default(3000),

  AI_RATE_LIMIT_MAX_REQUESTS: positiveInt(
    'expected a positive integer',
  ).default(30),
  AI_RATE_LIMIT_WINDOW_SECONDS: positiveInt(
    'expected a positive integer',
  ).default(3600),

  DATABASE_URL: nonEmpty,
  // Cosine distance goes from 0 to 2. Measured with knowledge:probe: right answers up to 0.289,
  // questions without an answer from 0.411
  KNOWLEDGE_MAX_DISTANCE: z.coerce
    .number({ error: 'expected a cosine distance greater than 0 and up to 2' })
    .positive({
      error: 'expected a cosine distance greater than 0 and up to 2',
    })
    .max(2, { error: 'expected a cosine distance greater than 0 and up to 2' })
    .default(0.35),

  INTERNAL_JWT_PUBLIC_KEY_B64: nonEmpty,

  // Time zone of the users: "today" and the periods of the assistant are local dates in it
  AI_TIMEZONE: z
    .string()
    .refine(isValidTimeZone, { error: 'expected an IANA time zone' })
    .default('America/Sao_Paulo'),
});

export type Env = z.infer<typeof envSchema>;

// Fail fast: invalid configuration stops the service from starting, listing every problem.
// Values are never echoed, since some variables are secrets
export const validateEnv = (config: Record<string, unknown>): Env => {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `- ${issue.path.join('.')}: ${issue.message}`,
    );
    throw new Error(`Invalid environment variables:\n${problems.join('\n')}`);
  }
  return result.data;
};
