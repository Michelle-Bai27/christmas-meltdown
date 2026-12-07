'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const config = require('../server/config');
const {
  validateActions,
  resolveNight,
  meltingBand,
  pickWeather,
  GameError
} = require('../server/game');

function makeTeam(id, overrides = {}) {
  return {
    id,
    name: `Team ${id}`,
    color: '#ffffff',
    accent: '#ffffff',
    snow: 50,
    energy: 50,
    alive: 1,
    has_umbrella: 0,
    has_igloo: 0,
    session_id: null,
    last_theft_target: null,
    last_theft_night: null,
    decorations: '[]',
    ...overrides
  };
}

function resolve(teams, submissions, weatherKey = 'freezing', extra = {}) {
  return resolveNight({
    teams,
    submissions,
    acceptedProposals: extra.acceptedProposals || [],
    activeShelters: extra.activeShelters || [],
    weatherKey,
    night: extra.night || 1,
    cfg: config
  });
}

function teamsById(teams) {
  return new Map(teams.map((team) => [team.id, team]));
}

function expectGameError(fn, pattern) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof GameError, 'expected a GameError');
    assert.match(err.message, pattern);
    return true;
  });
}

test('melting bands follow the configured energy thresholds', () => {
  assert.equal(meltingBand(50).loss, 2);
  assert.equal(meltingBand(35).loss, 2);
  assert.equal(meltingBand(34).loss, 4);
  assert.equal(meltingBand(20).loss, 4);
  assert.equal(meltingBand(19).loss, 6);
  assert.equal(meltingBand(10).loss, 6);
  assert.equal(meltingBand(9).loss, 9);
  assert.equal(meltingBand(1).loss, 9);
  assert.equal(meltingBand(0).loss, 12);
  assert.equal(meltingBand(-5).loss, 12);
  assert.equal(meltingBand(50).status, 'Stable');
  assert.equal(meltingBand(25).status, 'Melting Faster');
  assert.equal(meltingBand(15).status, 'Melting Quickly');
  assert.equal(meltingBand(0).status, 'Critical');
});

test('weather picking only returns configured keys', () => {
  for (const value of [0, 0.01, 0.25, 0.5, 0.75, 0.99]) {
    const key = pickWeather(() => value);
    assert.ok(Object.prototype.hasOwnProperty.call(config.weather.types, key));
  }
});

test('action validation: rest must be alone', () => {
  const team = makeTeam('X');
  const teams = teamsById([team, makeTeam('Y')]);
  expectGameError(
    () =>
      validateActions(
        [{ type: 'rest' }, { type: 'collect', amount: 5 }],
        { team, teamsById: teams, cfg: config, night: 1 }
      ),
    /Rest/
  );
  const valid = validateActions([{ type: 'rest' }], {
    team,
    teamsById: teams,
    cfg: config,
    night: 1
  });
  assert.deepEqual(valid, [{ type: 'rest' }]);
});

test('action validation: duplicate actions, caps and costs are rejected', () => {
  const team = makeTeam('X', { snow: 40, energy: 10 });
  const teams = teamsById([team, makeTeam('Y')]);
  expectGameError(
    () =>
      validateActions(
        [{ type: 'collect', amount: 5 }, { type: 'collect', amount: 10 }],
        { team, teamsById: teams, cfg: config, night: 1 }
      ),
    /same action twice/
  );
  expectGameError(
    () =>
      validateActions([{ type: 'collect', amount: 20 }, { type: 'umbrella' }], {
        team,
        teamsById: teams,
        cfg: config,
        night: 1
      }),
    /energy/
  );
  const nearCap = makeTeam('X', { snow: 45 });
  const collectAtCap = validateActions([{ type: 'collect', amount: 10 }], {
    team: nearCap,
    teamsById: teamsById([nearCap, makeTeam('Y')]),
    cfg: config,
    night: 1
  });
  assert.deepEqual(collectAtCap, [{ type: 'collect', amount: 10 }]);
  expectGameError(
    () =>
      validateActions([{ type: 'igloo' }], {
        team: makeTeam('X', { snow: 20 }),
        teamsById: teams,
        cfg: config,
        night: 1
      }),
    /snow/
  );
});

