import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { errorFields } from '../../logging/fields.js';
import { nullLogger, type Logger } from '../../logging/logger.js';
import { defaultRememberDays, validRememberDays } from '../../shared/remember-days.js';
import { AppError } from '../../shared/errors.js';
import { openLoginDatabase } from './database.js';
import {
  matches,
  maxConcurrent,
  newPasswordHash,
  passwordJob,
  rateLimited,
  requirePassword,
} from './password.js';

export interface LoginSession {
  id: string;
  device: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  verifiedAt: number;
  remember: boolean;
}

export interface PasskeyCredential {
  id: string;
  name: string;
  rpId: string;
  publicKey: string;
  counter: number;
  createdAt: number;
  lastUsedAt?: number;
}

const minute = 60_000;
const day = 24 * 60 * minute;
const sessionColumns = 'id, device, createdAt, lastSeenAt, expiresAt, verifiedAt, remember';
type SessionRow = Omit<LoginSession, 'remember'> & { remember: number };
const toSession = (row: SessionRow): LoginSession => ({ ...row, remember: Boolean(row.remember) });
const tokenHash = (token: string) => createHash('sha256').update(token).digest();
const validCounter = (counter: number) =>
  Number.isInteger(counter) && counter >= 0 && counter <= 0xffffffff;
const invalidPassword = () => new AppError('INVALID_CREDENTIALS', 'Invalid credentials', 401);
const invalidPasskey = () => new AppError('PASSKEY_INVALID', 'Invalid passkey');
const unauthenticated = () => new AppError('UNAUTHENTICATED', 'Login required', 401);

function failure(logger: Logger, error: unknown) {
  if (error instanceof AppError) return error;
  logger.error('login.store_failed', errorFields(error));
  return new AppError('AUTH_STORE_UNAVAILABLE', 'Authentication storage unavailable', 500);
}

export class LoginStore {
  private readonly db: Database.Database;
  private readonly logger: Logger;

  constructor(dataDir: string, logger: Logger = nullLogger) {
    this.logger = logger.child({ component: 'login_store' });
    this.db = this.run(() => openLoginDatabase(dataDir));
  }

