import { Controller, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../../shared/auth/authenticated-user';
import { CurrentUser } from '../../shared/auth/current-user.decorator';
import { DecideProposalUseCase } from '../application/decide-proposal.use-case';

// Aprovação humana das transações propostas pelo assistente. O corpo da requisição
// é ignorado: o que se executa é sempre o que ficou gravado na proposta
@Controller('assistant/proposals')
export class ProposalsController {
  constructor(private readonly decideProposal: DecideProposalUseCase) {}

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.decideProposal.confirm(id, {
      userId: user.id,
      internalToken: user.internalToken,
    });
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(@Param('id') id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.decideProposal.reject(id, {
      userId: user.id,
      internalToken: user.internalToken,
    });
  }
}
