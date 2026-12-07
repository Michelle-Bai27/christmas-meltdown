'use strict';

const config = require('./config');

class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'GameError';
    this.status = status;
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normaliseInt(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : NaN;
}

/** The ordinary melting band for a given energy value. */
function meltingBand(energy, cfg = config) {
  const clamped = clamp(normaliseInt(energy) || 0, 0, cfg.game.maxEnergy);
  for (const band of cfg.melting.bands) {
    if (clamped >= band.minEnergy) return band;
  }
  return cfg.melting.bands[cfg.melting.bands.length - 1];
}

function meltingStatus(energy, cfg = config) {
  return meltingBand(energy, cfg).status;
}

function pickWeather(rng = Math.random, cfg = config) {
  const entries = Object.entries(cfg.weather.probabilities).filter(
    ([key, weight]) => cfg.weather.types[key] && Number(weight) > 0
  );
  const total = entries.reduce((sum, [, weight]) => sum + Number(weight), 0);
  if (!entries.length || total <= 0) {
    const keys = Object.keys(cfg.weather.types);
    return keys[Math.floor(rng() * keys.length) % keys.length];
  }
  let roll = rng() * total;
  for (const [key, weight] of entries) {
    roll -= Number(weight);
    if (roll < 0) return key;
  }
  return entries[entries.length - 1][0];
}

function structureActionCost(type, cfg = config) {
  if (type === 'umbrella') {
    return {
      snow: cfg.actions.umbrella.snowCost,
      energy: cfg.actions.umbrella.energyCost
    };
  }
  if (type === 'igloo') {
    return {
      snow: cfg.actions.igloo.snowCost,
      energy: cfg.actions.igloo.energyCost
    };
  }
  return { snow: 0, energy: 0 };
}

/**
 * Validate and normalise one team's secret action list.
 * Throws GameError with a player-friendly message on any violation.
 */
function validateActions(rawActions, { team, teamsById, cfg = config, night }) {
  if (!team || !team.alive) {
    throw new GameError('Your snowman has melted and can no longer act.');
  }
  if (!Array.isArray(rawActions)) {
    throw new GameError('Actions must be a list.');
  }
  if (rawActions.length < 1) {
    throw new GameError('Choose at least one action.');
  }
  if (rawActions.length > cfg.game.actionsPerNight) {
    throw new GameError(
      `You may choose at most ${cfg.game.actionsPerNight} actions per night.`
    );
  }

  const seen = new Set();
  const actions = [];
  let snowSpent = 0;
  let snowGained = 0;
  let energySpent = 0;
  let totalEnergyGain = 0;
  let thefts = 0;

  for (const raw of rawActions) {
    if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') {
      throw new GameError('One of the chosen actions is invalid.');
    }
    const type = raw.type;
    if (!['collect', 'umbrella', 'igloo', 'steal', 'rest'].includes(type)) {
      throw new GameError(`Unknown action "${type}".`);
    }
    if (seen.has(type)) {
      throw new GameError('You cannot choose the same action twice in one night.');
    }
    seen.add(type);

    if (type === 'collect') {
      const amount = normaliseInt(raw.amount);
      if (!cfg.actions.collect.amounts.includes(amount)) {
        throw new GameError(
          `Choose a collect amount of ${cfg.actions.collect.amounts.join(', ')}.`
        );
      }
      snowGained += amount;
      energySpent += amount * cfg.actions.collect.energyPerSnow;
      actions.push({ type, amount });
    } else if (type === 'umbrella' || type === 'igloo') {
      if (type === 'umbrella' && team.has_umbrella) {
        throw new GameError('Your team already owns an umbrella.');
      }
      if (type === 'igloo' && team.has_igloo) {
        throw new GameError('Your team already owns an igloo.');
      }
      const cost = structureActionCost(type, cfg);
      snowSpent += cost.snow;
      energySpent += cost.energy;
      actions.push({ type });
    } else if (type === 'rest') {
      if (rawActions.length > 1) {
        throw new GameError('Rest uses the whole night and cannot be combined.');
      }
      totalEnergyGain += cfg.actions.rest.energyGain;
      actions.push({ type });
    } else if (type === 'steal') {
      thefts += 1;
      if (thefts > 1) {
        throw new GameError('You can perform only one theft per night.');
      }
      const targetId = String(raw.target || '');
      const target = teamsById.get(targetId);
      if (!target) {
        throw new GameError('Choose a valid team to steal from.');
      }
      if (target.id === team.id) {
        throw new GameError('You cannot steal from your own team.');
      }
      if (!target.alive || target.snow <= 0) {
        throw new GameError(`${target.name} has no snowman left to rob.`);
      }
      const amount = normaliseInt(raw.amount);
      if (
        !Number.isFinite(amount) ||
        amount < cfg.actions.steal.minAmount ||
        amount > cfg.actions.steal.maxAmount
      ) {
        throw new GameError(
          `Choose a theft amount between ${cfg.actions.steal.minAmount} and ${cfg.actions.steal.maxAmount} snow.`
        );
      }
      const maxAllowed = Math.floor(target.snow * cfg.actions.steal.maxTargetFraction);
      if (amount > maxAllowed) {
        throw new GameError(
          `You cannot steal more than half of ${target.name}'s current snow (max ${maxAllowed}).`
        );
      }
      const cooldown = cfg.actions.steal.repeatTargetCooldownNights;
      if (
        team.last_theft_target === target.id &&
        Number(team.last_theft_night) > 0 &&
        Number(night) - Number(team.last_theft_night) <= cooldown
      ) {
        throw new GameError(
          `You cannot steal from ${target.name} on consecutive nights.`
        );
      }
      energySpent += cfg.actions.steal.energyCost;
      actions.push({ type, target: target.id, amount });
    }
  }

  if (seen.has('rest') && actions.length > 1) {
    throw new GameError('Rest uses the whole night and cannot be combined.');
  }
  if (snowSpent > team.snow) {
    throw new GameError(
      `That would cost ${snowSpent} snow, but your snowman only has ${team.snow}.`
    );
  }
  if (energySpent > team.energy) {
    throw new GameError(
      `That would cost ${energySpent} energy, but your team only has ${team.energy}.`
    );
  }

  return actions;
}

