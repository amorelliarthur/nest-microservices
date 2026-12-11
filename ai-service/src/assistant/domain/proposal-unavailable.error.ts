// A proposta existe, mas não pode mais ser executada nem recusada:
// já foi usada, expirou ou uma das contas deixou de ser do usuário
export class ProposalUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`Proposal is no longer available: ${reason}`);
    this.name = 'ProposalUnavailableError';
  }
}
