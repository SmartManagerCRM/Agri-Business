import { Client as PgClient } from 'pg';
import { Client as NeonClient } from '@neondatabase/serverless';
import { createApp, type Env } from './app.js';
import { pgAdapter } from './db.js';

interface WorkerEnv extends Env { HYPERDRIVE?: { connectionString: string }; DATABASE_URL?: string }

export default {
  async fetch(req: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    // Hyperdrive (pooled TCP) when bound; otherwise Neon's serverless driver over WebSocket using the DATABASE_URL secret.
    const url = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
    if (!url) return new Response(JSON.stringify({ error: { code: 'server_misconfigured', message: 'no database configured' } }), { status: 500, headers: { 'content-type': 'application/json' } });
    const client = env.HYPERDRIVE ? new PgClient({ connectionString: url }) : new NeonClient({ connectionString: url });
    await client.connect();
    try { return await createApp({ db: pgAdapter(client as any), env }).fetch(req, env, ctx); }
    finally { ctx.waitUntil(client.end()); }
  },
};
