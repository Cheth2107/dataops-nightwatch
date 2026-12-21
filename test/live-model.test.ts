import { afterEach, expect, test, vi } from 'vitest';
import {
  assertLiveModelReady,
  liveModelConfiguration,
} from '../src/live-model.ts';
import { IncidentService } from '../src/incidents.ts';
import { NightWatch, specialists } from '../src/nightwatch.ts';
import { runScenario } from '../src/scenarios.ts';
import { openWarehouse } from '../src/warehouse.ts';

const local = { OMEGA_MODEL: 'ollama:qwen2.5:7b' };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('local model readiness needs no key, rejects remote hosts, and checks installed tags', async () => {
  const config = liveModelConfiguration(local);
  expect(config).toEqual({
    kind: 'ollama',
    model: local.OMEGA_MODEL,
    name: 'qwen2.5:7b',
    baseUrl: 'http://127.0.0.1:11434',
  });
  expect(() =>
    liveModelConfiguration({ ...local, OLLAMA_HOST: 'https://ollama.com' }),
  ).toThrow('loopback');
  expect(() => liveModelConfiguration({})).toThrow('OPENAI_API_KEY');
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json({ models: [] }))
    .mockResolvedValueOnce(Response.json({ models: [{ name: 'qwen2.5:7b' }] }));
  await expect(assertLiveModelReady(config, request)).rejects.toThrow(
    'Start Ollama',
  );
  await expect(assertLiveModelReady(config, request)).rejects.toThrow(
    'ollama pull qwen2.5:7b',
  );
  await expect(assertLiveModelReady(config, request)).resolves.toEqual(config);
  expect(request).toHaveBeenCalledWith(
    'http://127.0.0.1:11434/api/tags',
    expect.objectContaining({ redirect: 'error' }),
  );
});

test('live Omega workflow routes all five specialists to native Ollama with constrained JSON', async () => {
  vi.stubEnv('OMEGA_MODEL', local.OMEGA_MODEL);
  vi.stubEnv('OLLAMA_HOST', 'http://127.0.0.1:11434');
  vi.stubEnv('OPENAI_API_KEY', '');
  const bodies: {
    model: string;
    format: { required: string[] };
    options: { num_predict: number };
  }[] = [];
  const request = vi.fn<typeof fetch>(async (url, options) => {
    expect(String(url)).toBe('http://127.0.0.1:11434/api/chat');
    expect(options?.redirect).toBe('error');
    expect(new Headers(options?.headers).has('authorization')).toBe(false);
    const body = JSON.parse(String(options?.body)) as (typeof bodies)[number];
    bodies.push(body);
    const diagnosis = body.format.required.includes('diagnosis')
      ? {
          diagnosis: {
            rootCause: 'Duplicated customer identifier',
            confidence: 'high',
            evidenceAttempts: [1],
            affectedComponent: 'customer validation',
            risk: 'low',
            humanReview: true,
          },
        }
      : {};
    return Response.json({
      model: 'qwen2.5:7b',
      done: true,
      done_reason: 'stop',
      message: {
        role: 'assistant',
        content: JSON.stringify({
          assessment: 'review',
          recommendation: 'quarantine-escalate',
          summary: 'Duplicate identifier',
          ...diagnosis,
        }),
      },
    });
  });
  vi.stubGlobal('fetch', request);
  const db = openWarehouse(':memory:');
  try {
    const incident = await runScenario(
      new IncidentService(db),
      'ollama-test',
      'duplicates',
    );
    expect(incident).toBeDefined();
    const watch = new NightWatch(db, { remediation: async () => 'DISABLED' });
    await expect(watch.execute('ollama-test', incident!)).resolves.toBe(
      'ESCALATED',
    );
    expect(bodies).toHaveLength(5);
    expect(bodies[1]?.format.required).toContain('diagnosis');
    for (const body of bodies)
      expect(body).toMatchObject({
        model: 'qwen2.5:7b',
        options: { num_predict: 320 },
      });
    expect(
      db
        .prepare(
          "SELECT agent FROM nw_handoffs WHERE json_extract(payload, '$.decision') IS NOT NULL ORDER BY sequence",
        )
        .all(),
    ).toEqual(specialists.map((agent) => ({ agent })));
    expect(
      db
        .prepare(
          "SELECT count(*) AS total FROM nw_model_calls WHERE model=? AND mode='LIVE' AND status='COMPLETED'",
        )
        .get(local.OMEGA_MODEL),
    ).toEqual({ total: 5 });
  } finally {
    db.close();
  }
});
