import { Inject, Module, OnModuleDestroy } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL, pgPoolProvider } from './pg-pool.provider';

// Um único pool para todo o serviço: base de conhecimento e categorias de transações
@Module({
  providers: [pgPoolProvider],
  exports: [PG_POOL],
})
export class DatabaseModule implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  // Sem fechar o pool, o processo do comando ficaria esperando conexões abertas
  async onModuleDestroy() {
    await this.pool.end();
  }
}