test('action validation: theft targets, half limit and consecutive-night rule', () => {
  const team = makeTeam('X');
  const poorTarget = makeTeam('Y', { snow: 9 });
  const teams = teamsById([team, poorTarget, makeTeam('W')]);
  expectGameError(
    () =>
      validateActions([{ type: 'steal', target: 'Y', amount: 5 }], {
        team,
        teamsById: teams,
        cfg: config,
        night: 1
      }),
    /half/
  );
  expectGameError(
    () =>
      validateActions([{ type: 'steal', target: 'X', amount: 5 }], {
        team,
        teamsById: teams,
        cfg: config,
        night: 1
      }),
    /own team/
  );
  const repeatTeam = makeTeam('X', {
    last_theft_target: 'Y',
    last_theft_night: 2
  });
  expectGameError(
    () =>
      validateActions([{ type: 'steal', target: 'Y', amount: 10 }], {
        team: repeatTeam,
        teamsById: teamsById([repeatTeam, makeTeam('Y')]),
        cfg: config,
        night: 3
      }),
    /consecutive/
  );
  const allowed = validateActions([{ type: 'steal', target: 'Y', amount: 10 }], {
    team: repeatTeam,
    teamsById: teamsById([repeatTeam, makeTeam('Y')]),
    cfg: config,
    night: 4
  });
  assert.deepEqual(allowed, [{ type: 'steal', target: 'Y', amount: 10 }]);
});

test('ordinary melting uses post-action energy with freezing weather', () => {
  const cases = [
    [50, 48],
    [35, 48],
    [34, 46],
    [20, 46],
    [19, 44],
    [10, 44],
    [9, 41],
    [1, 41],
    [0, 38]
  ];
  for (const [energy, expectedSnow] of cases) {
    const team = makeTeam('X', { energy });
    const result = resolve([team], {});
    assert.equal(result.teams[0].snow, expectedSnow, `energy ${energy}`);
  }
});

test('rest raises energy before melting is calculated', () => {
  const team = makeTeam('X', { energy: 20 });
  const result = resolve([team], { X: [{ type: 'rest' }] });
  // Rest brings energy to 35, so ordinary melting is only 2.
  assert.equal(result.teams[0].energy, 35);
  assert.equal(result.teams[0].snow, 48);
});

test('resolution summary records private before/after values', () => {
  const result = resolve(
    [makeTeam('X', { snow: 30, energy: 20 })],
    { X: [{ type: 'rest' }] },
    'freezing'
  );
  const entry = result.summary.results.X;
  assert.deepEqual(entry.before, { snow: 30, energy: 20, alive: true });
  assert.deepEqual(entry.after, { snow: 28, energy: 35, alive: true });
  assert.equal(entry.meltLoss, 2);
  assert.equal(result.summary.weather.snowLoss, 0);
});

test('sunny weather applies only the strongest single protection', () => {
  const plain = resolve([makeTeam('X')], {}, 'sunny');
  assert.equal(plain.teams[0].snow, 35); // 50 - 2 melting - 13 sun

  const umbrella = resolve([makeTeam('X', { has_umbrella: 1 })], {}, 'sunny');
  assert.equal(umbrella.teams[0].snow, 45); // -2 -3

  const igloo = resolve([makeTeam('X', { has_igloo: 1 })], {}, 'sunny');
  assert.equal(igloo.teams[0].snow, 40); // -2 -8

  const both = resolve(
    [makeTeam('X', { has_umbrella: 1, has_igloo: 1 })],
    {},
    'sunny'
  );
  assert.equal(both.teams[0].snow, 45); // strongest only: -3
});

test('snowstorm adds snow but cannot revive a snowman that already hit zero', () => {
  const alive = resolve(
    [makeTeam('X', { snow: 20, energy: 0 })],
    {},
    'snowstorm'
  );
  // 20 - 12 melting = 8, then +10 snowstorm = 18
  assert.equal(alive.teams[0].snow, 18);
  assert.equal(alive.teams[0].alive, true);

  const gone = resolve(
    [makeTeam('X', { snow: 5, energy: 0 })],
    {},
    'snowstorm'
  );
  assert.equal(gone.teams[0].snow, 0);
  assert.equal(gone.teams[0].alive, false);
});

