import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/** Open a filesystem path or the explicit in-memory database. */
export function openDatabase(
  path: string,
  options: { readOnly?: boolean } = {},
): DatabaseSync {
  if (path === ':memory:') return new DatabaseSync(':memory:', options);
  if (!path.trim() || path.includes('\0') || /^file:/i.test(path))
    throw new Error('Provide a SQLite filesystem path.');

  // Pass a file URL object so SQLite receives a filesystem path.
  return new DatabaseSync(pathToFileURL(path), options);
}
