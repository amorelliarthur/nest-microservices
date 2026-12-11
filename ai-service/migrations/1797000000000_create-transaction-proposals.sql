-- Up Migration

-- Human-in-the-loop: o assistente só propõe transações; nada é executado
-- no financial sem a aprovação explícita do usuário
CREATE TABLE transaction_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Vem da requisição autenticada (sub do token interno), nunca do modelo
  user_id text NOT NULL,
  account_id text NOT NULL,
  type text NOT NULL CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'TRANSFER')),
  amount_cents bigint NOT NULL CHECK (amount_cents > 0),
  description text,
  target_account_id text,
  status text NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'EXECUTING', 'EXECUTED', 'REJECTED', 'FAILED')
  ),
  -- Preenchido quando o financial aceita a transação
  transaction_id text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Conta de destino só em transferências, e obrigatória nelas
  CONSTRAINT transaction_proposals_target_check
    CHECK ((type = 'TRANSFER') = (target_account_id IS NOT NULL))
);

-- Down Migration

DROP TABLE transaction_proposals;