test('wind weather is reduced by the strongest protection', () => {
  const plain = resolve([makeTeam('X')], {}, 'wind');
  assert.equal(plain.teams[0].energy, 30);

  const umbrella = resolve([makeTeam('X', { has_umbrella: 1 })], {}, 'wind');
  assert.equal(umbrella.teams[0].energy, 35);

  const igloo = resolve([makeTeam('X', { has_igloo: 1 })], {}, 'wind');
  assert.equal(igloo.teams[0].energy, 45);

  const both = resolve(
    [makeTeam('X', { has_umbrella: 1, has_igloo: 1 })],
    {},
    'wind'
  );
  assert.equal(both.teams[0].energy, 45);
});

test('shared shelter contributions are paid and shelter protects the night', () => {
  const x = makeTeam('X');
  const y = makeTeam('Y');
  const result = resolve(
    [x, y],
    { X: [{ type: 'rest' }], Y: [{ type: 'rest' }] },
    'sunny',
    {
      acceptedProposals: [{ id: 1, from_team: 'X', to_team: 'Y' }]
    }
  );
  // 50 - 15 shelter - 2 melting - 8 sunny (13 reduced by 5) = 25
  assert.equal(result.teams[0].snow, 25);
  // 50 + 15 rest - 8 shelter = 57, capped at 50
  assert.equal(result.teams[0].energy, 50);
  assert.equal(result.shelters.length, 1);
  assert.equal(result.shelters[0].nights_remaining, 2);
  assert.equal(result.builtShelters.length, 1);
  assert.ok(
    result.publicEvents.some((event) => /shared shelter/.test(event.message))
  );
});

test('shared shelter cannot be built if a team cannot afford it', () => {
  const x = makeTeam('X', { snow: 10 });
  const y = makeTeam('Y');
  const result = resolve([x, y], {}, 'freezing', {
    acceptedProposals: [{ id: 1, from_team: 'X', to_team: 'Y' }]
  });
  assert.equal(result.builtShelters.length, 0);
  assert.equal(result.shelters.length, 0);
  assert.ok(
    result.privateEvents.some((event) => /could not be completed/.test(event.message))
  );
});

test('theft transfers snow and records the raid', () => {
  const x = makeTeam('X');
  const y = makeTeam('Y');
  const result = resolve(
    [x, y],
    {
      X: [{ type: 'steal', target: 'Y', amount: 20 }],
      Y: [{ type: 'rest' }]
    },
    'freezing'
  );
  const xAfter = result.teams.find((team) => team.id === 'X');
  const yAfter = result.teams.find((team) => team.id === 'Y');
  assert.equal(yAfter.snow, 28); // 50 - 20 - 2
  assert.equal(xAfter.snow, 50); // 50 + 20 - 2, capped
  assert.equal(result.thefts.length, 1);
  assert.equal(result.thefts[0].amount, 20);
  assert.equal(xAfter.last_theft_target, 'Y');
  assert.equal(xAfter.last_theft_night, 1);
  assert.ok(
    result.privateEvents.some(
      (event) => event.teamId === 'Y' && /stole 20/.test(event.message)
    )
  );
});

test('a team reaching zero snow is eliminated at the end of the night', () => {
  const result = resolve(
    [makeTeam('X', { snow: 5, energy: 0 }), makeTeam('Y')],
    {},
    'freezing'
  );
  assert.equal(result.teams[0].snow, 0);
  assert.equal(result.teams[0].alive, false);
  assert.equal(result.teams[1].alive, true);
  assert.ok(
    result.publicEvents.some((event) => /melted away/.test(event.message))
  );
});

test('all actions and weather respect the snow and energy caps', () => {
  const result = resolve(
    [makeTeam('X', { snow: 90, energy: 50 })],
    { X: [{ type: 'collect', amount: 20 }, { type: 'rest' }] },
    'snowstorm'
  );
  // The invalid combination is skipped, so the night falls back to no actions.
  assert.ok(result.teams[0].snow <= config.game.maxSnow);
  assert.ok(result.teams[0].energy <= config.game.maxEnergy);
});
