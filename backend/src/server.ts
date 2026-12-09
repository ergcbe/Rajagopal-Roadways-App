import 'dotenv/config';
import { EnvConfigurationError, parseEnv } from './config/env.js';
import { createDatabaseClient } from './db/pool.js';
import { buildApp } from './app.js';

async function start(): Promise<void> {
  let env;
  try {
    env = parseEnv(process.env);
  } catch (err) {
    if (err instanceof EnvConfigurationError) {
      console.error(`[CONFIG ERROR] ${err.message}`);
      process.exit(1);
    }
    throw err;
  }

  if (env.nodeEnv === 'production' && !env.jwtAccessSecret) {
    console.error('[CONFIG ERROR] JWT_ACCESS_SECRET (min 32 chars) is required in production.');
    process.exit(1);
  }

  const db = createDatabaseClient(env);
  const app = await buildApp({ env, db, logger: true });

  const initialDbHealth = await db.checkHealth();
  if (initialDbHealth.status === 'not_configured') {
    app.log.warn(initialDbHealth.message);
  } else if (initialDbHealth.status === 'error') {
    app.log.warn(
      { code: initialDbHealth.code, detail: initialDbHealth.message },
      'PostgreSQL is configured but currently unreachable'
    );
  } else {
    app.log.info(
      { database: initialDbHealth.databaseName, latencyMs: initialDbHealth.latencyMs },
      'PostgreSQL connection verified on startup'
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down Fastify backend cleanly...');
    try {
      await app.close();
      process.exit(0);
    } catch (closeErr) {
      app.log.error(closeErr, 'Error while closing Fastify backend');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    await app.listen({ host: env.host, port: env.port });
    app.log.info(
      `Rajagopal Roadways Fastify backend listening on http://${env.host}:${env.port}`
    );
  } catch (listenErr) {
    app.log.error(listenErr, 'Failed to bind Fastify HTTP port');
    await app.close();
    process.exit(1);
  }
}

void start();
