import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';

type Row = Record<string, SQLOutputValue>;

function text(row: Row, field: string): string {
  return String(row[field] ?? '');
}

function count(db: DatabaseSync, sql: string): number {
  return Number(db.prepare(sql).get()?.['total'] ?? 0);
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name),
  );
}

/** Reads a single NightWatch run database. Demo and unattended databases stay separate. */
export function collectMorningReport(db: DatabaseSync) {
  const hasIncidents = tableExists(db, 'incidents');
  const hasWarehouse = tableExists(db, 'audit');
  const hasWorkflows = tableExists(db, 'nw_runs');
  const hasSchedules = tableExists(db, 'nightwatch_schedule_epochs');
  const diagnosisLookup = hasWorkflows
    ? db.prepare(
        `SELECT json_extract(h.payload,'$.decision.diagnosis.rootCause') AS root_cause,
        json_extract(h.payload,'$.decision.diagnosis.confidence') AS confidence
        FROM nw_handoffs h JOIN nw_runs r ON h.run=r.run
        WHERE r.incident=? AND h.agent='Diagnostic'
        AND json_extract(h.payload,'$.decision.diagnosis') IS NOT NULL
        ORDER BY h.sequence DESC LIMIT 1`,
      )
    : undefined;
  const incidents = hasIncidents
    ? db
        .prepare(
          `SELECT i.*, (SELECT count(*) FROM incident_attempts a WHERE a.incident_id=i.id) AS attempts,
          (SELECT error_code FROM incident_attempts a WHERE a.incident_id=i.id AND error_code IS NOT NULL
           ORDER BY a.ordinal DESC LIMIT 1) AS error_code
          FROM incidents i ORDER BY i.status='RESOLVED', i.id`,
        )
        .all()
        .map((row) => {
          const id = Number(row['id']);
          const diagnosis = diagnosisLookup?.get(id);
          return {
            id,
            run: text(row, 'run_id'),
            category: text(row, 'delivery_id'),
            disposition: text(row, 'disposition'),
            severity: text(row, 'severity'),
            detectedAt: text(row, 'created_utc'),
            status: text(row, 'status'),
            outcome: text(row, 'outcome'),
            attempts: Number(row['attempts']),
            errorCode: text(row, 'error_code'),
            diagnosis: diagnosis
              ? {
                  rootCause: text(diagnosis, 'root_cause'),
                  confidence: text(diagnosis, 'confidence'),
                }
              : null,
          };
        })
    : [];
  const agents = hasWorkflows
    ? db
        .prepare(
          `SELECT agent, count(*) AS total FROM nw_handoffs
          WHERE json_extract(payload,'$.decision') IS NOT NULL
          GROUP BY agent ORDER BY min(sequence)`,
        )
        .all()
        .map((entry) => ({
          name: text(entry, 'agent'),
          decisions: Number(entry['total']),
        }))
    : [];
  return {
    generatedAt: new Date().toISOString(),
    completedEpochs: hasSchedules
      ? count(
          db,
          'SELECT count(*) AS total FROM nightwatch_schedule_epochs WHERE completed=1',
        )
      : 0,
    successfulPipelines: hasWarehouse
      ? count(
          db,
          "SELECT count(*) AS total FROM audit WHERE status='SUCCEEDED'",
        )
      : 0,
    warehouseReplays: hasWarehouse
      ? count(db, "SELECT count(*) AS total FROM audit WHERE status='REPLAYED'")
      : 0,
    failureAttempts: hasIncidents
      ? count(
          db,
          "SELECT count(*) AS total FROM incident_attempts WHERE outcome='FAILED'",
        )
      : 0,
    workflowHandoffs: hasWorkflows
      ? count(db, 'SELECT count(*) AS total FROM nw_handoffs')
      : 0,
    checkpoints: hasWorkflows
      ? count(db, 'SELECT count(*) AS total FROM nw_checkpoints')
      : 0,
    open: incidents.filter((incident) => incident.status !== 'RESOLVED').length,
    recovered: incidents.filter((incident) => incident.outcome === 'RECOVERED')
      .length,
    agents,
    incidents,
  };
}

export type MorningReport = ReturnType<typeof collectMorningReport>;

function markdownCell(value: string): string {
  return html(value)
    .replaceAll('|', '\\|')
    .replace(/[\r\n]/g, ' ');
}

