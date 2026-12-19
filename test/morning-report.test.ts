import { expect, test } from 'vitest';
import { IncidentService } from '../src/incidents.ts';
import {
  collectMorningReport,
  reportHtml,
  reportMarkdown,
} from '../src/morning-report.ts';
import { runScenario } from '../src/scenarios.ts';
import { generateBatch } from '../src/synthetic.ts';
import { openWarehouse, runBatch } from '../src/warehouse.ts';

test('derives handover totals and output from recorded pipeline and incident results', async () => {
  const db = openWarehouse(':memory:');
  try {
    runBatch(db, generateBatch(7, 0));
    const incidents = new IncidentService(db);
    await runScenario(incidents, 'report', 'duplicates');
    await runScenario(incidents, 'report', 'source-unavailable');
    const actual = collectMorningReport(db);
    expect(actual).toMatchObject({
      successfulPipelines: 3,
      open: 1,
      recovered: 1,
      failureAttempts: 2,
      checkpoints: 0,
      agents: [],
    });
    expect(reportMarkdown(actual)).toContain('| 1 | duplicates | OPEN | 1 |');
    expect(reportHtml(actual)).toContain('<td>source-unavailable</td>');
    actual.incidents[0]!.category = '<script>unsafe</script>';
    const html = reportHtml(actual);
    expect(html).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  } finally {
    db.close();
  }
});
