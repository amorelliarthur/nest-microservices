// O financial não confirmou a transação: ela pode ou não ter sido criada
export class ProposalExecutionError extends Error {
  constructor(readonly proposalId: string) {
    super(`Could not execute proposal ${proposalId}`);
    this.name = 'ProposalExecutionError';
  }
}
