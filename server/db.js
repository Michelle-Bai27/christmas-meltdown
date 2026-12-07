'use strict';

const config = require('./config');
const store = require('./store');

const dbPath = store.describe();

function nowIso() {
  return new Date().toISOString();
}

async function ensureSeed() {
  const now = nowIso();
  const game = await store.get('SELECT * FROM game WHERE id = 1');
  if (!game) {
    await store.run(
      'INSERT INTO game (id, phase, round, started, winner, created_at, updated_at) VALUES (1, ?, 0, 0, NULL, ?, ?)',
      ['lobby', now, now]
    );
  }

  for (const team of config.game.teams) {
    const existing = await store.get('SELECT id FROM teams WHERE id = ?', [
      team.id
    ]);
    if (!existing) {
      await store.run(
        `INSERT INTO teams
          (id, name, color, accent, snow, energy, alive, has_umbrella, has_igloo, session_id, last_theft_target, last_theft_night, decorations)
        VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, NULL, NULL, NULL, '[]')`,
        [
          team.id,
          team.name,
          team.color,
          team.accent,
          config.game.startingSnow,
          config.game.startingEnergy
        ]
      );
    } else {
      await store.run('UPDATE teams SET name = ?, color = ?, accent = ? WHERE id = ?', [
        team.name,
        team.color,
        team.accent,
        team.id
      ]);
    }
  }

  // Keep existing databases inside the current snow cap after a balance change.
  await store.run('UPDATE teams SET snow = ? WHERE snow > ?', [
    config.game.maxSnow,
    config.game.maxSnow
  ]);

  // Host sessions must sign in again after a server restart, so changing
  // HOST_PASSWORD takes effect and old host sessions do not linger.
  await store.run("UPDATE sessions SET role = 'player' WHERE role = 'host'");
}

/**
 * Create the schema (if needed) and make sure the single game row plus the
 * four teams exist. Safe to run on every boot, including after a Render
 * free-tier sleep/wake.
 */
async function init() {
  await store.exec(store.schema);
  await store.tx(() => ensureSeed());
}

function getGame() {
  return store.get('SELECT * FROM game WHERE id = 1');
}

async function getTeams() {
  const teams = await store.all('SELECT * FROM teams');
  const order = config.game.teamOrder;
  return teams.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

function getTeam(id) {
  return store.get('SELECT * FROM teams WHERE id = ?', [id]);
}

function getTeamBySession(sessionId) {
  if (!sessionId) return Promise.resolve(null);
  return store
    .get('SELECT * FROM teams WHERE session_id = ?', [sessionId])
    .then((team) => team || null);
}

function getSession(id) {
  if (!id) return Promise.resolve(null);
  return store
    .get('SELECT * FROM sessions WHERE id = ?', [id])
    .then((session) => session || null);
}

async function resetTeamsInternal({ releaseTeams, resetDecorations }) {
  const now = nowIso();
  for (const team of config.game.teams) {
    await store.run(
      `UPDATE teams SET
        snow = ?, energy = ?, alive = 1,
        has_umbrella = 0, has_igloo = 0,
        last_theft_target = NULL, last_theft_night = NULL,
        session_id = CASE WHEN ? = 1 THEN NULL ELSE session_id END,
        decorations = CASE WHEN ? = 1 THEN '[]' ELSE decorations END
      WHERE id = ?`,
      [
        config.game.startingSnow,
        config.game.startingEnergy,
        releaseTeams ? 1 : 0,
        resetDecorations ? 1 : 0,
        team.id
      ]
    );
  }
  await store.run('DELETE FROM actions');
  await store.run('DELETE FROM accusations');
  await store.run('DELETE FROM thefts');
  await store.run('DELETE FROM proposals');
  await store.run('DELETE FROM shelters');
  await store.run('DELETE FROM events');
  await store.run('DELETE FROM rounds');
  await store.run(
    'UPDATE game SET phase = ?, round = 0, started = 0, winner = NULL, updated_at = ? WHERE id = 1',
    ['lobby', now]
  );
}

function resetGame({ releaseTeams = false, resetDecorations = false } = {}) {
  return store.tx(() =>
    resetTeamsInternal({ releaseTeams, resetDecorations })
  );
}

function startGame() {
  return store.tx(async () => {
    await resetTeamsInternal({ releaseTeams: false, resetDecorations: false });
    const now = nowIso();
    await store.run(
      'UPDATE game SET phase = ?, round = 1, started = 1, winner = NULL, updated_at = ? WHERE id = 1',
      ['submitting', now]
    );
  });
}

function addEvent({ night, visibility = 'public', type = 'info', message }) {
  return store.run(
    'INSERT INTO events (night, visibility, type, message, created_at) VALUES (?, ?, ?, ?, ?)',
    [night, visibility, type, message, nowIso()]
  );
}

function ping() {
  return store.ping();
}

function close() {
  return store.close();
}

module.exports = {
  dbPath,
  isPostgres: store.isPostgres,
  init,
  tx: store.tx,
  nowIso,
  getGame,
  getTeams,
  getTeam,
  getTeamBySession,
  getSession,
  resetGame,
  startGame,
  addEvent,
  ping,
  close
};
