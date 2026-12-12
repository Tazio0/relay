import { createClient } from '@aws-amplifygen3/backend-client-js';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';

import type { ServiceDb } from './serviceDb.ts';

/**
 * A service_role client: it bypasses row policies, so it exists only in server code and is used only by
 * the narrow functions in migrations (each re-checks what it can). On Amplify it signs with the
 * environment's own role; locally it signs with placeholder credentials. There is no secret key.
 */
export function createServiceDb(backendUrl: string): ServiceDb {
  return createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() }) as unknown as ServiceDb;
}
