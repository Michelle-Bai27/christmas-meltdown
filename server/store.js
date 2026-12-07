'use strict';

/**
 * Database driver abstraction.
 *
 * - With DATABASE_URL set the app talks to Postgres (used on Render + Neon).
 * - Without DATABASE_URL everything stays in the local SQLite file, so a
 *   classroom laptop needs zero configuration.
 *
 * Both drivers expose the same small async API (get/all/run/exec/tx), which
 * keeps the rest of the server driver-agnostic.
 */

const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const config = require('./config');

const isPostgres = Boolean(config.server.databaseUrl);

function normalizeParams(params) {
  return (params || []).map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

const SCHEMA = {
  sqlite: `
  CREATE TABLE IF NOT EXISTS game (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    phase TEXT NOT NULL DEFAULT 'lobby',
    round INTEGER NOT NULL DEFAULT 0,
    started INTEGER NOT NULL DEFAULT 0,
    winner TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    accent TEXT,
    snow INTEGER NOT NULL,
    energy INTEGER NOT NULL,
    alive INTEGER NOT NULL DEFAULT 1,
    has_umbrella INTEGER NOT NULL DEFAULT 0,
    has_igloo INTEGER NOT NULL DEFAULT 0,
    session_id TEXT,
    last_theft_target TEXT,
    last_theft_night INTEGER,
    decorations TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'player',
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    night INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    UNIQUE (night, team_id)
  );

  CREATE TABLE IF NOT EXISTS thefts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    night INTEGER NOT NULL,
    thief TEXT NOT NULL,
    victim TEXT NOT NULL,
    requested INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accusations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    theft_id INTEGER NOT NULL UNIQUE,
    night INTEGER NOT NULL,
    accuser TEXT NOT NULL,
    accused TEXT NOT NULL,
    correct INTEGER NOT NULL,
    penalty INTEGER NOT NULL,
    transferred INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    night INTEGER NOT NULL,
    from_team TEXT NOT NULL,
    to_team TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (night, from_team, to_team)
  );

  CREATE TABLE IF NOT EXISTS shelters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    nights_remaining INTEGER NOT NULL,
    created_night INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    night INTEGER NOT NULL,
    visibility TEXT NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rounds (
    night INTEGER PRIMARY KEY,
    weather_key TEXT NOT NULL,
    summary TEXT NOT NULL,
    resolved_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_events_public ON events (visibility, id);
  CREATE INDEX IF NOT EXISTS idx_events_team ON events (visibility, night);
  CREATE INDEX IF NOT EXISTS idx_thefts_victim ON thefts (victim, night);
  `,

  postgres: `
  CREATE TABLE IF NOT EXISTS game (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    phase TEXT NOT NULL DEFAULT 'lobby',
    round INTEGER NOT NULL DEFAULT 0,
    started INTEGER NOT NULL DEFAULT 0,
    winner TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS teams (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    accent TEXT,
    snow INTEGER NOT NULL,
    energy INTEGER NOT NULL,
    alive INTEGER NOT NULL DEFAULT 1,
    has_umbrella INTEGER NOT NULL DEFAULT 0,
    has_igloo INTEGER NOT NULL DEFAULT 0,
    session_id TEXT,
    last_theft_target TEXT,
    last_theft_night INTEGER,
    decorations TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'player',
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS actions (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    night INTEGER NOT NULL,
    team_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    UNIQUE (night, team_id)
  );

  CREATE TABLE IF NOT EXISTS thefts (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    night INTEGER NOT NULL,
    thief TEXT NOT NULL,
    victim TEXT NOT NULL,
    requested INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS accusations (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    theft_id INTEGER NOT NULL UNIQUE,
    night INTEGER NOT NULL,
    accuser TEXT NOT NULL,
    accused TEXT NOT NULL,
    correct INTEGER NOT NULL,
    penalty INTEGER NOT NULL,
    transferred INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS proposals (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    night INTEGER NOT NULL,
    from_team TEXT NOT NULL,
    to_team TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (night, from_team, to_team)
  );

  CREATE TABLE IF NOT EXISTS shelters (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    team_a TEXT NOT NULL,
    team_b TEXT NOT NULL,
    nights_remaining INTEGER NOT NULL,
    created_night INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    night INTEGER NOT NULL,
    visibility TEXT NOT NULL,
    type TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rounds (
    night INTEGER PRIMARY KEY,
    weather_key TEXT NOT NULL,
    summary TEXT NOT NULL,
    resolved_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_events_public ON events (visibility, id);
  CREATE INDEX IF NOT EXISTS idx_events_team ON events (visibility, night);
  CREATE INDEX IF NOT EXISTS idx_thefts_victim ON thefts (victim, night);
  `
};

/* ------------------------------------------------------------------ */
/* SQLite (local development, zero configuration)                      */
/* ------------------------------------------------------------------ */

function createSqliteDriver() {
  const { DatabaseSync } = require('node:sqlite');
  const dbPath =
    config.server.dbPath || path.join(__dirname, '..', 'data', 'game.db');

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  // All work is serialised through one queue. That keeps a transaction from
  // being interleaved with another request's statements and avoids
  // "cannot start a transaction within a transaction" on the single connection.
  const inTx = new AsyncLocalStorage();
  let queue = Promise.resolve();

  function serialise(fn) {
    if (inTx.getStore()) return Promise.resolve(fn());
    const next = queue.then(fn, fn);
    queue = next.then(
      () => {},
      () => {}
    );
    return next;
  }

  return {
    async get(sql, params) {
      return serialise(() => db.prepare(sql).get(...normalizeParams(params)));
    },
    async all(sql, params) {
      return serialise(() => db.prepare(sql).all(...normalizeParams(params)));
    },
    async run(sql, params) {
      return serialise(() => db.prepare(sql).run(...normalizeParams(params)));
    },
    async exec(sql) {
      return serialise(() => db.exec(sql));
    },
    async tx(fn) {
      if (inTx.getStore()) return fn();
      return serialise(async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = await inTx.run(true, fn);
          db.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch (_) {
            /* ignore rollback failure */
          }
          throw err;
        }
      });
    },
    async ping() {
      db.prepare('SELECT 1 AS ok').get();
      return true;
    },
    async close() {
      db.close();
    },
    describe() {
      return dbPath;
    }
  };
}

