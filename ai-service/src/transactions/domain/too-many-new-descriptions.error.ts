// Limite de custo: descrições novas demais para classificar numa só chamada.
// As já classificadas ficam gravadas, então a próxima chamada continua de onde parou
export class TooManyNewDescriptionsError extends Error {
  constructor(readonly remaining: number) {
    super(
      `${remaining} new description(s) were left to classify in a later call`,
    );
    this.name = 'TooManyNewDescriptionsError';
  }
}
