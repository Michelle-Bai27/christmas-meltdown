'use strict';

const config = require('./config');
const {
  getGame,
  getTeams,
  getTeam,
  getTeamBySession,
  getSession
} = require('./db');
const store = require('./store');
const { meltingStatus } = require('./game');
const { normalizeDecorations } = require('./cosmetics');

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function startedAtText(iso) {
  return iso || null;
}

async function publicEvents(limit = config.server.eventFeedLimit) {
  const rows = await store.all(
    "SELECT id, night, type, message, created_at FROM events WHERE visibility = 'public' ORDER BY id DESC LIMIT ?",
    [limit]
  );
  return rows.map((row) => ({
    id: row.id,
    night: row.night,
    type: row.type,
    message: row.message,
    createdAt: row.created_at
  }));
}

async function teamEvents(teamId, limit = 60) {
  const rows = await store.all(
    'SELECT id, night, type, message, created_at FROM events WHERE visibility = ? ORDER BY id DESC LIMIT ?',
    [teamId, limit]
  );
  return rows.map((row) => ({
    id: row.id,
    night: row.night,
    type: row.type,
    message: row.message,
    createdAt: row.created_at
  }));
}

function publicSummary(summary) {
  if (!summary || typeof summary !== 'object') return summary || null;
  return {
    night: summary.night,
    weatherKey: summary.weatherKey,
    weather: summary.weather,
    teams: summary.teams
  };
}

async function latestRound() {
  const row = await store.get('SELECT * FROM rounds ORDER BY night DESC LIMIT 1');
  if (!row) return null;
  const summary = parseJson(row.summary, null);
  return {
    night: row.night,
    weatherKey: row.weather_key,
    summary: publicSummary(summary),
    resolvedAt: row.resolved_at
  };
}

async function roundHistory(limit = 12) {
  const rows = await store.all(
    'SELECT * FROM rounds ORDER BY night DESC LIMIT ?',
    [limit]
  );
  return rows.map((row) => ({
    night: row.night,
    weatherKey: row.weather_key,
    summary: publicSummary(parseJson(row.summary, null)),
    resolvedAt: row.resolved_at
  }));
}

async function publicWeather() {
  const round = await latestRound();
  if (!round) return null;
  const type = config.weather.types[round.weatherKey];
  return {
    key: round.weatherKey,
    night: round.night,
    label: type ? type.label : round.weatherKey,
    icon: type ? type.icon : '🌨️',
    blurb: type ? type.blurb : ''
  };
}

function gamePhaseLabel(game) {
  switch (game.phase) {
    case 'lobby':
      return 'Lobby';
    case 'submitting':
      return `Night ${game.round} · Orders open`;
    case 'closed':
      return `Night ${game.round} · Orders locked`;
    case 'reveal':
      return `Night ${game.round} · Results revealed`;
    case 'ended':
      return game.winner === 'draw' ? 'Game over · Draw' : 'Game over';
    default:
      return game.phase;
  }
}

async function getPublicState() {
  const game = await getGame();
  const teams = await getTeams();
  const aliveCount = teams.filter((team) => team.alive).length;
  return {
    phase: game.phase,
    phaseLabel: gamePhaseLabel(game),
    round: game.round,
    started: Boolean(game.started),
    winner: game.winner || null,
    aliveCount,
    maxSnow: config.game.maxSnow,
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      color: team.color,
      accent: team.accent,
      snow: team.snow,
      alive: Boolean(team.alive),
      claimed: Boolean(team.session_id)
    })),
    weather: await publicWeather(),
    lastRound: await latestRound(),
    history: await roundHistory(),
    events: await publicEvents()
  };
}

async function getSessionInfo(sessionId) {
  const session = await getSession(sessionId);
  if (!session) return { role: 'guest', teamId: null };
  const team = await getTeamBySession(session.id);
  return {
    role: session.role,
    teamId: team ? team.id : null,
    teamName: team ? team.name : null,
    teamColor: team ? team.color : null
  };
}

