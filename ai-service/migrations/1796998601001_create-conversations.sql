-- Up Migration

-- Memória de conversa do assistente: cada conversa pertence a um usuário,
-- e só ele consegue ler ou continuar a conversa
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Vem da requisição autenticada (sub do token interno), nunca do modelo
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Só a pergunta e a resposta final: resultados de tools não são guardados,
-- então dados financeiros antigos não voltam ao modelo como se fossem atuais
CREATE TABLE conversation_turns (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
  question text NOT NULL,
  answer text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Leitura das trocas mais recentes de uma conversa
CREATE INDEX conversation_turns_conversation_id_idx
  ON conversation_turns (conversation_id, id);

-- Down Migration

DROP TABLE conversation_turns;
DROP TABLE conversations;
