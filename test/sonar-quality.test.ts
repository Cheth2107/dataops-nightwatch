import { expect, test, vi } from 'vitest';
import { readSonarQuality } from '../src/sonar-quality.ts';

const revision = '1'.repeat(40);
const target = { revision, projectKey: 'nightwatch', branch: 'main' };
const analysis = {
  key: 'analysis-1',
  date: '2026-12-19T09:00:00+0000',
  revision,
};

test('reads the gate by exact analysis ID for the expected commit', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ analyses: [analysis] }))
    .mockResolvedValueOnce(
      Response.json({
        projectStatus: {
          status: 'OK',
          conditions: [
            { metricKey: 'coverage', status: 'OK', actualValue: '86' },
          ],
        },
      }),
    );

  await expect(readSonarQuality(target, request)).resolves.toMatchObject({
    state: 'PASSED',
    revision,
    analysisId: analysis.key,
    gate: { conditions: [{ metricKey: 'coverage', actualValue: '86' }] },
  });
  const [first, second] = request.mock.calls;
  expect(String(first?.[0])).toBe(
    'https://sonarcloud.io/api/project_analyses/search?project=nightwatch&branch=main&ps=1',
  );
  expect(String(second?.[0])).toBe(
    'https://sonarcloud.io/api/qualitygates/project_status?analysisId=analysis-1',
  );
  expect(second?.[1]?.redirect).toBe('error');
});

test('keeps a candidate pending when the latest analysis is for another commit', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ analyses: [{ ...analysis, revision: '2'.repeat(40) }] }),
    );
  await expect(readSonarQuality(target, request)).resolves.toMatchObject({
    state: 'PENDING',
    reason: 'revision-not-analyzed',
  });
  expect(request).toHaveBeenCalledTimes(1);
});

test('discards findings when a newer analysis replaces the verified one during the read', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ analyses: [analysis] }))
    .mockResolvedValueOnce(Response.json({ projectStatus: { status: 'OK' } }))
    .mockResolvedValueOnce(Response.json({ paging: { total: 0 }, issues: [] }))
    .mockResolvedValueOnce(
      Response.json({ analyses: [{ ...analysis, key: 'new-analysis' }] }),
    );
  await expect(
    readSonarQuality({ ...target, includeFindings: true }, request),
  ).resolves.toMatchObject({
    state: 'PASSED',
    analysisId: analysis.key,
    findings: { state: 'ANALYSIS_CHANGED' },
  });
});

test('fails closed on errors, malformed evidence and unsupported destinations', async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      new Response('non-reportable upstream detail', { status: 401 }),
    );
  await expect(readSonarQuality(target, request)).resolves.toMatchObject({
    state: 'UNAVAILABLE',
    reason: 'api-error',
  });
  await expect(
    readSonarQuality({ ...target, origin: 'https://example.com' }, request),
  ).resolves.toMatchObject({ state: 'UNAVAILABLE', reason: 'invalid-target' });
  expect(request).toHaveBeenCalledTimes(1);

  request.mockResolvedValueOnce(Response.json({ unexpected: true }));
  await expect(readSonarQuality(target, request)).resolves.toMatchObject({
    state: 'UNAVAILABLE',
    reason: 'api-error',
  });
});
