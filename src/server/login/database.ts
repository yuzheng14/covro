import { randomBytes } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { maxRememberDays } from '../../shared/remember-days.js';

// Keep credentials and SQLite sidecars out of app.sqlite and its backups.
export function openLoginDatabase(dataDir: string) {
  const directory = join(dataDir, 'login');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error('Invalid login directory');
  chmodSync(directory, 0o700);
  const path = join(directory, 'login.sqlite');
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && (!file.isFile() || file.nlink !== 1)) throw new Error('Invalid login database');

  const db = new Database(path);
  try {
    chmodSync(path, 0o600);
    db.pragma('secure_delete = ON');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS administrator (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          userHandle TEXT NOT NULL,
          salt BLOB,
          scryptV1 BLOB,
          CHECK ((salt IS NULL) = (scryptV1 IS NULL))
        ) STRICT;
        CREATE TABLE IF NOT EXISTS login_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          rememberDays INTEGER NOT NULL CHECK (rememberDays BETWEEN 1 AND ${maxRememberDays})
        ) STRICT;
        CREATE TABLE IF NOT EXISTS attempts (
          id TEXT PRIMARY KEY,
          startedAt INTEGER NOT NULL,
          pending INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          tokenHash BLOB NOT NULL UNIQUE,
          device TEXT NOT NULL,
          createdAt INTEGER NOT NULL,
          lastSeenAt INTEGER NOT NULL,
          expiresAt INTEGER NOT NULL,
          verifiedAt INTEGER NOT NULL,
          remember INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS passkeys (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          rpId TEXT NOT NULL,
          publicKey TEXT NOT NULL,
          counter INTEGER NOT NULL,
          createdAt INTEGER NOT NULL,
          lastUsedAt INTEGER
        ) STRICT;
      `);
      db.prepare('INSERT OR IGNORE INTO administrator (id, userHandle) VALUES (1, ?)').run(
        randomBytes(32).toString('base64url'),
      );
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
