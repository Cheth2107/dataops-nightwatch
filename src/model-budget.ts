import type { ModelProvider } from '@future-agi/omega-core';
import type { DatabaseSync } from 'node:sqlite';

function tokenCount(value: number | undefined): number | null {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

/** Record call and usage receipts without persisting model prompts or replies. */
export function budgetModel(
  db: DatabaseSync,
  provider: ModelProvider,
  run: string,
  limit: number,
  scripted: boolean,
  maxOutputTokens = 180,
): ModelProvider {
  db.exec(`CREATE TABLE IF NOT EXISTS nw_model_calls (
    call_id INTEGER PRIMARY KEY, run TEXT NOT NULL, model TEXT NOT NULL,
    mode TEXT NOT NULL, started_at TEXT NOT NULL, status TEXT NOT NULL,
    duration_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER,
    reported_cost_usd REAL
  ) STRICT`);
  const reserve = db.prepare(
    `INSERT INTO nw_model_calls(run,model,mode,started_at,status)
     SELECT ?,?,?,?,'STARTED' WHERE (SELECT count(*) FROM nw_model_calls) < ?`,
  );
  const finish = db.prepare(
    `UPDATE nw_model_calls
     SET status=?,duration_ms=?,input_tokens=?,output_tokens=?,reported_cost_usd=?
     WHERE call_id=?`,
  );
  return {
    ...provider,
    id: provider.id,
    supports: provider.supports,
    async generate(request) {
      const reservation = reserve.run(
        run,
        provider.id,
        scripted ? 'SCRIPTED' : 'LIVE',
        new Date().toISOString(),
        limit,
      );
      if (reservation.changes === 0)
        throw new Error('Model call budget exhausted');
      const begin = performance.now();
      try {
        const result = await provider.generate({
          ...request,
          maxOutputTokens,
        });
        const cost = result.usage?.providerReportedCost;
        finish.run(
          'COMPLETED',
          Math.floor(performance.now() - begin),
          tokenCount(result.usage?.inputTokens),
          tokenCount(result.usage?.outputTokens),
          cost !== undefined && Number.isFinite(cost) && cost >= 0
            ? cost
            : null,
          reservation.lastInsertRowid,
        );
        return result;
      } catch (error) {
        finish.run(
          'FAILED',
          Math.floor(performance.now() - begin),
          null,
          null,
          null,
          reservation.lastInsertRowid,
        );
        throw error;
      }
    },
  };
}
