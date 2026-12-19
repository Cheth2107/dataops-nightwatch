import express from 'express';
import { existsSync, lstatSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { basename, join, resolve } from 'node:path';
import {
  collectMorningReport,
  reportHtml,
  reportMarkdown,
} from './morning-report.ts';
import { readOperations } from './operations.ts';
import { generateBatch } from './synthetic.ts';
import { openWarehouse, runBatch } from './warehouse.ts';

export function createApp(
  databasePath = process.env['NIGHTWATCH_DATABASE'] ?? 'nightwatch.sqlite',
) {
  const app = express();
  app.disable('x-powered-by');
  const demoWritable =
    process.env['NIGHTWATCH_DEMO_WRITES'] === '1' &&
    resolve(databasePath) === resolve('nightwatch-demo.sqlite');

  app.get('/health', (_request, response) => {
    response.set('Cache-Control', 'no-store');
    response.status(200).json({ status: 'ok' });
  });

  app.get('/api/operations', (_request, response) => {
    response.set('Cache-Control', 'no-store');
    const configuration = {
      database: basename(databasePath),
      modelConfigured: Boolean(process.env['OPENAI_API_KEY']),
      tirionConfigured: Boolean(process.env['TIRION_EXECUTABLE']),
      sonarConfigured: Boolean(process.env['SONAR_PROJECT_KEY']),
      githubConfigured: Boolean(process.env['NIGHTWATCH_GITHUB_REPO']),
      demoWritable,
    };
    if (!existsSync(databasePath)) {
      response.json({ status: 'waiting', configuration });
      return;
    }
    try {
      const db = new DatabaseSync(databasePath, { readOnly: true });
      try {
        response.json({
          status: 'connected',
          configuration,
          ...readOperations(db),
        });
      } finally {
        db.close();
      }
    } catch {
      response.status(503).json({ status: 'unavailable', configuration });
    }
  });

  app.post('/api/demo', (request, response) => {
    const host = request.get('host');
    if (
      !demoWritable ||
      !host ||
      !/^127\.0\.0\.1:\d+$/.test(host) ||
      request.get('origin') !== `http://${host}`
    ) {
      response.sendStatus(403);
      return;
    }
    try {
      const existing = lstatSync(databasePath, { throwIfNoEntry: false });
      if (existing && !existing.isFile()) {
        response.sendStatus(403);
        return;
      }
      const db = openWarehouse(databasePath);
      try {
        const upcoming = db
          .prepare(
            'SELECT coalesce(max(ordinal),-1)+1 AS ordinal FROM raw_batches WHERE seed=99 AND loaded=1',
          )
          .get();
        const receipt = runBatch(
          db,
          generateBatch(99, Number(upcoming?.['ordinal'])),
        );
        response.status(201).json(receipt);
      } finally {
        db.close();
      }
    } catch {
      response.status(503).json({ error: 'Synthetic demo could not run' });
    }
  });

  app.get('/api/report/:format', (request, response) => {
    const { format } = request.params;
    if (!['json', 'md', 'html'].includes(format)) {
      response.sendStatus(404);
      return;
    }
    if (!existsSync(databasePath)) {
      response
        .status(404)
        .json({ error: 'Execution database is not available' });
      return;
    }
    try {
      const db = new DatabaseSync(databasePath, { readOnly: true });
      try {
        const report = collectMorningReport(db);
        response.set('Cache-Control', 'no-store');
        response.attachment(`morning-report.${format}`);
        if (format === 'json') response.json(report);
        else if (format === 'md')
          response.type('text/markdown').send(reportMarkdown(report));
        else response.type('html').send(reportHtml(report));
      } finally {
        db.close();
      }
    } catch {
      response
        .status(503)
        .json({ error: 'Report database is temporarily unavailable' });
    }
  });

  const consoleDirectory = resolve('frontend/dist');
  if (existsSync(join(consoleDirectory, 'index.html'))) {
    app.use(express.static(consoleDirectory));
  }

  return app;
}
