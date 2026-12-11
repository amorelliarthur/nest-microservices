// Falha ao obter dados do financial-service (rede, timeout, status de erro ou formato inesperado).
// retryable: falha temporária (rede, timeout, 429 ou 5xx), que vale repetir
export class FinancialServiceError extends Error {
  constructor(
    readonly reason: string,
    readonly retryable = false,
  ) {
    super(`Financial service request failed: ${reason}`);
    this.name = 'FinancialServiceError';
  }
}