/* ------------------------------------------------------------------ */
/* Postgres (Render + Neon), selected with DATABASE_URL                */
/* ------------------------------------------------------------------ */

function createPostgresDriver() {
  const { Pool } = require('pg');
  const url = config.server.databaseUrl;
  const needsSsl =
    /sslmode=(require|verify-ca|verify-full)/i.test(url) ||
    !/^postgres(ql)?:\/\/[^/]*(localhost|127\.0\.0\.1)/i.test(url);

  const pool = new Pool({
    connectionString: url,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000
  });
  pool.on('error', (err) => {
    console.error('[db] idle Postgres client error:', err.message);
  });

  const inTx = new AsyncLocalStorage();

  function executor() {
    return inTx.getStore() || pool;
  }

  // SQLite-style `?` placeholders are used throughout the server; translate
  // them to Postgres `$1, $2, ...` so the SQL itself stays portable.
  function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${(index += 1)}`);
  }

  async function query(sql, params) {
    return executor().query(toPostgresSql(sql), normalizeParams(params));
  }

  return {
    async get(sql, params) {
      const result = await query(sql, params);
      return result.rows[0];
    },
    async all(sql, params) {
      const result = await query(sql, params);
      return result.rows;
    },
    async run(sql, params) {
      const result = await query(sql, params);
      return { changes: result.rowCount };
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async tx(fn) {
      if (inTx.getStore()) return fn();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await inTx.run(client, fn);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (_) {
          /* ignore rollback failure */
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async ping() {
      await pool.query('SELECT 1');
      return true;
    },
    async close() {
      await pool.end();
    },
    describe() {
      return 'PostgreSQL (DATABASE_URL)';
    }
  };
}

const driver = isPostgres ? createPostgresDriver() : createSqliteDriver();

module.exports = {
  isPostgres,
  schema: isPostgres ? SCHEMA.postgres : SCHEMA.sqlite,
  get: driver.get,
  all: driver.all,
  run: driver.run,
  exec: driver.exec,
  tx: driver.tx,
  ping: driver.ping,
  close: driver.close,
  describe: driver.describe
};
