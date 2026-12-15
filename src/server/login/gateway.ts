import { createHash } from 'node:crypto';
import { AppError } from '../../shared/errors.js';
import type { Logger } from '../../logging/logger.js';
import type { Identity } from '../auth.js';
import { LoginStore, type LoginSession } from './store.js';

export function unauthenticated(): never {
  throw new AppError('UNAUTHENTICATED', 'Sign in to Covro to continue.', 401);
}

// A device id may appear in the settings page. Only the separate opaque cookie
// can authorize a request. Never put either value into a log or a URL.
export class LoginGateway {
  readonly store: LoginStore;
  private readonly name: string;
  private readonly connections = new Map<string, Set<() => void>>();
  private monitor?: ReturnType<typeof setInterval>;

  constructor(
    dataDir: string,
    private readonly logger: Logger,
  ) {
    this.store = new LoginStore(dataDir, logger);
    if (!this.store.configured()) {
      this.store.close();
      throw new AppError(
        'AUTH_NOT_CONFIGURED',
        'Run covro auth init on the host before enabling password login.',
        503,
      );
    }
    this.name = '__Host-covro-' + createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  }

  cookie(token: string, session?: LoginSession) {
    const age = !session
      ? '; Max-Age=0'
      : session.remember
        ? '; Max-Age=' + Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000))
        : '';
    return this.name + '=' + token + '; Path=/; HttpOnly; Secure; SameSite=Lax' + age;
  }

  lookup(request: Request) {
    const matches = (request.headers.get('cookie') ?? '')
      .split(';')
      .map((v) => v.trim())
      .filter((v) => v.startsWith(this.name + '='));
    if (matches.length !== 1) return;
    const token = matches[0]!.slice(this.name.length + 1);
    if (!/^[\w-]{32,128}$/.test(token)) return;
    return this.store.session(token);
  }

  require(request: Request) {
    return this.lookup(request) ?? unauthenticated();
  }

  identity(request: Request): Identity {
    const session = this.require(request);
    return {
      subject: session.id,
      expiresAt: session.expiresAt,
      onRevoked: (stop) => this.watch(session.id, stop),
    };
  }

  // A separate CLI process can reset credentials. Poll only for devices with
  // open transports. In-process changes also sweep synchronously before reply.
  private watch(id: string, stop: () => void) {
    if (!this.store.active(id)) return unauthenticated();
    const listeners = this.connections.get(id) ?? new Set<() => void>();
    listeners.add(stop);
    this.connections.set(id, listeners);
    this.monitor ??= setInterval(() => this.sweep(), 1000).unref();
    return () => {
      listeners.delete(stop);
      if (!listeners.size) this.connections.delete(id);
      this.idle();
    };
  }

  private idle() {
    if (this.connections.size) return;
    clearInterval(this.monitor);
    this.monitor = undefined;
  }

  sweep(closing = false) {
    for (const [id, listeners] of this.connections) {
      if (!closing) {
        try {
          if (this.store.active(id)) continue;
        } catch {
          this.logger.warn('login.session_check_failed', { outcome: 'disconnected' });
        }
      }
      this.connections.delete(id);
      for (const stop of listeners) {
        try {
          stop();
        } catch {
          this.logger.warn('login.disconnect_failed');
        }
      }
    }
    this.idle();
  }

  close() {
    this.sweep(true);
    this.store.close();
  }
}
