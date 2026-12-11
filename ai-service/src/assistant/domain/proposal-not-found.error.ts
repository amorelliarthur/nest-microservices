// Mesma resposta para proposta inexistente e proposta de outro usuário
export class ProposalNotFoundError extends Error {
  constructor() {
    super('Proposal not found');
    this.name = 'ProposalNotFoundError';
  }
}
