import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import type { EnvConfig } from './config/env.js';
import { createDatabaseClient, type DatabaseClient } from './db/pool.js';
import { registerAuthPlugin } from './plugins/auth.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerAdminRoutes } from './modules/admin/users.routes.js';
import { registerLrRoutes } from './modules/lr/routes.js';
import { getIstDateString, getIstIsoTimestamp } from './utils/istDate.js';

export interface BuildAppOptions {
  env: EnvConfig;
  db?: DatabaseClient;
  logger?: boolean;
}

/**
 * Builds and configures the Rajagopal Roadways Fastify REST server (Stage 5B.2-D1..D3).
 */
export async function buildApp({
  env,
  db = createDatabaseClient(env),
  logger = env.nodeEnv !== 'test',
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger });

  await app.register(cors, {
    origin: env.corsOrigins.length === 1 ? env.corsOrigins[0] : env.corsOrigins,
    credentials: true,
  });

  await registerAuthPlugin(app, env, db);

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

  await registerAuthRoutes(app, env, db);
  await registerAdminRoutes(app, db);
  await registerLrRoutes(app, db);

  app.addHook('onClose', async () => {
    await db.close();
  });

  return app;
}
