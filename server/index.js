'use strict';

const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const os = require('node:os');
const express = require('express');
const { Server } = require('socket.io');

const config = require('./config');
const {
  dbPath,
  isPostgres,
  init: initDb,
  tx,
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
  close: closeDb
} = require('./db');
const store = require('./store');
const {
  GameError,
  pickWeather,
  validateActions,
  resolveNight
} = require('./game');
const state = require('./state');
const { normalizeDecorations } = require('./cosmetics');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  serveClient: true,
  cors: { origin: false }
});

app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

/* ------------------------------------------------------------------ */
/* Health check (Render)                                               */
/* ------------------------------------------------------------------ */

// Registered before the session middleware so Render's periodic checks do not
// create a database session row every time.
app.get(
  '/healthz',
  route(async (req, res) => {
    try {
      await ping();
      res.json({ ok: true, database: isPostgres ? 'postgres' : 'sqlite' });
    } catch (err) {
      console.error('[health] database check failed:', err.message);
      res.status(503).json({ ok: false, database: 'unavailable' });
    }
  })
);

/* ------------------------------------------------------------------ */
/* Sessions                                                            */
/* ------------------------------------------------------------------ */

const COOKIE_NAME = config.session.cookieName;

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch (_) {
      out[key] = value;
    }
  }
  return out;
}

async function createSession() {
  const id = crypto.randomBytes(24).toString('hex');
  const now = nowIso();
  await store.run(
    "INSERT INTO sessions (id, role, created_at, last_seen) VALUES (?, 'player', ?, ?)",
    [id, now, now]
  );
  return id;
}

async function touchSession(session) {
  const now = nowIso();
  const last = new Date(session.last_seen).getTime();
  if (!Number.isFinite(last) || Date.now() - last > 60_000) {
    await store.run('UPDATE sessions SET last_seen = ? WHERE id = ?', [
      now,
      session.id
    ]);
  }
}

app.use(async (req, res, next) => {
  try {
    const cookies = parseCookies(req.headers.cookie);
    let sessionId = cookies[COOKIE_NAME];
    let session = sessionId ? await getSession(sessionId) : null;

    if (!session) {
      sessionId = await createSession();
      session = await getSession(sessionId);
      res.cookie(COOKIE_NAME, sessionId, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: config.session.maxAgeDays * 24 * 60 * 60 * 1000,
        path: '/'
      });
    } else {
      await touchSession(session);
    }

    req.sessionId = sessionId;
    req.sessionRow = session;
    next();
  } catch (err) {
    next(err);
  }
});

app.use(express.static(path.join(__dirname, '..', 'public')));

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function route(handler) {
  return (req, res) => {
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((err) => {
        const status = err instanceof GameError ? err.status : 500;
        const payload = {
          error:
            status === 500
              ? 'Something went wrong on the server.'
              : err.message
        };
        if (err.data) Object.assign(payload, err.data);
        if (status === 500) {
          console.error('[server error]', err);
        }
        if (!res.headersSent) res.status(status).json(payload);
      });
  };
}

async function requireTeam(req) {
  const team = await getTeamBySession(req.sessionId);
  if (!team) {
    throw new GameError('Choose a team before continuing.', 403);
  }
  return team;
}

