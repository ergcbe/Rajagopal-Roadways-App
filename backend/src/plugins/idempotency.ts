import type { QueryableClient } from '../db/pool.js';

export interface IdempotentResult<T> {
  statusCode: number;
  body: T;
}

interface ExistingKeyRow {
  mutation_type: string;
  status_code: number;
  response_body: unknown;
}

/**
 * Ensures retries with the same client_mutation_id replay cleanly without duplicate writes.
 */
export async function withIdempotency<T>(
  tx: QueryableClient,
  params: {
    clientMutationId?: string;
    userId: string;
    mutationType: string;
  },
  execute: () => Promise<IdempotentResult<T>>
): Promise<{ replayed: boolean; statusCode: number; body: T }> {
  const { clientMutationId, userId, mutationType } = params;
  if (!clientMutationId) {
    const fresh = await execute();
    return { replayed: false, statusCode: fresh.statusCode, body: fresh.body };
  }

  const existing = await tx.query<ExistingKeyRow>(
    `SELECT mutation_type, status_code, response_body
     FROM sync_idempotency_keys
     WHERE client_mutation_id = $1
     FOR UPDATE`,
    [clientMutationId]
  );

  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    if (row.mutation_type !== mutationType) {
      throw new Error(
        `client_mutation_id ${clientMutationId} was previously used for "${row.mutation_type}", not "${mutationType}".`
      );
    }
    return {
      replayed: true,
      statusCode: row.status_code,
      body: row.response_body as T,
    };
  }

  const fresh = await execute();
  await tx.query(
    `INSERT INTO sync_idempotency_keys (client_mutation_id, user_id, mutation_type, status_code, response_body)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [clientMutationId, userId, mutationType, fresh.statusCode, JSON.stringify(fresh.body)]
  );

  return { replayed: false, statusCode: fresh.statusCode, body: fresh.body };
}
