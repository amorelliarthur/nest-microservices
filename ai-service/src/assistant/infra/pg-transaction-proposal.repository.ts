import type { Pool } from 'pg';
import type {
  ProposalDraft,
  ProposalStatus,
  TransactionProposal,
} from '../domain/transaction-proposal';
import type { TransactionProposalRepository } from '../domain/transaction-proposal-repository.port';

// Um id que não é uuid nunca existe: responder null evita o erro de sintaxe do PostgreSQL
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS = `id, account_id, type, amount_cents, description, target_account_id,
  status, transaction_id, expires_at`;

interface ProposalRow {
  id: string;
  account_id: string;
  type: ProposalDraft['type'];
  // bigint chega como texto no driver pg
  amount_cents: string;
  description: string | null;
  target_account_id: string | null;
  status: ProposalStatus;
  transaction_id: string | null;
  expires_at: Date;
}

const toProposal = (row: ProposalRow): TransactionProposal => ({
  id: row.id,
  accountId: row.account_id,
  type: row.type,
  amountCents: Number(row.amount_cents),
  description: row.description,
  targetAccountId: row.target_account_id,
  status: row.status,
  transactionId: row.transaction_id,
  expiresAt: row.expires_at,
});

export class PgTransactionProposalRepository implements TransactionProposalRepository {
  constructor(private readonly pool: Pool) {}

  async create(
    userId: string,
    draft: ProposalDraft,
    ttlSeconds: number,
  ): Promise<TransactionProposal> {
    const { rows } = await this.pool.query<ProposalRow>(
      `INSERT INTO transaction_proposals
         (user_id, account_id, type, amount_cents, description, target_account_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
       RETURNING ${COLUMNS}`,
      [
        userId,
        draft.accountId,
        draft.type,
        draft.amountCents,
        draft.description,
        draft.targetAccountId,
        ttlSeconds,
      ],
    );
    return toProposal(rows[0]);
  }

  async find(userId: string, id: string): Promise<TransactionProposal | null> {
    if (!UUID.test(id)) return null;

    const { rows } = await this.pool.query<ProposalRow>(
      `SELECT ${COLUMNS} FROM transaction_proposals WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    return rows[0] ? toProposal(rows[0]) : null;
  }

  // Um único UPDATE condicional: duas aprovações simultâneas não executam a mesma proposta
  async claim(userId: string, id: string): Promise<TransactionProposal | null> {
    if (!UUID.test(id)) return null;

    const { rows } = await this.pool.query<ProposalRow>(
      `UPDATE transaction_proposals
       SET status = 'EXECUTING', updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'PENDING' AND expires_at > now()
       RETURNING ${COLUMNS}`,
      [id, userId],
    );
    return rows[0] ? toProposal(rows[0]) : null;
  }

  async markExecuted(id: string, transactionId: string): Promise<void> {
    await this.pool.query(
      `UPDATE transaction_proposals
       SET status = 'EXECUTED', transaction_id = $2, updated_at = now()
       WHERE id = $1 AND status = 'EXECUTING'`,
      [id, transactionId],
    );
  }

  async markFailed(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE transaction_proposals
       SET status = 'FAILED', updated_at = now()
       WHERE id = $1 AND status = 'EXECUTING'`,
      [id],
    );
  }

  async reject(userId: string, id: string): Promise<boolean> {
    if (!UUID.test(id)) return false;

    const { rowCount } = await this.pool.query(
      `UPDATE transaction_proposals
       SET status = 'REJECTED', updated_at = now()
       WHERE id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [id, userId],
    );
    return rowCount === 1;
  }
}