async function getSubmission(teamId, night) {
  if (!night) return null;
  const row = await store.get(
    'SELECT payload, submitted_at FROM actions WHERE night = ? AND team_id = ?',
    [night, teamId]
  );
  if (!row) return null;
  return {
    actions: parseJson(row.payload, []),
    submittedAt: row.submitted_at
  };
}

async function getTheftNotifications(teamId, game) {
  const rows = await store.all(
    `SELECT t.id, t.night, t.amount, t.requested, t.thief, t.created_at,
            a.accused, a.correct, a.transferred, a.created_at AS accused_at
     FROM thefts t
     LEFT JOIN accusations a ON a.theft_id = t.id
     WHERE t.victim = ?
     ORDER BY t.id DESC
     LIMIT 8`,
    [teamId]
  );

  const notifications = [];
  for (const row of rows) {
    const resolved = row.accused != null;
    const canAccuse =
      !resolved && game.phase === 'reveal' && row.night === game.round;
    const notification = {
      id: row.id,
      night: row.night,
      amount: row.amount,
      createdAt: row.created_at,
      resolved,
      canAccuse,
      windowClosed: !resolved && !canAccuse,
      accusedName: null,
      correct: null,
      transferred: null,
      thiefName: null
    };
    if (resolved) {
      const accused = await getTeam(row.accused);
      notification.accusedName = accused ? accused.name : null;
      notification.correct = Boolean(row.correct);
      notification.transferred = row.transferred;
      if (row.correct) {
        const thief = await getTeam(row.thief);
        notification.thiefName = thief ? thief.name : null;
      }
    }
    notifications.push(notification);
  }
  return notifications;
}

async function getProposals(teamId, game) {
  if (!game.round) return { incoming: [], outgoing: [] };
  const rows = await store.all(
    'SELECT * FROM proposals WHERE night = ? AND (from_team = ? OR to_team = ?) ORDER BY id ASC',
    [game.round, teamId, teamId]
  );

  const incoming = [];
  const outgoing = [];
  for (const row of rows) {
    const from = await getTeam(row.from_team);
    const to = await getTeam(row.to_team);
    const item = {
      id: row.id,
      night: row.night,
      status: row.status,
      fromTeam: row.from_team,
      fromName: from ? from.name : row.from_team,
      toTeam: row.to_team,
      toName: to ? to.name : row.to_team,
      createdAt: row.created_at,
      canRespond: row.status === 'pending' && game.phase === 'submitting'
    };
    if (row.to_team === teamId) incoming.push(item);
    if (row.from_team === teamId) outgoing.push(item);
  }
  return { incoming, outgoing };
}

async function getShelters(teamId) {
  const rows = await store.all(
    'SELECT * FROM shelters WHERE team_a = ? OR team_b = ? ORDER BY id ASC',
    [teamId, teamId]
  );
  const shelters = [];
  for (const row of rows) {
    const otherId = row.team_a === teamId ? row.team_b : row.team_a;
    const other = await getTeam(otherId);
    shelters.push({
      id: row.id,
      otherTeamId: otherId,
      otherTeamName: other ? other.name : otherId,
      otherTeamColor: other ? other.color : '#9bb',
      nightsRemaining: row.nights_remaining,
      createdNight: row.created_night
    });
  }
  return shelters;
}