export function reportMarkdown(report: MorningReport): string {
  const incidentRows = report.incidents.map(
    (item) =>
      `| ${item.id} | ${markdownCell(item.category)} | ${markdownCell(item.status)} | ${item.attempts} | ${markdownCell(item.errorCode)} |`,
  );
  return [
    '# DataOps NightWatch morning report',
    '',
    `Generated ${report.generatedAt}.`,
    '',
    'Good morning. Review the pipeline activity and incidents that still need attention.',
    '',
    '## Operations',
    '',
    `- ${report.successfulPipelines} committed pipeline executions across ${report.completedEpochs} completed scheduled epochs.`,
    `- ${report.open} open incidents, ${report.recovered} recovered sources, and ${report.failureAttempts} failed attempts.`,
    `- ${report.workflowHandoffs} handoff events, ${report.checkpoints} saved checkpoints, and ${report.warehouseReplays} warehouse replays.`,
    '',
    '## Incidents',
    '',
    '| ID | Scenario | Status | Attempts | Last error code |',
    '| --- | --- | --- | --- | --- |',
    ...incidentRows,
    '',
    ...report.incidents.flatMap((item) =>
      item.diagnosis
        ? [
            `- Incident ${item.id} diagnosis (${markdownCell(item.diagnosis.confidence)} confidence): ${markdownCell(item.diagnosis.rootCause)}`,
          ]
        : [],
    ),
    '',
    '## Agent decisions',
    '',
    ...(report.agents.length
      ? report.agents.map(
          (agent) =>
            `- ${markdownCell(agent.name)} recorded ${agent.decisions} structured decisions.`,
        )
      : ['No structured agent decisions were recorded in this database.']),
    '',
  ].join('\n');
}

function html(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function reportHtml(report: MorningReport): string {
  const rows = report.incidents
    .map(
      (item) =>
        `<tr><td>${item.id}</td><td>${html(item.category)}</td><td>${html(item.severity)}</td><td>${html(item.status)}</td><td>${item.attempts}</td><td>${html(item.errorCode)}</td></tr>`,
    )
    .join('');
  const agents = report.agents
    .map(
      (agent) => `<li>${html(agent.name)}: ${agent.decisions} decisions</li>`,
    )
    .join('');
  const diagnoses = report.incidents
    .flatMap((item) =>
      item.diagnosis
        ? [
            `<li>Incident ${item.id} (${html(item.diagnosis.confidence)} confidence): ${html(item.diagnosis.rootCause)}</li>`,
          ]
        : [],
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>NightWatch morning report</title>
<style>
:root{color-scheme:dark;background:#0a1220;color:#edf5ff;font:16px/1.55 system-ui,sans-serif}
main{max-width:70rem;margin:auto;padding:clamp(1rem,5vw,4rem)}
h1,h2{line-height:1.2} .timestamp,th{color:#a8bdd6} h1{font-size:clamp(2rem,6vw,3.5rem)}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.8rem}
dl div{background:#152238;border:1px solid #2c405c;padding:1rem;border-radius:.6rem}
dd{font-size:2rem;color:#78d8fb;margin:0} table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:.75rem;border-bottom:1px solid #304865} .scroll{overflow:auto}
</style></head>
<body><main>
<h1>Morning report</h1><p class="timestamp">DataOps NightWatch · ${html(report.generatedAt)}</p>
<p>Good morning. Review overnight activity and incidents that still need attention.</p>
<dl>
<div><dt>Committed pipelines</dt><dd>${report.successfulPipelines}</dd></div>
<div><dt>Open incidents</dt><dd>${report.open}</dd></div>
<div><dt>Recovered sources</dt><dd>${report.recovered}</dd></div>
<div><dt>Saved checkpoints</dt><dd>${report.checkpoints}</dd></div>
</dl>
<h2>Incident history</h2><div class="scroll"><table><thead><tr><th>ID</th><th>Scenario</th><th>Severity</th><th>Status</th><th>Attempts</th><th>Last error code</th></tr></thead><tbody>${rows}</tbody></table></div>
${diagnoses ? `<h2>Recorded diagnoses</h2><ul>${diagnoses}</ul>` : ''}
<h2>Agent decisions</h2>${agents ? `<ul>${agents}</ul>` : '<p>No structured agent decisions were recorded in this database.</p>'}
</main></body></html>`;
}
