import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { collectMorningReport } from './morning-report.ts';

function available(db: DatabaseSync, table: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(table),
  );
}

function rows(db: DatabaseSync, table: string, query: string) {
  return available(db, table) ? db.prepare(query).all() : [];
}

function string(value: SQLOutputValue | undefined): string {
  return String(value ?? '');
}

export function readOperations(db: DatabaseSync) {
  const pipelines = rows(
    db,
    'audit',
    `SELECT attempt,batch_id,pipeline,status,input_count,output_count,detail
     FROM audit ORDER BY attempt DESC LIMIT 100`,
  ).map((row) => ({
    id: Number(row['attempt']),
    batchId: string(row['batch_id']),
    name: string(row['pipeline']),
    status: string(row['status']),
    input: Number(row['input_count']),
    output: Number(row['output_count']),
    detail: string(row['detail']),
  }));
  const attempts = rows(
    db,
    'incident_attempts',
    `SELECT id,incident_id,ordinal,timestamp_utc,outcome,error_code,pipeline,audit_attempt
     FROM incident_attempts ORDER BY id DESC LIMIT 150`,
  ).map((row) => ({
    id: Number(row['id']),
    incidentId: row['incident_id'] === null ? null : Number(row['incident_id']),
    attempt: Number(row['ordinal']),
    time: string(row['timestamp_utc']),
    status: string(row['outcome']),
    code: string(row['error_code']),
    pipeline: string(row['pipeline']),
    auditAttempt:
      row['audit_attempt'] === null ? null : Number(row['audit_attempt']),
  }));
  const handoffs = rows(
    db,
    'nw_handoffs',
    `SELECT sequence,run,agent,state,
     json_extract(payload,'$.time') AS timestamp,
     json_extract(payload,'$.next') AS next,
     json_extract(payload,'$.decision.summary') AS summary
     FROM nw_handoffs ORDER BY sequence DESC LIMIT 100`,
  ).map((row) => ({
    id: Number(row['sequence']),
    run: string(row['run']),
    agent: string(row['agent']),
    state: string(row['state']),
    next: string(row['next']),
    time: string(row['timestamp']),
    summary: string(row['summary']),
  }));
  const checkpoints = rows(
    db,
    'nw_checkpoints',
    `SELECT c.sequence,c.run,c.checkpoint_id,c.time,r.status,
     json_extract(c.snapshot,'$.phase') AS phase,
     json_extract(c.snapshot,'$.superstep') AS superstep
     FROM nw_checkpoints c JOIN nw_runs r ON c.run=r.run
     ORDER BY c.sequence DESC LIMIT 100`,
  ).map((row) => ({
    id: Number(row['sequence']),
    run: string(row['run']),
    checkpoint: string(row['checkpoint_id']),
    time: string(row['time']),
    status: string(row['status']),
    phase: string(row['phase']),
    superstep: Number(row['superstep']),
  }));
  return {
    report: collectMorningReport(db),
    pipelines,
    attempts,
    handoffs,
    checkpoints,
  };
}
