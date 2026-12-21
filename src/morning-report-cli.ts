import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from './database.ts';
import {
  collectMorningReport,
  reportHtml,
  reportMarkdown,
} from './morning-report.ts';

const { values } = parseArgs({
  options: {
    db: { type: 'string' },
    out: { type: 'string', default: 'reports' },
  },
});
if (!values.db) {
  console.error(
    'Pass --db with a completed or in-progress NightWatch database.',
  );
  process.exit(2);
}

const db = openDatabase(values.db, { readOnly: true });
try {
  const report = collectMorningReport(db);
  mkdirSync(values.out, { recursive: true });
  const directory = mkdtempSync(join(values.out, 'nightwatch-'));
  writeFileSync(
    join(directory, 'morning-report.json'),
    JSON.stringify(report, null, 2),
  );
  writeFileSync(join(directory, 'morning-report.md'), reportMarkdown(report));
  writeFileSync(join(directory, 'morning-report.html'), reportHtml(report));
  console.log(directory);
} finally {
  db.close();
}