async function requireHost(req) {
  const session = await getSession(req.sessionId);
  if (!session || session.role !== 'host') {
    throw new GameError('Host access required.', 403);
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function isLoopbackBind(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function lanUrls() {
  if (isLoopbackBind(config.server.bindHost)) return [];
  const urls = [];
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      const family = typeof entry.family === 'string' ? entry.family : '';
      if (family !== 'IPv4' || entry.internal) continue;
      if (entry.address.startsWith('169.254.')) continue;
      urls.push(`http://${entry.address}:${config.server.port}`);
    }
  }
  return [...new Set(urls)];
}

function serverInfo() {
  return {
    port: config.server.port,
    bindHost: config.server.bindHost,
    localUrl: `http://localhost:${config.server.port}`,
    lanUrls: lanUrls(),
    publicUrl: config.server.publicUrl
  };
}

async function broadcast() {
  try {
    const publicState = await state.getPublicState();
    io.emit('state', publicState);
    for (const socket of io.of('/').sockets.values()) {
      const sessionId = socket.data.sessionId;
      if (!sessionId) continue;
      const session = await getSession(sessionId);
      if (!session) continue;
      const team = await getTeamBySession(sessionId);
      if (team) {
        socket.emit('team-state', await state.getPrivateState(team.id));
      } else {
        socket.emit('team-state', null);
      }
      if (session.role === 'host') {
        socket.emit('host-state', await state.getHostState());
      }
    }
  } catch (err) {
    console.error('[broadcast error]', err);
  }
}

async function emitPersonal(socket) {
  socket.emit('state', await state.getPublicState());
  const sessionId = socket.data.sessionId;
  if (!sessionId) return;
  const session = await getSession(sessionId);
  if (!session) return;
  const team = await getTeamBySession(sessionId);
  if (team) socket.emit('team-state', await state.getPrivateState(team.id));
  else socket.emit('team-state', null);
  if (session.role === 'host') {
    socket.emit('host-state', await state.getHostState());
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

app.get(
  '/api/config',
  route((req, res) => {
    res.json({
      game: {
        actionsPerNight: config.game.actionsPerNight,
        startingSnow: config.game.startingSnow,
        startingEnergy: config.game.startingEnergy,
        maxSnow: config.game.maxSnow,
        maxEnergy: config.game.maxEnergy,
        teamOrder: config.game.teamOrder
      },
      collect: config.actions.collect,
      umbrella: config.actions.umbrella,
      igloo: config.actions.igloo,
      steal: config.actions.steal,
      rest: config.actions.rest,
      cooperation: config.cooperation,
      decorations: config.decorations,
      meltingStatuses: config.melting.statuses,
      weather: Object.fromEntries(
        Object.entries(config.weather.types).map(([key, value]) => [
          key,
          {
            label: value.label,
            icon: value.icon,
            blurb: value.blurb
          }
        ])
      )
    });
  })
);

app.get(
  '/api/state',
  route(async (req, res) => {
    res.json(await state.getPublicState());
  })
);

app.get(
  '/api/server-info',
  route((req, res) => {
    res.json(serverInfo());
  })
);

app.get(
  '/api/me',
  route(async (req, res) => {
    res.json(await state.getSessionInfo(req.sessionId));
  })
);

app.get(
  '/api/team/state',
  route(async (req, res) => {
    const team = await requireTeam(req);
    res.json(await state.getPrivateState(team.id));
  })
);

app.post(
  '/api/teams/:teamId/claim',
  route(async (req, res) => {
    const session = await getSession(req.sessionId);
    if (!session || session.role === 'host') {
      throw new GameError(
        'Host sessions cannot claim a team. Use a separate browser session.',
        403
      );
    }
    const teamId = String(req.params.teamId || '').toUpperCase();
    const target = await getTeam(teamId);
    if (!target) throw new GameError('That team does not exist.', 404);

    const claimed = await tx(async () => {
      const existing = await getTeamBySession(req.sessionId);
      if (existing) {
        if (existing.id === teamId) return existing;
        throw new GameError(
          `This browser session already controls ${existing.name}. Ask the host to release it first.`,
          409
        );
      }
      const fresh = await getTeam(teamId);
      if (fresh.session_id) {
        throw new GameError(`${fresh.name} has already been claimed.`, 409);
      }
      await store.run(
        'UPDATE teams SET session_id = ? WHERE id = ? AND session_id IS NULL',
        [req.sessionId, teamId]
      );
      return getTeam(teamId);
    });

    await broadcast();
    res.json({
      ok: true,
      teamId: claimed.id,
      me: await state.getSessionInfo(req.sessionId)
    });
  })
);

app.post(
  '/api/team/decorations',
  route(async (req, res) => {
    const team = await requireTeam(req);
    const decorations = normalizeDecorations(req.body && req.body.decorations);
    await store.run('UPDATE teams SET decorations = ? WHERE id = ?', [
      JSON.stringify(decorations),
      team.id
    ]);
    await broadcast();
    res.json({ ok: true, decorations });
  })
);

app.post(
  '/api/team/submit',
  route(async (req, res) => {
    const game = await getGame();
    if (game.phase !== 'submitting') {
      throw new GameError('Action submissions are not open right now.', 409);
    }
    const team = await requireTeam(req);
    if (!team.alive) {
      throw new GameError('Your snowman has melted and cannot act.', 409);
    }
    const teams = await getTeams();
    const teamsById = new Map(teams.map((item) => [item.id, item]));
    const actions = validateActions(req.body && req.body.actions, {
      team,
      teamsById,
      cfg: config,
      night: game.round
    });

    await tx(async () => {
      const existing = await store.get(
        'SELECT id FROM actions WHERE night = ? AND team_id = ?',
        [game.round, team.id]
      );
      if (existing) {
        await store.run(
          'UPDATE actions SET payload = ?, submitted_at = ? WHERE id = ?',
          [JSON.stringify(actions), nowIso(), existing.id]
        );
      } else {
        await store.run(
          'INSERT INTO actions (night, team_id, payload, submitted_at) VALUES (?, ?, ?, ?)',
          [game.round, team.id, JSON.stringify(actions), nowIso()]
        );
      }
    });

    await broadcast();
    res.json({ ok: true, actions });
  })
);

/* ------------------------------------------------------------------ */
/* Cooperation                                                         */
/* ------------------------------------------------------------------ */

app.post(
  '/api/cooperation/propose',
  route(async (req, res) => {
    const game = await getGame();
    if (game.phase !== 'submitting') {
      throw new GameError('Cooperation proposals are only possible while orders are open.', 409);
    }
    const team = await requireTeam(req);
    if (!team.alive) throw new GameError('Eliminated teams cannot cooperate.', 409);
    const targetId = String((req.body && req.body.to) || '').toUpperCase();
    const target = await getTeam(targetId);
    if (!target) throw new GameError('Choose a valid team.', 404);
    if (target.id === team.id) throw new GameError('You cannot cooperate with yourself.');
    if (!target.alive) throw new GameError(`${target.name} has been eliminated.`);

    const cost = config.cooperation;
    if (team.snow < cost.snowCost || team.energy < cost.energyCost) {
      throw new GameError(
        `A shared shelter costs ${cost.snowCost} snow and ${cost.energyCost} energy per team.`
      );
    }
    if (target.snow < cost.snowCost || target.energy < cost.energyCost) {
      throw new GameError(`${target.name} cannot currently afford a shared shelter.`);
    }
    const existing = await store.get(
      'SELECT * FROM proposals WHERE night = ? AND from_team = ? AND to_team = ?',
      [game.round, team.id, target.id]
    );
    if (existing) {
      throw new GameError('You have already sent a proposal to that team tonight.', 409);
    }

    await tx(async () => {
      await store.run(
        "INSERT INTO proposals (night, from_team, to_team, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)",
        [game.round, team.id, target.id, nowIso(), nowIso()]
      );
      await addEvent({
        night: game.round,
        visibility: target.id,
        type: 'cooperation',
        message: `${team.name} has proposed a shared shelter for this night.`
      });
    });

    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/cooperation/:id/respond',
  route(async (req, res) => {
    const game = await getGame();
    if (game.phase !== 'submitting') {
      throw new GameError('Cooperation proposals can only be answered while orders are open.', 409);
    }
    const team = await requireTeam(req);
    if (!team.alive) throw new GameError('Eliminated teams cannot cooperate.', 409);
    const proposal = await store.get('SELECT * FROM proposals WHERE id = ?', [
      Number(req.params.id)
    ]);
    if (!proposal || proposal.night !== game.round) {
      throw new GameError('That proposal is no longer available.', 404);
    }
    if (proposal.to_team !== team.id) {
      throw new GameError('That proposal was not sent to your team.', 403);
    }
    if (proposal.status !== 'pending') {
      throw new GameError('That proposal has already been answered.', 409);
    }
    const accept = Boolean(req.body && req.body.accept);
    const proposer = await getTeam(proposal.from_team);
    if (accept) {
      const cost = config.cooperation;
      if (team.snow < cost.snowCost || team.energy < cost.energyCost) {
        throw new GameError(
          `You need ${cost.snowCost} snow and ${cost.energyCost} energy to join a shared shelter.`
        );
      }
      if (
        !proposer ||
        !proposer.alive ||
        proposer.snow < cost.snowCost ||
        proposer.energy < cost.energyCost
      ) {
        throw new GameError('The other team can no longer afford the shared shelter.');
      }
    }

    await tx(async () => {
      await store.run(
        'UPDATE proposals SET status = ?, updated_at = ? WHERE id = ?',
        [accept ? 'accepted' : 'rejected', nowIso(), proposal.id]
      );
      const message = accept
        ? `${team.name} accepted your shared shelter proposal. It will be built when the night resolves if both teams can pay.`
        : `${team.name} declined your shared shelter proposal.`;
      await addEvent({
        night: game.round,
        visibility: proposal.from_team,
        type: 'cooperation',
        message
      });
      if (accept) {
        await addEvent({
          night: game.round,
          visibility: team.id,
          type: 'cooperation',
          message: `You accepted ${proposer ? proposer.name : 'the other team'}'s shared shelter proposal.`
        });
      }
    });

    await broadcast();
    res.json({ ok: true, status: accept ? 'accepted' : 'rejected' });
  })
);

/* ------------------------------------------------------------------ */
/* Accusations                                                         */
/* ------------------------------------------------------------------ */

app.post(
  '/api/thefts/:id/accuse',
  route(async (req, res) => {
    const game = await getGame();
    if (game.phase !== 'reveal') {
      throw new GameError('Accusations can only be made while the results are being shown.', 409);
    }
    const team = await requireTeam(req);
    const theft = await store.get('SELECT * FROM thefts WHERE id = ?', [
      Number(req.params.id)
    ]);
    if (!theft || theft.night !== game.round) {
      throw new GameError('That theft can no longer be accused.', 404);
    }
    if (theft.victim !== team.id) {
      throw new GameError('Only the victim of a theft can accuse a team.', 403);
    }
    const already = await store.get(
      'SELECT id FROM accusations WHERE theft_id = ?',
      [theft.id]
    );
    if (already) throw new GameError('You have already accused someone for this theft.', 409);

    const accusedId = String((req.body && req.body.teamId) || '').toUpperCase();
    const accused = await getTeam(accusedId);
    if (!accused) throw new GameError('Choose a valid team to accuse.', 404);
    if (accused.id === team.id) throw new GameError('You cannot accuse your own team.');

    await tx(async () => {
      const fresh = await getGame();
      if (fresh.phase !== 'reveal' || fresh.round !== game.round) {
        throw new GameError('The accusation window has closed.', 409);
      }
      const double = await store.get(
        'SELECT id FROM accusations WHERE theft_id = ?',
        [theft.id]
      );
      if (double) throw new GameError('You have already accused someone for this theft.', 409);

      const correct = theft.thief === accused.id;
      const penalty = correct ? theft.amount * config.theft.penaltyMultiplier : 0;
      let transferred = 0;

      if (correct) {
        const thief = await getTeam(theft.thief);
        const victim = await getTeam(theft.victim);
        transferred = Math.min(penalty, thief.snow);
        const room = config.game.maxSnow - victim.snow;
        const received = Math.min(transferred, Math.max(0, room));
        await store.run('UPDATE teams SET snow = ? WHERE id = ?', [
          thief.snow - transferred,
          thief.id
        ]);
        await store.run('UPDATE teams SET snow = ? WHERE id = ?', [
          victim.snow + received,
          victim.id
        ]);
        if (thief.snow - transferred <= 0) {
          await store.run('UPDATE teams SET snow = 0, alive = 0 WHERE id = ?', [
            thief.id
          ]);
        }
      }

      await store.run(
        'INSERT INTO accusations (theft_id, night, accuser, accused, correct, penalty, transferred, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [
          theft.id,
          theft.night,
          team.id,
          accused.id,
          correct ? 1 : 0,
          penalty,
          transferred,
          nowIso()
        ]
      );

      if (correct) {
        await addEvent({
          night: game.round,
          visibility: 'public',
          type: 'accusation',
          message: `${team.name} correctly accused ${accused.name}. ${accused.name} returned ${transferred} snow.`
        });
        await addEvent({
          night: game.round,
          visibility: team.id,
          type: 'accusation',
          message: `You correctly accused ${accused.name} and recovered ${transferred} snow.`
        });
        if ((await getTeam(theft.thief)).snow <= 0) {
          await addEvent({
            night: game.round,
            visibility: 'public',
            type: 'elimination',
            message: `${accused.name}'s snowman has melted away.`
          });
        }
      } else {
        await addEvent({
          night: game.round,
          visibility: 'public',
          type: 'accusation',
          message: `${team.name} accused ${accused.name} — incorrect. No compensation was awarded.`
        });
        await addEvent({
          night: game.round,
          visibility: team.id,
          type: 'accusation',
          message: `Your accusation against ${accused.name} was incorrect. No compensation was awarded.`
        });
      }

      const alive = (await getTeams()).filter((item) => item.alive);
      if (alive.length <= 1) {
        await store.run(
          'UPDATE game SET phase = ?, winner = ?, updated_at = ? WHERE id = 1',
          ['ended', alive.length === 1 ? alive[0].id : 'draw', nowIso()]
        );
      }
    });

    await broadcast();
    res.json({ ok: true });
  })
);

/* ------------------------------------------------------------------ */
/* Host API                                                            */
/* ------------------------------------------------------------------ */

app.post(
  '/api/host/login',
  route(async (req, res) => {
    const password = String((req.body && req.body.password) || '');
    if (!safeEqual(password, config.server.hostPassword)) {
      throw new GameError('Incorrect host password.', 401);
    }
    await tx(async () => {
      await store.run('UPDATE teams SET session_id = NULL WHERE session_id = ?', [
        req.sessionId
      ]);
      await store.run(
        "UPDATE sessions SET role = 'host', last_seen = ? WHERE id = ?",
        [nowIso(), req.sessionId]
      );
    });
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/logout',
  route(async (req, res) => {
    await store.run("UPDATE sessions SET role = 'player' WHERE id = ?", [
      req.sessionId
    ]);
    await broadcast();
    res.json({ ok: true });
  })
);

app.get(
  '/api/host/state',
  route(async (req, res) => {
    await requireHost(req);
    res.json(await state.getHostState());
  })
);

app.post(
  '/api/host/start',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase !== 'lobby') {
      throw new GameError('The game has already started. Reset it first.', 409);
    }
    await startGame();
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/open',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase !== 'closed') {
      throw new GameError('Orders can only be reopened after they have been closed.', 409);
    }
    await store.run('UPDATE game SET phase = ?, updated_at = ? WHERE id = 1', [
      'submitting',
      nowIso()
    ]);
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/close',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase !== 'submitting') {
      throw new GameError('Orders are not currently open.', 409);
    }
    await store.run('UPDATE game SET phase = ?, updated_at = ? WHERE id = 1', [
      'closed',
      nowIso()
    ]);
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/resolve',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase !== 'closed') {
      throw new GameError('Close orders before resolving the night.', 409);
    }

    const submissions = {};
    const submissionRows = await store.all(
      'SELECT team_id, payload FROM actions WHERE night = ?',
      [game.round]
    );
    for (const row of submissionRows) {
      try {
        submissions[row.team_id] = JSON.parse(row.payload);
      } catch (_) {
        submissions[row.team_id] = [];
      }
    }

    const teams = await getTeams();
    const pending = teams
      .filter(
        (team) =>
          team.alive &&
          team.session_id &&
          !Object.prototype.hasOwnProperty.call(submissions, team.id)
      )
      .map((team) => ({ id: team.id, name: team.name }));
    if (pending.length) {
      const error = new GameError(
        `Waiting for orders from: ${pending.map((team) => team.name).join(', ')}.`,
        409
      );
      error.data = { pending };
      throw error;
    }

    const acceptedProposals = await store.all(
      "SELECT * FROM proposals WHERE night = ? AND status = 'accepted'",
      [game.round]
    );
    const activeShelters = await store.all('SELECT * FROM shelters');
    const weatherKey = pickWeather(Math.random, config);

    const result = resolveNight({
      teams,
      submissions,
      acceptedProposals,
      activeShelters,
      weatherKey,
      night: game.round,
      cfg: config
    });

    await tx(async () => {
      const fresh = await getGame();
      if (fresh.phase !== 'closed' || fresh.round !== game.round) {
        throw new GameError('This night has already been resolved.', 409);
      }

      for (const team of result.teams) {
        await store.run(
          `UPDATE teams SET
            snow = ?, energy = ?, alive = ?, has_umbrella = ?, has_igloo = ?,
            last_theft_target = ?, last_theft_night = ?
          WHERE id = ?`,
          [
            team.snow,
            team.energy,
            team.alive ? 1 : 0,
            team.has_umbrella ? 1 : 0,
            team.has_igloo ? 1 : 0,
            team.last_theft_target || null,
            team.last_theft_night == null ? null : team.last_theft_night,
            team.id
          ]
        );
      }

      for (const theft of result.thefts) {
        await store.run(
          'INSERT INTO thefts (night, thief, victim, requested, amount, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [
            game.round,
            theft.thief,
            theft.victim,
            theft.requested,
            theft.amount,
            nowIso()
          ]
        );
      }

      await store.run('DELETE FROM shelters');
      for (const shelter of result.shelters) {
        await store.run(
          'INSERT INTO shelters (team_a, team_b, nights_remaining, created_night, created_at) VALUES (?, ?, ?, ?, ?)',
          [
            shelter.team_a,
            shelter.team_b,
            shelter.nights_remaining,
            shelter.created_night,
            nowIso()
          ]
        );
      }

      const builtPairs = new Set(
        result.builtShelters.map((shelter) =>
          [shelter.team_a, shelter.team_b].sort().join(':')
        )
      );
      const proposals = await store.all(
        'SELECT * FROM proposals WHERE night = ?',
        [game.round]
      );
      for (const proposal of proposals) {
        if (proposal.status === 'pending') {
          await store.run(
            "UPDATE proposals SET status = 'expired', updated_at = ? WHERE id = ?",
            [nowIso(), proposal.id]
          );
        } else if (proposal.status === 'accepted') {
          const key = [proposal.from_team, proposal.to_team].sort().join(':');
          const status = builtPairs.has(key) ? 'built' : 'failed';
          await store.run(
            'UPDATE proposals SET status = ?, updated_at = ? WHERE id = ?',
            [status, nowIso(), proposal.id]
          );
        }
      }

      for (const event of result.publicEvents) {
        await addEvent({
          night: game.round,
          visibility: 'public',
          type: event.type,
          message: event.message
        });
      }
      for (const event of result.privateEvents) {
        await addEvent({
          night: game.round,
          visibility: event.teamId,
          type: event.type,
          message: event.message
        });
      }

      await store.run(
        'INSERT INTO rounds (night, weather_key, summary, resolved_at) VALUES (?, ?, ?, ?)',
        [game.round, weatherKey, JSON.stringify(result.summary), nowIso()]
      );

      const alive = result.teams.filter((team) => team.alive);
      if (alive.length <= 1) {
        await store.run(
          'UPDATE game SET phase = ?, winner = ?, updated_at = ? WHERE id = 1',
          ['ended', alive.length === 1 ? alive[0].id : 'draw', nowIso()]
        );
      } else {
        await store.run(
          'UPDATE game SET phase = ?, winner = NULL, updated_at = ? WHERE id = 1',
          ['reveal', nowIso()]
        );
      }
    });

    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/next',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase !== 'reveal') {
      throw new GameError('Results must be revealed before starting the next night.', 409);
    }
    await store.run(
      'UPDATE game SET phase = ?, round = ?, winner = NULL, updated_at = ? WHERE id = 1',
      ['submitting', game.round + 1, nowIso()]
    );
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/end',
  route(async (req, res) => {
    await requireHost(req);
    const game = await getGame();
    if (game.phase === 'ended') throw new GameError('The game has already ended.', 409);
    const requested = String((req.body && req.body.winner) || '').trim();
    let winner = 'draw';
    if (requested && requested !== 'draw') {
      const team = await getTeam(requested.toUpperCase());
      if (!team) throw new GameError('Unknown winner.', 404);
      winner = team.id;
    } else if (!requested) {
      const alive = (await getTeams()).filter((team) => team.alive);
      winner = alive.length === 1 ? alive[0].id : 'draw';
    }
    await store.run('UPDATE game SET phase = ?, winner = ?, updated_at = ? WHERE id = 1', [
      'ended',
      winner,
      nowIso()
    ]);
    await addEvent({
      night: Math.max(1, game.round),
      visibility: 'public',
      type: 'info',
      message: 'The host ended the game.'
    });
    await broadcast();
    res.json({ ok: true, winner });
  })
);

