-- Up Migration

-- Guarda a categoria de cada descrição já classificada: a mesma descrição
-- recebe sempre a mesma categoria, sem chamar o LLM de novo.
-- A chave inclui o usuário: a classificação de um usuário nunca afeta a de outro
CREATE TABLE transaction_categories (
  -- Vem da requisição autenticada (sub do token interno), nunca do modelo
  user_id text NOT NULL,
  -- Descrição normalizada (minúsculas, espaços colapsados)
  description_key text NOT NULL,
  category text NOT NULL CHECK (
    category IN ('alimentacao', 'transporte', 'moradia', 'saude', 'lazer', 'educacao', 'outros')
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, description_key)
);

-- Down Migration

DROP TABLE transaction_categories;
