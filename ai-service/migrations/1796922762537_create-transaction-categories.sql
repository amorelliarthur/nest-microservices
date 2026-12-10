-- Up Migration

-- Guarda a categoria de cada descrição já classificada: a mesma descrição
-- recebe sempre a mesma categoria, sem chamar o LLM de novo
CREATE TABLE transaction_categories (
  -- Descrição normalizada (minúsculas, espaços colapsados)
  description_key text PRIMARY KEY,
  category text NOT NULL CHECK (
    category IN ('alimentacao', 'transporte', 'moradia', 'saude', 'lazer', 'educacao', 'outros')
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration

DROP TABLE transaction_categories;
