'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeClient() {
  return { cookie: null };
}

async function request(base, client, method, route, body) {
  const headers = {};
  if (client.cookie) headers.cookie = client.cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) client.cookie = setCookie.split(';')[0];
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch (_) {
    data = text;
  }
  return { status: response.status, data };
}

async function waitForServer(base) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const response = await fetch(base + '/api/state');
      if (response.ok) return;
    } catch (_) {
      /* not ready */
    }
    await delay(100);
  }
  throw new Error('Server did not start in time.');
}

test(
  'full multiplayer flow: claims, secret orders, resolution, theft, accusation, cooperation, host privacy',
  { timeout: 90_000 },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meltdown-test-'));
    const dbPath = path.join(dir, 'game.db');
    const port = 4300 + Math.floor(Math.random() * 900);
    const base = `http://127.0.0.1:${port}`;
    let logs = '';

    const child = spawn(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server', 'index.js')],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: String(port),
          DB_PATH: dbPath,
          // Always use the temporary SQLite file, even if a local .env
          // points DATABASE_URL at a real database.
          DATABASE_URL: '',
          HOST_PASSWORD: 'test-host-pass'
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString();
    });

    t.after(async () => {
      child.kill('SIGTERM');
      await delay(250);
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (_) {
        /* ignore temp cleanup */
      }
    });

    await waitForServer(base);

    const host = makeClient();
    const players = { X: makeClient(), Y: makeClient(), W: makeClient(), Z: makeClient() };
    const extra = makeClient();

    try {
      // Create sessions and claim all four teams.
      for (const id of ['X', 'Y', 'W', 'Z']) {
        const me = await request(base, players[id], 'GET', '/api/me');
        assert.equal(me.status, 200);
        assert.equal(me.data.role, 'player');
        const claimed = await request(base, players[id], 'POST', `/api/teams/${id}/claim`, {});
        assert.equal(claimed.status, 200, JSON.stringify(claimed.data));
        assert.equal(claimed.data.teamId, id);
      }

      // A fresh session cannot take an occupied team.
      await request(base, extra, 'GET', '/api/me');
      const taken = await request(base, extra, 'POST', '/api/teams/X/claim', {});
      assert.equal(taken.status, 409);

      // A session with a team cannot claim another one.
      const cross = await request(base, players.X, 'POST', '/api/teams/Y/claim', {});
      assert.equal(cross.status, 409);

      const state = await request(base, host, 'GET', '/api/state');
      assert.equal(state.status, 200);
      assert.equal(state.data.phase, 'lobby');
      for (const team of state.data.teams) {
        assert.ok(!('energy' in team), 'public state must not contain energy');
      }

      // Host authentication.
      const denied = await request(base, host, 'GET', '/api/host/state');
      assert.equal(denied.status, 403);
      const wrong = await request(base, host, 'POST', '/api/host/login', {
        password: 'nope'
      });
      assert.equal(wrong.status, 401);
      const login = await request(base, host, 'POST', '/api/host/login', {
        password: 'test-host-pass'
      });
      assert.equal(login.status, 200);

      const hostBefore = await request(base, host, 'GET', '/api/host/state');
      assert.equal(hostBefore.status, 200);
      assert.equal(hostBefore.data.weather, null, 'weather is hidden before resolution');
      assert.ok(
        !hostBefore.data.teams.some(
          (team) => 'energy' in team || 'actions' in team || 'payload' in team
        ),
        'host state must not expose energy or secret orders'
      );
      assert.ok(!JSON.stringify(hostBefore.data).includes('"payload"'));

      // Players cannot read the host console.
      const playerHost = await request(base, players.X, 'GET', '/api/host/state');
      assert.equal(playerHost.status, 403);

      const start = await request(base, host, 'POST', '/api/host/start', {});
      assert.equal(start.status, 200);
      const started = await request(base, players.X, 'GET', '/api/team/state');
      assert.equal(started.status, 200);
      assert.equal(started.data.canAct, true);
      assert.equal(started.data.team.snow, 50);
      assert.equal(started.data.team.energy, 50);

      // Rest cannot be combined.
      const badCombo = await request(base, players.X, 'POST', '/api/team/submit', {
        actions: [
          { type: 'rest' },
          { type: 'collect', amount: 5 }
        ]
      });
      assert.equal(badCombo.status, 400);
      assert.match(badCombo.data.error, /Rest/);

      // X steals 10 from Y, then updates the same submission (no duplicate application).
      const steal = await request(base, players.X, 'POST', '/api/team/submit', {
        actions: [{ type: 'steal', target: 'Y', amount: 10 }]
      });
      assert.equal(steal.status, 200);
      const stealAgain = await request(base, players.X, 'POST', '/api/team/submit', {
        actions: [{ type: 'steal', target: 'Y', amount: 10 }]
      });
      assert.equal(stealAgain.status, 200);

      // Host sees a pending team and cannot resolve yet.
      const close1 = await request(base, host, 'POST', '/api/host/close', {});
      assert.equal(close1.status, 200);
      const tooEarly = await request(base, host, 'POST', '/api/host/resolve', {});
      assert.equal(tooEarly.status, 409);
      assert.ok(
        tooEarly.data.pending.some((team) => team.id === 'Y'),
        'pending teams should be reported to the host'
      );

      // Reopen and submit the remaining teams. Y rests; Z uses two different actions.
      const reopen = await request(base, host, 'POST', '/api/host/open', {});
      assert.equal(reopen.status, 200);
      assert.equal(
        (await request(base, players.Y, 'POST', '/api/team/submit', {
          actions: [{ type: 'rest' }]
        })).status,
        200
      );
      assert.equal(
        (await request(base, players.W, 'POST', '/api/team/submit', {
          actions: [{ type: 'rest' }]
        })).status,
        200
      );
      assert.equal(
        (await request(base, players.Z, 'POST', '/api/team/submit', {
          actions: [
            { type: 'collect', amount: 5 },
            { type: 'umbrella' }
          ]
        })).status,
        200
      );
      const zPrivate = await request(base, players.Z, 'GET', '/api/team/state');
      assert.equal(zPrivate.data.submission.actions.length, 2);

      await request(base, host, 'POST', '/api/host/close', {});
      const resolve1 = await request(base, host, 'POST', '/api/host/resolve', {});
      assert.equal(resolve1.status, 200, JSON.stringify(resolve1.data));

      const revealed = await request(base, players.X, 'GET', '/api/state');
      assert.ok(['reveal', 'ended'].includes(revealed.data.phase));
      assert.ok(revealed.data.weather, 'weather is revealed with the results');
      assert.equal(revealed.data.weather.night, 1);
      assert.ok(revealed.data.events.some((event) => event.type === 'weather'));
      assert.ok(
        revealed.data.teams.every((team) => !('energy' in team)),
        'public scoreboard must not reveal energy'
      );
      assert.ok(
        !JSON.stringify(revealed.data.lastRound).includes('"results"'),
        'public round summary must not expose private before/after results'
      );

      const xAfterNight = await request(base, players.X, 'GET', '/api/team/state');
      assert.ok(xAfterNight.data.lastResult, 'team gets a private night result');
      assert.equal(xAfterNight.data.lastResult.night, 1);
      assert.equal(typeof xAfterNight.data.lastResult.before.energy, 'number');
      assert.equal(typeof xAfterNight.data.lastResult.after.energy, 'number');
      assert.ok(xAfterNight.data.lastResult.weather.effect);
      assert.ok(Array.isArray(xAfterNight.data.lastResult.eliminations));

      const hostAfter = await request(base, host, 'GET', '/api/host/state');
      assert.ok(hostAfter.data.weather);
      assert.ok(!JSON.stringify(hostAfter.data).includes('"payload"'));
      assert.ok(!hostAfter.data.teams.some((team) => 'energy' in team));

      // The two identical submissions must have produced exactly one 10-snow theft.
      const yPrivate = await request(base, players.Y, 'GET', '/api/team/state');
      const pendingTheft = yPrivate.data.thefts.find(
        (theft) => theft.night === 1 && !theft.resolved
      );
      assert.ok(pendingTheft, 'victim should receive a theft notification');
      assert.equal(pendingTheft.amount, 10);
      assert.equal(pendingTheft.canAccuse, true);

      const accuse = await request(
        base,
        players.Y,
        'POST',
        `/api/thefts/${pendingTheft.id}/accuse`,
        { teamId: 'X' }
      );
      assert.equal(accuse.status, 200, JSON.stringify(accuse.data));
      const afterAccuse = await request(base, players.X, 'GET', '/api/state');
      assert.ok(
        afterAccuse.data.events.some((event) =>
          /correctly accused/.test(event.message)
        )
      );

      // Double resolution is prevented.
      const doubleResolve = await request(base, host, 'POST', '/api/host/resolve', {});
      assert.equal(doubleResolve.status, 409);

      // Next night: consecutive theft target is rejected.
      const next = await request(base, host, 'POST', '/api/host/next', {});
      assert.equal(next.status, 200);
      const consecutive = await request(base, players.X, 'POST', '/api/team/submit', {
        actions: [{ type: 'steal', target: 'Y', amount: 10 }]
      });
      assert.equal(consecutive.status, 400);
      assert.match(consecutive.data.error, /consecutive/);

      // Cooperation: X proposes to W, W accepts, both rest and pay at resolution.
      const propose = await request(base, players.X, 'POST', '/api/cooperation/propose', {
        to: 'W'
      });
      assert.equal(propose.status, 200, JSON.stringify(propose.data));
      const wPrivate = await request(base, players.W, 'GET', '/api/team/state');
      const incoming = wPrivate.data.proposals.incoming.find(
        (proposal) => proposal.status === 'pending'
      );
      assert.ok(incoming);
      const accept = await request(
        base,
        players.W,
        'POST',
        `/api/cooperation/${incoming.id}/respond`,
        { accept: true }
      );
      assert.equal(accept.status, 200, JSON.stringify(accept.data));

      for (const id of ['X', 'Y', 'W', 'Z']) {
        const submitted = await request(base, players[id], 'POST', '/api/team/submit', {
          actions: [{ type: 'rest' }]
        });
        assert.equal(submitted.status, 200, `${id}: ${JSON.stringify(submitted.data)}`);
      }
      await request(base, host, 'POST', '/api/host/close', {});
      const resolve2 = await request(base, host, 'POST', '/api/host/resolve', {});
      assert.equal(resolve2.status, 200, JSON.stringify(resolve2.data));

      const wAfter = await request(base, players.W, 'GET', '/api/team/state');
      const shelter = wAfter.data.shelters.find(
        (item) => item.otherTeamId === 'X'
      );
      assert.ok(shelter, 'shared shelter should be active for both teams');
      assert.equal(shelter.nightsRemaining, 2);
      const builtProposal = wAfter.data.proposals.incoming.find(
        (proposal) => proposal.status === 'built'
      );
      assert.ok(builtProposal);
      const publicAfter = await request(base, players.X, 'GET', '/api/state');
      assert.ok(
        publicAfter.data.events.some((event) =>
          /shared shelter/.test(event.message)
        )
      );

      // Refresh keeps the same team.
      const refreshed = await request(base, players.X, 'GET', '/api/me');
      assert.equal(refreshed.status, 200);
      assert.equal(refreshed.data.teamId, 'X');

      // Host can release a team; that session loses private access.
      await request(base, host, 'POST', '/api/host/release', { teamId: 'Z' });
      const zState = await request(base, players.Z, 'GET', '/api/team/state');
      assert.equal(zState.status, 403);
      const reclaimed = await request(base, players.Z, 'POST', '/api/teams/Z/claim', {});
      assert.equal(reclaimed.status, 200);

      // Manual finish with a declared winner.
      const end = await request(base, host, 'POST', '/api/host/end', {
        winner: 'X'
      });
      assert.equal(end.status, 200);
      const ended = await request(base, players.X, 'GET', '/api/state');
      assert.equal(ended.data.phase, 'ended');
      assert.equal(ended.data.winner, 'X');
      assert.ok(ended.data.events.some((event) => /host ended/.test(event.message)));
    } catch (err) {
      if (logs) {
        console.error('--- server log ---\n' + logs);
      }
      throw err;
    }
  }
);