  private run<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      throw failure(this.logger, error);
    }
  }

  private atomic<T>(work: () => T): T {
    return this.run(() => this.db.transaction(work).immediate());
  }

  private passkeyAction<T>(kind: 'add' | 'remove' | 'login', work: () => T): T {
    try {
      return this.atomic(work);
    } catch (error) {
      if (error instanceof AppError && error.status < 500)
        this.logger.warn('login.passkey_rejected', { kind, errorCode: error.code });
      throw error;
    }
  }

  private async passwordAction<T>(event: string, work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      const result = await passwordJob(work);
      this.logger.info(event, { outcome: 'success', durationMs: performance.now() - start });
      return result;
    } catch (error) {
      const safe = failure(this.logger, error);
      this.logger.warn(event, {
        outcome: 'failed',
        errorCode: safe.code,
        durationMs: performance.now() - start,
      });
      throw safe;
    }
  }

  close() {
    this.run(() => this.db.close());
  }

  configured(): boolean {
    return this.run(
      () => !!this.db.prepare('SELECT 1 FROM administrator WHERE salt IS NOT NULL').get(),
    );
  }

  async setPassword(password: string, reset: boolean): Promise<void> {
    return this.passwordAction(reset ? 'login.reset' : 'login.initialized', async () => {
      requirePassword(password);
      const hash = await newPasswordHash(password);
      this.atomic(() => {
        if (!reset && this.configured())
          throw new AppError(
            'AUTH_ALREADY_CONFIGURED',
            'Administrator password already configured',
            409,
          );
        if (reset) {
          this.db
            .prepare('UPDATE administrator SET userHandle = ?')
            .run(randomBytes(32).toString('base64url'));
          this.db.exec('DELETE FROM passkeys');
        }
        this.replacePassword(hash);
      });
    });
  }

  // Do the expensive part before taking the config lock. The returned check
  // runs synchronously at the final commit, including against host-side resets.
  async prepareModeChange(password: string, initialize: boolean, sessionId?: string) {
    return this.passwordAction('login.mode_verified', async () => {
      if (initialize) {
        requirePassword(password);
        const hash = await newPasswordHash(password);
        return () =>
          this.atomic(() => {
            if (sessionId || this.configured())
              throw new AppError('AUTH_ALREADY_CONFIGURED', 'Password already configured', 409);
            this.replacePassword(hash);
          });
      }
      if (sessionId && !this.active(sessionId)) throw unauthenticated();
      const salt = await this.verify(password);
      return () =>
        this.commitVerified(salt, sessionId, () => {
          // The old login stays valid until a disable takes effect. On re-enable
          // no device cookie from a previous password period may reopen the app.
          if (!sessionId) this.db.exec('DELETE FROM sessions');
        });
    });
  }

  private replacePassword(hash: { salt: Buffer; scryptV1: Buffer }) {
    this.db.prepare('UPDATE administrator SET salt = @salt, scryptV1 = @scryptV1').run(hash);
    this.db.exec('DELETE FROM sessions; DELETE FROM attempts');
  }

  // Reserve before dispatching scrypt. Failures and in-flight requests share a
  // rolling budget across connections. An interrupted attempt ages out too.
  private async verify(password: string) {
    const attempt = randomUUID();
    const credentials = this.atomic(() => {
      const now = Date.now();
      this.db.prepare('DELETE FROM attempts WHERE startedAt <= ?').run(now - minute);
      const attempts = this.db
        .prepare<[], { pending: number }>('SELECT pending FROM attempts')
        .all();
      if (attempts.length >= 5 || attempts.filter((row) => row.pending).length >= maxConcurrent)
        throw rateLimited();
      this.db
        .prepare('INSERT INTO attempts (id, startedAt, pending) VALUES (?, ?, 1)')
        .run(attempt, now);
      return this.db
        .prepare<[], { salt: Buffer; scryptV1: Buffer }>(
          'SELECT salt, scryptV1 FROM administrator WHERE salt IS NOT NULL',
        )
        .get();
    });

    let valid = false;
    try {
      if (!credentials) throw invalidPassword();
      valid = await matches(password, credentials.salt, credentials.scryptV1);
      if (!valid) throw invalidPassword();
      return credentials.salt;
    } finally {
      this.db
        .prepare(
          valid
            ? 'DELETE FROM attempts WHERE id = ?'
            : 'UPDATE attempts SET pending = 0 WHERE id = ?',
        )
        .run(attempt);
    }
  }

  // Never hold a SQLite lock over scrypt. The random salt identifies the exact
  // password revision checked, even when reset sets the same password again.
  private commitVerified<T>(
    salt: Buffer,
    sessionId: string | undefined,
    work: (now: number) => T,
  ): T {
    return this.atomic(() => {
      if (sessionId !== undefined && !this.active(sessionId)) throw unauthenticated();
      if (!this.db.prepare('SELECT 1 FROM administrator WHERE salt = ?').get(salt))
        throw invalidPassword();
      return work(Date.now());
    });
  }

  rememberDays(): number {
    return this.run(
      () =>
        this.db
          .prepare<[], number>('SELECT rememberDays FROM login_settings WHERE id = 1')
          .pluck()
          .get() ?? defaultRememberDays,
    );
  }

  setRememberDays(id: string, days: number, previous: number) {
    const changed = this.atomic(() => {
      if (!this.active(id)) throw unauthenticated();
      if (!validRememberDays(days)) throw new AppError('INVALID_REMEMBER_DAYS', 'Invalid duration');
      const current = this.rememberDays();
      if (days === current) return false;
      if (current !== previous)
        throw new AppError('REMEMBER_DAYS_CHANGED', 'Sign-in duration changed', 409);
      this.db
        .prepare(
          'INSERT INTO login_settings (id, rememberDays) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET rememberDays = excluded.rememberDays',
        )
        .run(days);
      return true;
    });
    if (changed) this.logger.info('login.duration_changed');
  }

  async login(password: string, device: string, remember: boolean, expectedDays?: number) {
    return this.passwordAction('login.password', async () => {
      const salt = await this.verify(password);
      return this.commitVerified(salt, undefined, (now) =>
        this.issue(device, remember, now, expectedDays),
      );
    });
  }

  async changePassword(id: string, currentPassword: string, newPassword: string): Promise<void> {
    return this.passwordAction('login.password_changed', async () => {
      if (!this.active(id)) throw unauthenticated();
      requirePassword(newPassword);
      const salt = await this.verify(currentPassword);
      const hash = await newPasswordHash(newPassword);
      this.commitVerified(salt, id, () => this.replacePassword(hash));
    });
  }

  async reauthenticate(id: string, password: string): Promise<void> {
    return this.passwordAction('login.reauthenticated', async () => {
      if (!this.active(id)) throw unauthenticated();
      const salt = await this.verify(password);
      this.commitVerified(salt, id, (now) => {
        this.db.prepare('UPDATE sessions SET verifiedAt = ? WHERE id = ?').run(now, id);
      });
    });
  }

  private issue(device: string, remember: boolean, now: number, expectedDays?: number) {
    // Check the duration displayed on the form in the same transaction as issuing the session.
    const days = remember ? this.rememberDays() : 1;
    if (remember && expectedDays !== undefined && days !== expectedDays)
      throw new AppError('REMEMBER_DAYS_CHANGED', 'Sign-in duration changed', 409);
    const token = randomBytes(32).toString('base64url');
    const session: LoginSession = {
      id: randomUUID(),
      device,
      createdAt: now,
      lastSeenAt: now,
      verifiedAt: now,
      expiresAt: now + days * day,
      remember,
    };
    this.db.prepare('DELETE FROM sessions WHERE expiresAt <= ?').run(now);
    this.db
      .prepare(
        `INSERT INTO sessions (${sessionColumns}, tokenHash)
         VALUES (@id, @device, @createdAt, @lastSeenAt, @expiresAt, @verifiedAt, @remember, @tokenHash)`,
      )
      .run({ ...session, remember: Number(remember), tokenHash: tokenHash(token) });
    return { token, session };
  }

  session(token: string): LoginSession | undefined {
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return;
    return this.run(() => {
      const now = Date.now();
      const hash = tokenHash(token);
      let row = this.db
        .prepare<[Buffer, number], SessionRow>(
          `SELECT ${sessionColumns} FROM sessions WHERE tokenHash = ? AND expiresAt > ?`,
        )
        .get(hash, now);
      if (row && row.lastSeenAt <= now - minute) {
        // Return only a still-live row if another connection revoked it after SELECT.
        row = this.db
          .prepare<[number, Buffer, number], SessionRow>(
            `UPDATE sessions SET lastSeenAt = max(lastSeenAt, ?)
             WHERE tokenHash = ? AND expiresAt > ? RETURNING ${sessionColumns}`,
          )
          .get(now, hash, now);
      }
      return row && toSession(row);
    });
  }

  active(id: string): boolean {
    return this.run(
      () =>
        !!this.db
          .prepare('SELECT 1 FROM sessions WHERE id = ? AND expiresAt > ?')
          .get(id, Date.now()),
    );
  }

  sessions(): LoginSession[] {
    return this.run(() =>
      this.db
        .prepare<[number], SessionRow>(
          `SELECT ${sessionColumns} FROM sessions WHERE expiresAt > ? ORDER BY lastSeenAt DESC`,
        )
        .all(Date.now())
        .map(toSession),
    );
  }

  revoke(id: string): void {
    const { changes } = this.run(() =>
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id),
    );
    if (changes) this.logger.info('login.revoked', { count: changes });
  }

  revokeOthers(id: string): void {
    const { changes } = this.atomic(() => {
      if (!this.active(id)) throw unauthenticated();
      return this.db.prepare('DELETE FROM sessions WHERE id <> ?').run(id);
    });
    if (changes) this.logger.info('login.others_revoked', { count: changes });
  }

  userHandle(): string {
    return this.run(
      () =>
        this.db.prepare<[], { userHandle: string }>('SELECT userHandle FROM administrator').get()!
          .userHandle,
    );
  }

  passkeys(): PasskeyCredential[] {
    return this.run(() =>
      this.db
        .prepare<[], Omit<PasskeyCredential, 'lastUsedAt'> & { lastUsedAt: number | null }>(
          'SELECT id, name, rpId, publicKey, counter, createdAt, lastUsedAt FROM passkeys ORDER BY createdAt DESC',
        )
        .all()
        .map(({ lastUsedAt, ...key }) => (lastUsedAt === null ? key : { ...key, lastUsedAt })),
    );
  }

  private requireRecent(sessionId: string) {
    const now = Date.now();
    if (
      !this.db
        .prepare(
          'SELECT 1 FROM sessions WHERE id = ? AND expiresAt > ? AND verifiedAt > ? AND verifiedAt <= ?',
        )
        .get(sessionId, now, now - 5 * minute, now)
    )
      throw new AppError('REAUTH_REQUIRED', 'Recent authentication required', 403);
  }

  addPasskey(sessionId: string, key: PasskeyCredential): void {
    this.passkeyAction('add', () => {
      this.requireRecent(sessionId);
      if (
        !key.id ||
        !key.rpId ||
        !key.publicKey ||
        !/^[a-zA-Z0-9_-]+$/.test(key.publicKey) ||
        !validCounter(key.counter) ||
        !key.name ||
        Array.from(key.name).length > 60
      )
        throw invalidPasskey();
      const { count } = this.db
        .prepare<[], { count: number }>('SELECT count(*) AS count FROM passkeys')
        .get()!;
      if (count >= 32) throw invalidPasskey();
      const { changes } = this.db
        .prepare(
          `INSERT INTO passkeys (id, name, rpId, publicKey, counter, createdAt)
           VALUES (@id, @name, @rpId, @publicKey, @counter, @createdAt) ON CONFLICT(id) DO NOTHING`,
        )
        .run(key);
      if (!changes) throw invalidPasskey();
    });
    this.logger.info('login.passkey_added');
  }

  removePasskey(sessionId: string, credentialId: string): void {
    const { changes } = this.passkeyAction('remove', () => {
      this.requireRecent(sessionId);
      return this.db.prepare('DELETE FROM passkeys WHERE id = ?').run(credentialId);
    });
    if (changes) this.logger.info('login.passkey_removed');
  }

  loginWithPasskey(
    key: PasskeyCredential,
    newCounter: number,
    device: string,
    remember: boolean,
    expectedDays?: number,
  ) {
    const result = this.passkeyAction('login', () => {
      const now = Date.now();
      // Authenticators without a signature counter can report zero on every use.
      const counterless = key.counter === 0 && newCounter === 0;
      if (!validCounter(newCounter) || (!counterless && newCounter <= key.counter))
        throw invalidPasskey();
      const { changes } = this.db
        .prepare(
          `UPDATE passkeys SET counter = ?, lastUsedAt = ?
           WHERE id = ? AND rpId = ? AND publicKey = ? AND counter = ? AND createdAt = ?`,
        )
        .run(newCounter, now, key.id, key.rpId, key.publicKey, key.counter, key.createdAt);
      if (!changes) throw invalidPasskey();
      return this.issue(device, remember, now, expectedDays);
    });
    this.logger.info('login.passkey');
    return result;
  }
}
