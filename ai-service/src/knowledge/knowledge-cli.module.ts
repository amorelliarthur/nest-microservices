import { Module } from '@nestjs/common';
import { KnowledgeModule } from './knowledge.module';
import { AppConfigModule } from '../shared/config/app-config.module';

// Só o necessário para os comandos da base: sem HTTP, guards nem financial-service
@Module({
  imports: [AppConfigModule, KnowledgeModule],
})
export class KnowledgeCliModule {}
