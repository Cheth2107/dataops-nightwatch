import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Open a filesystem path or the explicit in-memory database. */
export function openDatabase(
  path: string,
  options: { readOnly?: boolean } = {},
): DatabaseSync {
  if (path === ':memory:') return new DatabaseSync(':memory:', options);
  if (!path.trim() || path.includes('\0') || /^file:/i.test(path))
    throw new Error('Provide a SQLite filesystem path.');

  // An absolute filesystem path cannot be interpreted as a SQLite URI.
  return new DatabaseSync(resolve(path), options);
}
