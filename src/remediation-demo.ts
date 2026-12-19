import { resolve } from 'node:path';
import { openWarehouse } from './warehouse.ts';
import { IncidentService } from './incidents.ts';
import { runScenario } from './scenarios.ts';
import { RemediationWorker } from './remediation.ts';

// Explicit opt-in only: this entrypoint does not contact Omega.
if (process.argv[2] !== '--live-provider')
  throw new Error('Explicit --live-provider opt-in required');
const executable = process.env['TIRION_EXECUTABLE'];
if (!executable) throw new Error('Set absolute TIRION_EXECUTABLE');
const db = openWarehouse(resolve('reports/remediation-demo.sqlite'));
try {
  const incident = await runScenario(
    new IncidentService(db),
    'direct-remediation-v1',
    'date-mismatch',
    { dateFixture: 'legacy-v1-only' },
  );
  if (!incident) throw new Error('Expected synthetic incident');
  const worker = new RemediationWorker(db, { root: process.cwd(), executable });
  console.log(await worker.execute(incident));
} finally {
  db.close();
}
