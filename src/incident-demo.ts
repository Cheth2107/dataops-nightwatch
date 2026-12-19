import { parseArgs } from 'node:util';
import { IncidentService } from './incidents.ts';
import { runScenario, scenarios } from './scenarios.ts';
import { openWarehouse } from './warehouse.ts';

const { values } = parseArgs({
  options: {
    db: { type: 'string', default: 'incidents.sqlite' },
    run: { type: 'string', default: 'milestone-3-demo' },
  },
});
const db = openWarehouse(values.db!);
try {
  const service = new IncidentService(db);
  for (const scenario of scenarios)
    console.log(
      JSON.stringify(await runScenario(service, values.run!, scenario)),
    );
} finally {
  db.close();
}
