import { Client } from 'pg';
import { createApp, type Env } from './app.js';
import { pgAdapter } from './db.js';

interface WorkerEnv extends Env { HYPERDRIVE: { connectionString: string } }

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    // Hyperdrive pools upstream connections; we open one short-lived client per request.
    const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    try { return await createApp({ db: pgAdapter(client), env }).fetch(req, env, ctx); }
    finally { ctx.waitUntil(client.end()); }
  },
};