app.post(
  '/api/host/reset',
  route(async (req, res) => {
    await requireHost(req);
    await resetGame({ releaseTeams: false });
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/new',
  route(async (req, res) => {
    await requireHost(req);
    await resetGame({ releaseTeams: true, resetDecorations: true });
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/release',
  route(async (req, res) => {
    await requireHost(req);
    const teamId = String((req.body && req.body.teamId) || '').toUpperCase();
    const team = await getTeam(teamId);
    if (!team) throw new GameError('Unknown team.', 404);
    await tx(async () => {
      await store.run('UPDATE teams SET session_id = NULL WHERE id = ?', [team.id]);
    });
    await broadcast();
    res.json({ ok: true });
  })
);

app.post(
  '/api/host/assign',
  route(async (req, res) => {
    await requireHost(req);
    const ref = String((req.body && req.body.sessionRef) || '').trim();
    const teamId = String((req.body && req.body.teamId) || '').toUpperCase();
    if (!/^[a-f0-9]{4,12}$/i.test(ref)) {
      throw new GameError('Choose a valid player session.');
    }
    const team = await getTeam(teamId);
    if (!team) throw new GameError('Unknown team.', 404);
    const sessions = await store.all(
      "SELECT * FROM sessions WHERE role = 'player'"
    );
    const matches = sessions.filter((session) => session.id.startsWith(ref));
    if (matches.length !== 1) {
      throw new GameError('That player session could not be found. Refresh the list.');
    }
    const session = matches[0];

    await tx(async () => {
      await store.run('UPDATE teams SET session_id = NULL WHERE session_id = ?', [
        session.id
      ]);
      await store.run('UPDATE teams SET session_id = ? WHERE id = ?', [
        session.id,
        team.id
      ]);
    });
    await broadcast();
    res.json({ ok: true });
  })
);

/* ------------------------------------------------------------------ */
/* Sockets                                                             */
/* ------------------------------------------------------------------ */

io.use(async (socket, next) => {
  try {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const session = await getSession(cookies[COOKIE_NAME]);
    if (session) {
      socket.data.sessionId = session.id;
      await store.run('UPDATE sessions SET last_seen = ? WHERE id = ?', [
        nowIso(),
        session.id
      ]);
    }
    next();
  } catch (err) {
    next(err);
  }
});

io.on('connection', (socket) => {
  emitPersonal(socket).catch((err) => {
    console.error('[socket error]', err);
  });
});

/* ------------------------------------------------------------------ */
/* Fallbacks                                                           */
/* ------------------------------------------------------------------ */

app.get('/host', (req, res) => {
  res.redirect('/host.html');
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'Not found.' });
    return;
  }
  res.status(404).sendFile(path.join(__dirname, '..', 'public', '404.html'));
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid request body.' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

/* ------------------------------------------------------------------ */
/* Startup / shutdown                                                  */
/* ------------------------------------------------------------------ */

async function main() {
  await initDb();

  const info = serverInfo();
  server.listen(config.server.port, config.server.bindHost, () => {
    console.log('🎄 The Great Christmas Meltdown');
    console.log(`   Local:    ${info.localUrl}`);
    if (info.lanUrls.length) {
      for (const url of info.lanUrls) {
        console.log(`   Network:  ${url}`);
      }
      console.log('             Share a Network address with devices on the same Wi-Fi/LAN.');
    } else if (isLoopbackBind(config.server.bindHost)) {
      console.log('   Network:  disabled (BIND_HOST is loopback only)');
    }
    if (info.publicUrl) {
      console.log(`   Public:   ${info.publicUrl}`);
    } else {
      console.log('   Internet: run "npm run share" in another terminal for a public HTTPS link.');
    }
    console.log(`   Host:     ${info.localUrl}/host.html`);
    console.log(`   Database: ${dbPath}`);
    console.log(
      `   Host password: ${process.env.HOST_PASSWORD ? '(from HOST_PASSWORD)' : config.server.hostPassword}`
    );
  });
}

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down…`);

  const finish = () => {
    closeDb()
      .catch((err) => console.error('[db] close failed:', err.message))
      .finally(() => process.exit(0));
  };

  try {
    io.close();
  } catch (_) {
    /* already closed */
  }

  server.close(finish);

  // Render gives the process a short grace period; do not hang forever.
  setTimeout(finish, 9000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

main().catch((err) => {
  console.error('[startup] failed to start:', err);
  process.exit(1);
});
