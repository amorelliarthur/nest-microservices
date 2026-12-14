-- Up Migration

-- Rate limit por usuário nas rotas que chamam o LLM: uma linha por usuário e janela fixa
CREATE TABLE user_rate_limits (
  -- Vem da requisição autenticada (sub do token interno)
  user_id text NOT NULL,
  -- Início da janela, calculado com o relógio do PostgreSQL
  window_start timestamptz NOT NULL,
  hits integer NOT NULL CHECK (hits > 0),
  PRIMARY KEY (user_id, window_start)
);

-- Down Migration

DROP TABLE user_rate_limits;
