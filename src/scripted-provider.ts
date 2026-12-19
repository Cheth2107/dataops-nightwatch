import type { ModelProvider } from '@future-agi/omega-core';

/** Development exercises use the real workflow with deterministic responses. */
export const developmentProvider: ModelProvider = {
  id: 'nightwatch-development-test',
  supports: ['text'],
  generate: async () => ({
    content: JSON.stringify({
      assessment: 'review',
      recommendation: 'escalate',
      summary: 'Scripted model response for a development exercise',
      diagnosis: {
        rootCause: 'Synthetic failure injected by the development exercise',
        confidence: 'low',
        evidenceAttempts: [1],
        affectedComponent: 'synthetic pipeline',
        risk: 'low',
        humanReview: true,
      },
    }),
  }),
};
