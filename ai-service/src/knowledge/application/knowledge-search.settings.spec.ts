import { testConfig } from '../../shared/config/testing/test-config';
import { createKnowledgeSearchSettings } from './knowledge-search.settings';

describe('createKnowledgeSearchSettings', () => {
  it('uses the calibrated defaults', () => {
    expect(createKnowledgeSearchSettings(testConfig())).toEqual({
      limit: 4,
      maxDistance: 0.35,
    });
  });

  it('reads KNOWLEDGE_MAX_DISTANCE from the configuration', () => {
    expect(
      createKnowledgeSearchSettings(
        testConfig({ KNOWLEDGE_MAX_DISTANCE: '0.4' }),
      ).maxDistance,
    ).toBe(0.4);
  });
});
