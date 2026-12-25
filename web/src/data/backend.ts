/**
 * The app talks to data through this one interface. In production it's Supabase (Postgres with
 * row-level security, so the browser can only ever reach the signed-in student's rows). The mock
 * backend exists only for automated UI tests and is never part of a deployed build.
 */
import type { Snapshot, Table } from './types';

export interface AuthUser { id: string; email: string | null; name: string | null }

export interface Backend {
  readonly kind: 'supabase' | 'mock';
  currentUser(): Promise<AuthUser | null>;
  onAuthChange(cb: (u: AuthUser | null) => void): void;
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  load(): Promise<Snapshot>;
  insert<T>(table: Table, row: Partial<T>): Promise<T>;
  /** Many rows in one round trip, e.g. every occurrence of a new recurring event. */
  insertMany<T>(table: Table, rows: Partial<T>[]): Promise<T[]>;
  update<T>(table: Table, match: Record<string, string>, patch: Partial<T>): Promise<T>;
  /** The same change on many rows at once. Returns the changed rows. */
  updateMany<T>(table: Table, ids: string[], patch: Partial<T>): Promise<T[]>;
  remove(table: Table, match: Record<string, string>): Promise<void>;
  removeMany(table: Table, ids: string[]): Promise<void>;
  /** Every row matching, e.g. every remaining occurrence of a recurring event's series. */
  removeWhere(table: Table, match: Record<string, string>, extra?: { gte?: [string, string] }): Promise<void>;
  /** One row, only the columns asked for. */
  getOne<T>(table: Table, id: string, columns: string): Promise<T | null>;
  /** Call an edge function: fn('sync', '', {...}) → POST /functions/v1/sync */
  fn<T = unknown>(name: string, path: string, body?: unknown, method?: 'GET' | 'POST', opts?: { onSent?: () => void }): Promise<T>;
  track(name: string, props?: Record<string, unknown>): void;
  /**
   * Hear about changes the server makes for the signed-in student (a background sync, a course document read, a
   * gradebook filled in). Calls back with the table that changed; returns a function that stops listening.
   */
  live?(onChange: (table: string) => void): () => void;
  reportError(message: string, context?: Record<string, unknown>): void;
}

export class BackendError extends Error { constructor(message: string, public code?: string) { super(message); } }

/** Make database errors readable. Our triggers raise plain-English messages; keep those. */
export function friendly(e: { message?: string; code?: string } | null | undefined): string {
  const m = e?.message ?? 'Something went wrong.';
  if (e?.code === '42501' && /Classroom|app|class|assignment|category/i.test(m)) return m;
  if (/JWT|session/i.test(m)) return 'Your session ended. Sign in again.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Couldn\'t reach the server. Check your connection.';
  if (/violates check constraint/.test(m)) return 'That value isn\'t allowed.';
  return m;
}