function activeReduction(team, shelters, effectKey, cfg = config) {
  let best = 0;
  if (team.has_umbrella) {
    best = Math.max(best, cfg.actions.umbrella.protection[effectKey] || 0);
  }
  if (team.has_igloo) {
    best = Math.max(best, cfg.actions.igloo.protection[effectKey] || 0);
  }
  for (const shelter of shelters) {
    if (shelter.team_a === team.id || shelter.team_b === team.id) {
      best = Math.max(best, cfg.cooperation.protection[effectKey] || 0);
    }
  }
  return best;
}

/**
 * Resolve a full night. Pure aside from random weather being passed in.
 *
 * Resolution order follows the specification:
 *  1 validate actions (again)
 *  2 action costs/benefits (including shared-shelter contributions)
 *  3-4 ordinary melting based on post-action energy
 *  5-6 weather effects, 7 protections, 8-9 clamps, 10 eliminations
 */
function resolveNight({
  teams,
  submissions,
  acceptedProposals = [],
  activeShelters = [],
  weatherKey,
  night,
  cfg = config
}) {
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  const work = new Map();
  const before = new Map();
  const publicEvents = [];
  const privateEvents = [];
  const thefts = [];
  const builtShelters = [];
  const meltLosses = {};

  for (const team of teams) {
    const copy = {
      ...team,
      alive: Boolean(team.alive),
      has_umbrella: Boolean(team.has_umbrella),
      has_igloo: Boolean(team.has_igloo),
      snow: Number(team.snow),
      energy: Number(team.energy),
      zeroReached: !team.alive || Number(team.snow) <= 0
    };
    work.set(team.id, copy);
    before.set(team.id, {
      snow: Number(team.snow),
      energy: Number(team.energy),
      alive: Boolean(team.alive)
    });
  }

  const weather = cfg.weather.types[weatherKey];
  if (!weather) throw new GameError('Unknown weather.');

  const actionEvents = [];

  // Step 1 + 2: validate again, then apply action costs and benefits.
  for (const team of teams) {
    const state = work.get(team.id);
    if (!state.alive) continue;

    let actions = [];
    try {
      actions = validateActions(submissions[team.id] || [], {
        team,
        teamsById,
        cfg,
        night
      });
    } catch (err) {
      const message = `Your orders could not be carried out: ${err.message}`;
      privateEvents.push({ teamId: team.id, type: 'warning', message });
      continue;
    }

    for (const action of actions) {
      if (action.type === 'collect') {
        const amount = action.amount;
        state.snow += amount;
        state.energy -= amount * cfg.actions.collect.energyPerSnow;
        actionEvents.push({
          type: 'action',
          message: `${team.name} gathered ${amount} snow.`
        });
      } else if (action.type === 'umbrella') {
        state.snow -= cfg.actions.umbrella.snowCost;
        state.energy -= cfg.actions.umbrella.energyCost;
        state.has_umbrella = true;
        actionEvents.push({
          type: 'build',
          message: `${team.name} built an umbrella.`
        });
      } else if (action.type === 'igloo') {
        state.snow -= cfg.actions.igloo.snowCost;
        state.energy -= cfg.actions.igloo.energyCost;
        state.has_igloo = true;
        actionEvents.push({
          type: 'build',
          message: `${team.name} built an igloo.`
        });
      } else if (action.type === 'rest') {
        state.energy += cfg.actions.rest.energyGain;
        actionEvents.push({
          type: 'rest',
          message: `${team.name} rested through the night.`
        });
      } else if (action.type === 'steal') {
        state.energy -= cfg.actions.steal.energyCost;
        state.pendingSteal = { target: action.target, amount: action.amount };
      }
    }

    if (state.snow <= 0) state.zeroReached = true;
  }

  // Thefts resolve after all action costs have been paid. A raid cannot take
  // more snow than the victim still has, and total thefts cannot drive a
  // snowman below zero.
  for (const team of teams) {
    const state = work.get(team.id);
    if (!state.alive || !state.pendingSteal) continue;
    const { target, amount: requested } = state.pendingSteal;
    const victim = work.get(target);
    const actual = victim ? Math.max(0, Math.min(requested, victim.snow)) : 0;

    state.last_theft_target = target;
    state.last_theft_night = night;

    if (victim && actual > 0) {
      victim.snow -= actual;
      state.snow += actual;
      if (victim.snow <= 0) victim.zeroReached = true;
      thefts.push({ thief: team.id, victim: target, requested, amount: actual });
      actionEvents.push({
        type: 'theft',
        message: `${victim.name}'s snowman was raided in the night — ${actual} snow stolen.`
      });
      privateEvents.push({
        teamId: target,
        type: 'theft',
        message: `Someone stole ${actual} snow points from your snowman!`
      });
      privateEvents.push({
        teamId: team.id,
        type: 'theft',
        message: `Your raid on ${victim.name} took ${actual} snow.`
      });
    } else {
      actionEvents.push({
        type: 'theft',
        message: `An attempted raid on ${victim ? victim.name : 'a rival'}'s snowman came up empty.`
      });
    }
  }

  // Shared shelters: accepted by both teams during the same night.
  const sheltersForWeather = activeShelters.map((shelter) => ({ ...shelter }));
  const processedPairs = new Set();
  for (const proposal of acceptedProposals) {
    const a = work.get(proposal.from_team);
    const b = work.get(proposal.to_team);
    if (!a || !b || !a.alive || !b.alive) continue;
    const pairKey = [a.id, b.id].sort().join(':');
    if (processedPairs.has(pairKey)) continue;
    processedPairs.add(pairKey);

    const cost = cfg.cooperation;
    if (a.snow < cost.snowCost || b.snow < cost.snowCost ||
        a.energy < cost.energyCost || b.energy < cost.energyCost) {
      privateEvents.push({
        teamId: a.id,
        type: 'cooperation',
        message: `Your shared shelter with ${b.name} could not be completed — not enough snow or energy.`
      });
      privateEvents.push({
        teamId: b.id,
        type: 'cooperation',
        message: `Your shared shelter with ${a.name} could not be completed — not enough snow or energy.`
      });
      continue;
    }

    for (const member of [a, b]) {
      member.snow -= cost.snowCost;
      member.energy -= cost.energyCost;
      if (member.snow <= 0) member.zeroReached = true;
    }
    const shelter = {
      id: `night-${night}-${pairKey}`,
      team_a: a.id,
      team_b: b.id,
      nights_remaining: cost.durationNights,
      created_night: night
    };
    sheltersForWeather.push(shelter);
    builtShelters.push(shelter);
    publicEvents.push({
      type: 'cooperation',
      message: `${a.name} and ${b.name} built a shared shelter together.`
    });
    for (const member of [a, b]) {
      const other = member === a ? b : a;
      privateEvents.push({
        teamId: member.id,
        type: 'cooperation',
        message: `Your shared shelter with ${other.name} is standing (${cost.durationNights} nights of protection).`
      });
    }
  }

  // Steps 3 + 4: ordinary melting based on energy after all actions.
  for (const team of teams) {
    const state = work.get(team.id);
    if (!state.alive) continue;
    const band = meltingBand(state.energy, cfg);
    meltLosses[team.id] = band.loss;
    state.snow = Math.max(0, state.snow - band.loss);
    if (state.snow <= 0) state.zeroReached = true;
  }

  // Steps 5-7: weather with the single strongest applicable protection.
  if (weatherKey === 'sunny') {
    for (const team of teams) {
      const state = work.get(team.id);
      if (!state.alive || state.zeroReached) continue;
      const reduction = activeReduction(
        state,
        sheltersForWeather,
        'sunnySnowLossReduction',
        cfg
      );
      const loss = Math.max(0, Number(weather.snowLoss || 0) - reduction);
      state.snow -= loss;
      if (state.snow <= 0) state.zeroReached = true;
    }
  } else if (weatherKey === 'snowstorm') {
    for (const team of teams) {
      const state = work.get(team.id);
      if (!state.alive || state.zeroReached) continue;
      state.snow += Number(weather.snowGain || 0);
    }
  } else if (weatherKey === 'wind') {
    for (const team of teams) {
      const state = work.get(team.id);
      if (!state.alive || state.zeroReached) continue;
      const reduction = activeReduction(
        state,
        sheltersForWeather,
        'windEnergyLossReduction',
        cfg
      );
      const loss = Math.max(0, Number(weather.energyLoss || 0) - reduction);
      state.energy -= loss;
    }
  }

  // Steps 8-10: clamps and elimination.
  for (const team of teams) {
    const state = work.get(team.id);
    delete state.pendingSteal;
    state.snow = clamp(state.snow, 0, cfg.game.maxSnow);
    state.energy = clamp(state.energy, 0, cfg.game.maxEnergy);
    if (!state.alive) {
      state.snow = 0;
    } else if (state.zeroReached || state.snow <= 0) {
      state.alive = false;
      state.snow = 0;
    }
  }

  for (const team of teams) {
    const state = work.get(team.id);
    if (before.get(team.id).alive && !state.alive) {
      publicEvents.push({
        type: 'elimination',
        message: `${team.name}'s snowman has melted away.`
      });
    }
  }

  // Shelters lose one night of protection after this resolution.
  const remainingShelters = [];
  for (const shelter of sheltersForWeather) {
    if (shelter.nights_remaining - 1 > 0) {
      remainingShelters.push({
        ...shelter,
        nights_remaining: shelter.nights_remaining - 1
      });
    }
  }

  // Weather is announced first, followed by the actions that took place,
  // cooperation results and eliminations.
  const orderedPublicEvents = [
    ...actionEvents,
    ...publicEvents
  ];

  const updatedTeams = teams.map((team) => {
    const state = work.get(team.id);
    return {
      id: state.id,
      snow: state.snow,
      energy: state.energy,
      alive: state.alive,
      has_umbrella: state.has_umbrella,
      has_igloo: state.has_igloo,
      last_theft_target: state.last_theft_target,
      last_theft_night: state.last_theft_night,
      decorations: state.decorations
    };
  });

  return {
    teams: updatedTeams,
    shelters: remainingShelters,
    builtShelters,
    thefts,
    meltLosses,
    publicEvents: [
      {
        type: 'weather',
        message: `${weather.icon || ''} ${weather.label}: ${weather.blurb || ''}`.trim()
      },
      ...orderedPublicEvents
    ],
    privateEvents,
    summary: {
      night,
      weatherKey,
      weather: {
        key: weatherKey,
        label: weather.label,
        icon: weather.icon,
        blurb: weather.blurb || '',
        snowLoss: Number(weather.snowLoss || 0),
        snowGain: Number(weather.snowGain || 0),
        energyLoss: Number(weather.energyLoss || 0)
      },
      teams: updatedTeams.map((team) => ({
        id: team.id,
        snow: team.snow,
        alive: team.alive
      })),
      // Private per-team before/after values. The public state strips this
      // block so energy and deltas never leak to other teams.
      results: Object.fromEntries(
        updatedTeams.map((team) => {
          const start = before.get(team.id);
          return [
            team.id,
            {
              before: {
                snow: start.snow,
                energy: start.energy,
                alive: start.alive
              },
              after: {
                snow: team.snow,
                energy: team.energy,
                alive: team.alive
              },
              meltLoss: meltLosses[team.id] || 0
            }
          ];
        })
      )
    }
  };
}

module.exports = {
  GameError,
  clamp,
  meltingBand,
  meltingStatus,
  pickWeather,
  validateActions,
  activeReduction,
  resolveNight
};
