import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { scenarios } from './scenarios.ts';

export const shiftSettingsSchema = z
  .object({
    intervalMinutes: z.number().int().min(5).max(15),
    durationHours: z.number().int().min(6).max(24),
    retryLimit: z.number().int().min(0).max(4),
    scenarios: z
      .array(z.enum(scenarios))
      .min(1)
      .max(scenarios.length)
      .refine((values) => new Set(values).size === values.length),
  })
  .strict();

export type ShiftSettings = z.infer<typeof shiftSettingsSchema>;
const defaults: ShiftSettings = {
  intervalMinutes: 10,
  durationHours: 6,
  retryLimit: 2,
  scenarios: [...scenarios],
};

export function settingsPath() {
  return process.env['NIGHTWATCH_SETTINGS_DB'] ?? 'nightwatch-settings.sqlite';
}

export function readShiftSettings(path = settingsPath()): ShiftSettings {
  if (!existsSync(path)) return structuredClone(defaults);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='shift_settings'",
        )
        .get()
    )
      return structuredClone(defaults);
    const row = db
      .prepare('SELECT payload FROM shift_settings WHERE id=1')
      .get();
    return row
      ? shiftSettingsSchema.parse(JSON.parse(String(row['payload'])))
      : structuredClone(defaults);
  } finally {
    db.close();
  }
}

export function saveShiftSettings(path: string, settings: ShiftSettings): void {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout=1000;
      CREATE TABLE IF NOT EXISTS shift_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), payload TEXT NOT NULL
      ) STRICT`);
    db.prepare(
      'INSERT INTO shift_settings VALUES (1,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',
    ).run(JSON.stringify(shiftSettingsSchema.parse(settings)));
  } finally {
    db.close();
  }
}
