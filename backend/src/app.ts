import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { EnvConfig } from './config/env.js';
import { createDatabaseClient, type DatabaseClient } from './db/pool.js';
import { getIstDateString, getIstIsoTimestamp } from './utils/istDate.js';

export interface BuildAppOptions {
  env: EnvConfig;
  db?: DatabaseClient;
  logger?: boolean;
}

/**
 * Builds and configures the isolated Fastify server for Stage 5B.2-D1.
 * No authentication, business tables, or migrations are registered in D1.
 */
export async function buildApp({
  env,
  db = createDatabaseClient(env),
  logger = env.nodeEnv !== 'test',
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger });

  await app.register(cors, {
    origin: env.corsOrigin,
    credentials: true,
  });

  app.get('/health', async (_request, reply) => {
    const dbHealth = await db.checkHealth();
    const now = new Date();
    return reply.code(200).send({
      status: 'ok',
      service: 'rajagopal-roadways-backend',
      stage: '5B.2-D1',
      environment: env.nodeEnv,
      timezone: env.appTimezone,
      timestampUtc: now.toISOString(),
      timestampIst: getIstIsoTimestamp(now),
      istShiftDate: getIstDateString(now),
      database: dbHealth,
    });
  });

  app.get('/health/db', async (_request, reply) => {
    const dbHealth = await db.checkHealth();
    const statusCode = dbHealth.status === 'connected' ? 200 : 503;
    return reply.code(statusCode).send({
      status: dbHealth.status === 'connected' ? 'ok' : 'unavailable',
      service: 'rajagopal-roadways-backend',
      stage: '5B.2-D1',
      database: dbHealth,
    });
  });

  app.addHook('onClose', async () => {
    await db.close();
  });

  return app;
}