async function getStealTargets(team, game) {
  const teams = await getTeams();
  return teams
    .filter((candidate) => candidate.id !== team.id)
    .map((candidate) => {
      const cooldown = config.actions.steal.repeatTargetCooldownNights;
      const blockedByRepeat =
        team.last_theft_target === candidate.id &&
        Number(team.last_theft_night) > 0 &&
        game.round - Number(team.last_theft_night) <= cooldown;
      const maxByHalf = Math.floor(
        candidate.snow * config.actions.steal.maxTargetFraction
      );
      const maxAmount = Math.max(
        0,
        Math.min(config.actions.steal.maxAmount, maxByHalf)
      );
      let blockedReason = null;
      if (!candidate.alive || candidate.snow <= 0) {
        blockedReason = 'Eliminated';
      } else if (blockedByRepeat) {
        blockedReason = 'Stole from them last night';
      } else if (maxAmount < config.actions.steal.minAmount) {
        blockedReason = 'Too little snow';
      }
      return {
        id: candidate.id,
        name: candidate.name,
        color: candidate.color,
        snow: candidate.snow,
        alive: Boolean(candidate.alive),
        maxAmount,
        blocked: Boolean(blockedReason),
        blockedReason
      };
    });
}

function weatherEffectText(weather) {
  if (!weather) return 'No extra effect';
  const parts = [];
  if (weather.snowLoss) parts.push(`−${weather.snowLoss} snow`);
  if (weather.snowGain) parts.push(`+${weather.snowGain} snow`);
  if (weather.energyLoss) parts.push(`−${weather.energyLoss} energy`);
  return parts.length ? parts.join(' · ') : 'No extra effect';
}

/**
 * The most recent resolved night, prepared for one team only.
 * Includes before/after energy and team-specific theft, shelter,
 * accusation and elimination details.
 */
async function getLastNightResult(teamId, game) {
  const row = await store.get('SELECT * FROM rounds WHERE night = ?', [
    game.round
  ]);
  if (!row) return null;
  const summary = parseJson(row.summary, null);
  const result = summary && summary.results ? summary.results[teamId] : null;
  if (!result) return null;

  const weatherType = config.weather.types[row.weather_key] || {};
  const weather = summary.weather || {};

  const theftRows = await store.all(
    'SELECT * FROM thefts WHERE night = ? AND (victim = ? OR thief = ?) ORDER BY id ASC',
    [row.night, teamId, teamId]
  );
  const thefts = [];
  for (const theft of theftRows) {
    if (theft.victim === teamId) {
      thefts.push({
        role: 'victim',
        amount: theft.amount,
        requested: theft.requested,
        otherTeamId: null,
        otherTeamName: null
      });
    } else {
      const victim = await getTeam(theft.victim);
      thefts.push({
        role: 'thief',
        amount: theft.amount,
        requested: theft.requested,
        otherTeamId: theft.victim,
        otherTeamName: victim ? victim.name : theft.victim
      });
    }
  }

  const proposalRows = await store.all(
    "SELECT * FROM proposals WHERE night = ? AND (from_team = ? OR to_team = ?) AND status IN ('built', 'failed') ORDER BY id ASC",
    [row.night, teamId, teamId]
  );
  const shelters = [];
  for (const proposal of proposalRows) {
    const otherId =
      proposal.from_team === teamId ? proposal.to_team : proposal.from_team;
    const other = await getTeam(otherId);
    shelters.push({
      status: proposal.status,
      otherTeamId: otherId,
      otherTeamName: other ? other.name : otherId
    });
  }

  const accusationRows = await store.all(
    'SELECT * FROM accusations WHERE night = ? AND (accuser = ? OR accused = ?) ORDER BY id ASC',
    [row.night, teamId, teamId]
  );
  const accusations = [];
  for (const accusation of accusationRows) {
    const accuser = await getTeam(accusation.accuser);
    const accused = await getTeam(accusation.accused);
    accusations.push({
      role: accusation.accuser === teamId ? 'accuser' : 'accused',
      accuserId: accusation.accuser,
      accuserName: accuser ? accuser.name : accusation.accuser,
      accusedId: accusation.accused,
      accusedName: accused ? accused.name : accusation.accused,
      correct: Boolean(accusation.correct),
      transferred: accusation.transferred
    });
  }

  const eliminations = [];
  for (const [id, value] of Object.entries(summary.results || {})) {
    if (!(value.before.alive && !value.after.alive)) continue;
    const team = await getTeam(id);
    eliminations.push({ id, name: team ? team.name : id, self: id === teamId });
  }

  return {
    resolvedAt: row.resolved_at,
    night: row.night,
    weather: {
      key: row.weather_key,
      label: weatherType.label || row.weather_key,
      icon: weatherType.icon || '🌨️',
      blurb: weatherType.blurb || '',
      effect: weatherEffectText(weather)
    },
    before: result.before,
    after: result.after,
    snowDelta: result.after.snow - result.before.snow,
    energyDelta: result.after.energy - result.before.energy,
    meltLoss: result.meltLoss || 0,
    eliminated: Boolean(result.before.alive && !result.after.alive),
    thefts,
    shelters,
    accusations,
    eliminations
  };
}

