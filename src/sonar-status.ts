import { parseArgs } from 'node:util';
import { readSonarQuality } from './sonar-quality.ts';

const { values } = parseArgs({
  options: {
    revision: { type: 'string' },
    branch: { type: 'string', default: 'main' },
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
const assessment = await readSonarQuality({
  projectKey,
  branch: values.branch,
  revision: values.revision,
  ...(origin ? { origin } : {}),
  ...(token ? { token } : {}),
});
console.log(JSON.stringify(assessment, null, 2));
if (assessment.state !== 'PASSED') process.exitCode = 1;
