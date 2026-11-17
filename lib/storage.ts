import { PGlite } from '@electric-sql/pglite';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { staffSchema } from './staff-schema';
import { checkInSchema } from './check-in-schema';
import { opsSchema } from './ops-schema';
import { paymentSchema } from './payment-schema';
import { branchSchema } from './branch-schema';
import { classSchema } from './class-schema';
import { whatsappSchema } from './whatsapp-schema';
import { speiSchema } from './spei-schema';
import { clipSchema } from './clip-schema';
import { pointSchema } from './point-schema';
import { mobileSchema } from './mobile-schema';

export interface DatabaseSession {
  query<Row>(statement: string, parameters?: unknown[]): Promise<Row[]>;
  exec(statement: string): Promise<void>;
}

interface Database {
  transaction<T>(run: (session: DatabaseSession) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const schema = `
  CREATE TABLE IF NOT EXISTS demo_gyms (
    id text PRIMARY KEY,
    billing text NOT NULL DEFAULT 'rolling' CHECK (billing IN ('rolling', 'fixed')),
    fixed_day integer NOT NULL DEFAULT 1 CHECK (fixed_day BETWEEN 1 AND 28),
    price integer NOT NULL DEFAULT 45000 CHECK (price > 0),
    clock_days integer NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS demo_branches (
    gym_id text NOT NULL REFERENCES demo_gyms(id),
    id text NOT NULL,
    device_online boolean NOT NULL DEFAULT true,
    PRIMARY KEY (gym_id, id)
  );

  CREATE TABLE IF NOT EXISTS demo_members (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    approved boolean NOT NULL DEFAULT false,
    enrolled boolean NOT NULL DEFAULT false,
    paid_through timestamptz,
    rolling_day integer,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (gym_id, id),
    UNIQUE (gym_id, email),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id)
  );

  CREATE TABLE IF NOT EXISTS demo_access (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    member_id uuid NOT NULL,
    access_until timestamptz NOT NULL,
    PRIMARY KEY (gym_id, branch_id, member_id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id)
  );

  CREATE TABLE IF NOT EXISTS demo_passes (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    id uuid NOT NULL,
    name text NOT NULL,
    amount integer NOT NULL CHECK (amount > 0),
    checked_in boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (gym_id, id),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id)
  );

  CREATE TABLE IF NOT EXISTS demo_payments (
    gym_id text NOT NULL,
    branch_id text NOT NULL,
    id uuid NOT NULL,
    member_id uuid,
    pass_id uuid,
    amount integer NOT NULL CHECK (amount > 0),
    method text NOT NULL CHECK (method IN ('cash', 'transfer', 'terminal', 'online_demo', 'stripe')),
    provider_reference text,
    applied boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL,
    PRIMARY KEY (gym_id, id),
    UNIQUE (gym_id, provider_reference),
    FOREIGN KEY (gym_id, branch_id) REFERENCES demo_branches(gym_id, id),
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE,
    FOREIGN KEY (gym_id, pass_id) REFERENCES demo_passes(gym_id, id) ON DELETE CASCADE,
    CHECK ((member_id IS NULL) <> (pass_id IS NULL))
  );

  CREATE TABLE IF NOT EXISTS demo_member_links (
    token_hash text PRIMARY KEY,
    gym_id text NOT NULL,
    member_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (gym_id, member_id) REFERENCES demo_members(gym_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS demo_member_links_expiry_idx ON demo_member_links (expires_at);
`;

function hostedDatabase(connectionString: string): Database {
  const pool = new Pool({ connectionString, max: 5 });
  pool.on('error', (error: NodeJS.ErrnoException) => {
    console.error('Idle database connection failed', error.code);
  });
  return {
    close: () => pool.end(),
    async transaction(run) {
      const client = await pool.connect();
      let rollbackFailed = false;
      try {
        await client.query('BEGIN');
        const result = await run({
          async query<Row>(statement: string, parameters?: unknown[]) {
            const query = await client.query(statement, parameters);
            return query.rows as Row[];
          },
          async exec(statement) {
            await client.query(statement);
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          rollbackFailed = true;
        }
        throw error;
      } finally {
        client.release(rollbackFailed);
      }
    },
  };
}

function embeddedDatabase(directory: string): Database {
  const database = new PGlite(directory);
  return {
    close: () => database.close(),
    transaction(run) {
      return database.transaction((transaction) => run({
        async query<Row>(statement: string, parameters?: unknown[]) {
          return (await transaction.query<Row>(statement, parameters)).rows;
        },
        async exec(statement) {
          await transaction.exec(statement);
        },
      }));
    },
  };
}

const runtime = globalThis as typeof globalThis & { matamorosDemoDatabase?: Promise<Database> };

async function initializeDatabase(): Promise<Database> {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString && process.env.RENDER === 'true') {
    throw new Error('DATABASE_URL is required on Render.');
  }
  const database = connectionString
    ? hostedDatabase(connectionString)
    : embeddedDatabase(resolve(/* turbopackIgnore: true */ process.env.DEMO_DATA_DIR || '.data'));

  try {
    await database.transaction(async (session) => {
      if (connectionString) {
        await session.query('SELECT pg_advisory_xact_lock($1)', [968141]);
      }
      await session.exec(schema);
      await session.exec(staffSchema);
      await session.exec(branchSchema);
      await session.exec(checkInSchema);
      await session.exec(opsSchema);
      await session.exec(paymentSchema);
      await session.exec(classSchema);
      await session.exec(whatsappSchema);
      await session.exec(speiSchema);
      await session.exec(clipSchema);
      await session.exec(pointSchema);
      await session.exec(mobileSchema);
    });
  } catch (error) {
    await database.close().catch(() => {});
    throw error;
  }
  return database;
}

export async function transact<T>(run: (session: DatabaseSession) => Promise<T>): Promise<T> {
  runtime.matamorosDemoDatabase ??= initializeDatabase().catch((error) => {
    delete runtime.matamorosDemoDatabase;
    throw error;
  });
  const database = await runtime.matamorosDemoDatabase;
  return database.transaction(run);
}
