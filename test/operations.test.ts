import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { createApp } from '../src/app.ts';
import { generateBatch } from '../src/synthetic.ts';
import { openWarehouse, runBatch } from '../src/warehouse.ts';

test('operations API exposes persisted counts, exports, and actual availability', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nightwatch-api-test-'));
  const path = join(directory, 'nightwatch.sqlite');
  const config = join(directory, 'settings.sqlite');
  const server = createApp(path, config).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = (route: string) => fetch(root + route);
    const settings = {
      intervalMinutes: 6,
      durationHours: 7,
      retryLimit: 0,
      scenarios: ['duplicates'],
    };
    const update = (body: unknown, origin = root) =>
      fetch(root + '/api/settings', {
        method: 'PUT',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await update(settings, 'https://example.com')).status).toBe(403);
    expect((await update({ ...settings, retryLimit: 5 })).status).toBe(400);
    expect((await update({ ...settings, scenarios: [] })).status).toBe(400);
    expect((await update(settings)).status).toBe(200);
    expect(await (await get('/api/settings')).json()).toMatchObject({
      settings,
    });
    const pending = await get('/api/operations');
    expect(await pending.json()).toMatchObject({ status: 'waiting' });
    expect((await get('/api/report/html')).status).toBe(404);
    expect((await fetch(root + '/api/demo', { method: 'POST' })).status).toBe(
      403,
    );
    const db = openWarehouse(path);
    try {
      runBatch(db, generateBatch(45, 0));
    } finally {
      db.close();
    }
    const operations = await get('/api/operations');
    expect(await operations.json()).toMatchObject({
      status: 'connected',
      report: { successfulPipelines: 3 },
      pipelines: expect.arrayContaining([
        expect.objectContaining({ name: 'facts', status: 'SUCCEEDED' }),
      ]),
    });
    expect(await (await get('/api/report/json')).json()).toMatchObject({
      successfulPipelines: 3,
    });
    const markdown = await get('/api/report/md');
    expect(markdown.headers.get('content-disposition')).toContain(
      'morning-report.md',
    );
    expect(await markdown.text()).toContain('3 committed pipeline');
    expect(await (await get('/api/report/html')).text()).toContain(
      'Morning report',
    );
    expect((await get('/api/report/exe')).status).toBe(404);
    writeFileSync(path, 'invalid SQLite file');
    expect((await get('/api/operations')).status).toBe(503);
    expect((await get('/api/report/json')).status).toBe(503);
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
      server.closeAllConnections();
    });
    rmSync(directory, { recursive: true });
  }
});
