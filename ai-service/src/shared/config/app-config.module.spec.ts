import { MODULE_METADATA } from '@nestjs/common/constants';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { KnowledgeCliModule } from '../../knowledge/knowledge-cli.module';
import { AppConfigModule } from './app-config.module';

const importsOf = (module: object): unknown[] =>
  (Reflect.getMetadata(MODULE_METADATA.IMPORTS, module) as unknown[]) ?? [];

describe('AppConfigModule', () => {
  it('serves the values validated by the env schema', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule],
    }).compile();
    const config = moduleRef.get(ConfigService);

    // Without the schema the value would be a string from .env, or missing in the CI
    expect(typeof config.get('FINANCIAL_TIMEOUT_MS')).toBe('number');
    expect(typeof config.get('KNOWLEDGE_MAX_DISTANCE')).toBe('number');
  });

  it.each([
    ['AppModule', AppModule],
    ['KnowledgeCliModule', KnowledgeCliModule],
  ])('is the configuration used by %s', (_name, module) => {
    expect(importsOf(module)).toContain(AppConfigModule);
  });
});
