import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { readSonarQuality, saveSonarAssessment } from './sonar-quality.ts';

const { values } = parseArgs({
  options: {
    revision: { type: 'string' },
    branch: { type: 'string', default: 'main' },
    db: { type: 'string' },
  },
});
const projectKey = process.env['SONAR_PROJECT_KEY'];
if (!projectKey || !values.revision) {
  console.error(
    'Set SONAR_PROJECT_KEY and pass --revision with the full Git commit SHA.',
  );
  process.exit(2);
}
const origin = process.env['SONAR_HOST_URL'];
const token = process.env['SONAR_READ_TOKEN'];
const target = {
  projectKey,
  branch: values.branch,
  revision: values.revision,
  ...(origin ? { origin } : {}),
  ...(token ? { token } : {}),
  includeFindings: true,
};
const assessment = await readSonarQuality(target);
if (values.db) {
  const db = new DatabaseSync(values.db);
  try {
    saveSonarAssessment(db, target, assessment);
  } finally {
    db.close();
  }
}
console.log(JSON.stringify(assessment, null, 2));
if (assessment.state !== 'PASSED') process.exitCode = 1;
