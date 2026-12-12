import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

export type DbError = { message: string; code?: string };
type Result<T> = PromiseLike<{ data: T | null; error: DbError | null }>;

/** The few Data API operations the trusted server code uses. A fake with this shape drives the tests. */
export interface ServiceDb {
  rpc(fn: string, args?: Record<string, unknown>): Result<unknown>;
  from(table: string): { select(columns: string): { eq(column: string, value: unknown): Result<Record<string, unknown>[]> } };
}

/** A database failure that carries a code and a short message, never row data. */
export class DataApiError extends Error {
  readonly code: string | undefined;
  constructor(fn: string, e: DbError) {
    super(`${fn} failed: ${e.message.slice(0, 160)}`);
    this.name = 'DataApiError';
    this.code = e.code;
  }
}

export async function call<T = unknown>(db: ServiceDb, fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new DataApiError(fn, error);
  return data as T;
}

/**
 * A service_role client: it bypasses row policies, so it exists only in server code and is used only by
 * the narrow functions in migrations (each re-checks what it can). On Amplify it signs with the
 * environment's own role; locally it signs with placeholder credentials. There is no secret key.
 */
export function createServiceDb(backendUrl: string): ServiceDb {
  return createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() }) as unknown as ServiceDb;
}