async function getPrivateState(teamId) {
  const game = await getGame();
  const team = await getTeam(teamId);
  if (!team) return null;

  const canAct = Boolean(team.alive) && game.phase === 'submitting';
  const cooperationCost = {
    snow: config.cooperation.snowCost,
    energy: config.cooperation.energyCost,
    nights: config.cooperation.durationNights
  };

  return {
    team: {
      id: team.id,
      name: team.name,
      color: team.color,
      accent: team.accent,
      snow: team.snow,
      energy: team.energy,
      alive: Boolean(team.alive),
      hasUmbrella: Boolean(team.has_umbrella),
      hasIgloo: Boolean(team.has_igloo),
      decorations: normalizeDecorations(team.decorations),
      lastTheftTarget: team.last_theft_target,
      lastTheftNight: team.last_theft_night
    },
    phase: game.phase,
    round: game.round,
    canAct,
    meltingStatus: meltingStatus(team.energy),
    submission: await getSubmission(team.id, game.round),
    thefts: await getTheftNotifications(team.id, game),
    proposals: await getProposals(team.id, game),
    shelters: await getShelters(team.id),
    stealTargets: await getStealTargets(team, game),
    cooperationCost,
    canAffordCooperation:
      team.snow >= cooperationCost.snow && team.energy >= cooperationCost.energy,
    lastResult: await getLastNightResult(team.id, game),
    events: await teamEvents(team.id)
  };
}

async function getHostState() {
  const game = await getGame();
  const teams = await getTeams();
  const submissions = new Map();
  if (game.round) {
    const rows = await store.all(
      'SELECT team_id, submitted_at FROM actions WHERE night = ?',
      [game.round]
    );
    for (const row of rows) {
      submissions.set(row.team_id, row.submitted_at);
    }
  }

  const sessionRows = await store.all(
    "SELECT id, role, created_at, last_seen FROM sessions WHERE role = 'player' ORDER BY last_seen DESC LIMIT 24"
  );
  const teamBySession = new Map();
  for (const team of teams) {
    if (team.session_id) teamBySession.set(team.session_id, team.id);
  }

  const pendingTeams = teams
    .filter(
      (team) =>
        team.alive &&
        team.session_id &&
        !submissions.has(team.id) &&
        (game.phase === 'submitting' || game.phase === 'closed')
    )
    .map((team) => ({ id: team.id, name: team.name }));

  return {
    ...(await getPublicState()),
    teams: teams.map((team) => ({
      id: team.id,
      name: team.name,
      color: team.color,
      accent: team.accent,
      snow: team.snow,
      alive: Boolean(team.alive),
      claimed: Boolean(team.session_id),
      hasSubmission: submissions.has(team.id),
      submittedAt: startedAtText(submissions.get(team.id))
    })),
    pendingTeams,
    allAliveSubmitted: pendingTeams.length === 0,
    sessions: sessionRows.map((row) => ({
      ref: row.id.slice(0, 8),
      role: row.role,
      teamId: teamBySession.get(row.id) || null,
      lastSeen: row.last_seen,
      createdAt: row.created_at
    }))
  };
}

module.exports = {
  getPublicState,
  getPrivateState,
  getHostState,
  getSessionInfo
};
