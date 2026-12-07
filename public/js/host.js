'use strict';

(() => {
  App.initSnowfall(26);

  const dom = {
    loginWrap: document.getElementById('loginWrap'),
    loginForm: document.getElementById('loginForm'),
    password: document.getElementById('hostPassword'),
    shell: document.getElementById('hostShell'),
    logout: document.getElementById('logoutHost'),
    phasePill: document.getElementById('hostPhasePill'),
    roundPill: document.getElementById('hostRoundPill'),
    pendingPill: document.getElementById('hostPendingPill'),
    phaseSummary: document.getElementById('hostPhaseSummary'),
    statusLine: document.getElementById('hostStatusLine'),
    message: document.getElementById('hostMessage'),
    btnStart: document.getElementById('btnStart'),
    btnOpen: document.getElementById('btnOpen'),
    btnClose: document.getElementById('btnClose'),
    btnResolve: document.getElementById('btnResolve'),
    btnNext: document.getElementById('btnNext'),
    btnEnd: document.getElementById('btnEnd'),
    btnReset: document.getElementById('btnReset'),
    btnNew: document.getElementById('btnNew'),
    submissionSummary: document.getElementById('submissionSummary'),
    teamStatusList: document.getElementById('teamStatusList'),
    hostEventFeed: document.getElementById('hostEventFeed'),
    scoreboard: document.getElementById('hostScoreboard'),
    aliveCount: document.getElementById('hostAliveCount'),
    weather: document.getElementById('hostWeather'),
    sessionCount: document.getElementById('sessionCount'),
    sessionSelect: document.getElementById('sessionSelect'),
    assignTeamSelect: document.getElementById('assignTeamSelect'),
    btnAssign: document.getElementById('btnAssign'),
    sessionList: document.getElementById('sessionList'),
    endWinnerSelect: document.getElementById('endWinnerSelect'),
    btnEndDeclared: document.getElementById('btnEndDeclared'),
    shareList: document.getElementById('shareList')
  };

  let host = null;
  let busy = false;
  let socket = null;
  let serverInfo = null;

  function setBusy(value) {
    busy = value;
    [
      dom.btnStart,
      dom.btnOpen,
      dom.btnClose,
      dom.btnResolve,
      dom.btnNext,
      dom.btnEnd,
      dom.btnReset,
      dom.btnNew,
      dom.btnAssign,
      dom.btnEndDeclared
    ].forEach((button) => {
      if (button) button.disabled = value || button.dataset.locked === 'true';
    });
  }

  function showLogin() {
    dom.loginWrap.hidden = false;
    dom.shell.classList.remove('is-visible');
    dom.logout.hidden = true;
  }

  function showShell() {
    dom.loginWrap.hidden = true;
    dom.shell.classList.add('is-visible');
    dom.logout.hidden = false;
  }

  function phaseCan(game) {
    return {
      start: game.phase === 'lobby',
      open: game.phase === 'closed',
      close: game.phase === 'submitting',
      resolve: game.phase === 'closed',
      next: game.phase === 'reveal',
      end: game.phase !== 'lobby' && game.phase !== 'ended',
      reset: true,
      new: true
    };
  }

  function render() {
    if (!host) return;
    const game = host;
    dom.phasePill.textContent = game.phaseLabel || game.phase;
    dom.roundPill.textContent = `Night ${game.round || 0} · ${game.aliveCount} alive`;
    dom.roundPill.classList.toggle('pill--live', game.phase === 'submitting');
    dom.pendingPill.textContent =
      game.phase === 'submitting' || game.phase === 'closed'
        ? game.pendingTeams.length
          ? `${game.pendingTeams.length} team${game.pendingTeams.length === 1 ? '' : 's'} pending`
          : 'All orders in'
        : 'No order window';

    dom.phaseSummary.innerHTML = '';
    dom.phaseSummary.appendChild(
      App.el('span', 'badge badge--gold', game.phaseLabel || game.phase)
    );
    dom.phaseSummary.appendChild(
      App.el('span', 'badge', `Round ${game.round || 0}`)
    );
    dom.phaseSummary.appendChild(
      App.el('span', 'badge', `${game.aliveCount} snowman${game.aliveCount === 1 ? '' : 's'} alive`)
    );
    if (game.winner) {
      const winner =
        game.winner === 'draw'
          ? 'Draw'
          : (game.teams.find((team) => team.id === game.winner) || {}).name || game.winner;
      dom.phaseSummary.appendChild(
        App.el('span', 'badge badge--good', `Winner: ${winner}`)
      );
    }

    const can = phaseCan(game);
    dom.btnStart.dataset.locked = String(!can.start);
    dom.btnOpen.dataset.locked = String(!can.open);
    dom.btnClose.dataset.locked = String(!can.close);
    dom.btnResolve.dataset.locked = String(!can.resolve);
    dom.btnNext.dataset.locked = String(!can.next);
    dom.btnEnd.dataset.locked = String(!can.end);
    dom.btnReset.dataset.locked = String(!can.reset);
    dom.btnNew.dataset.locked = String(!can.new);
    dom.btnEndDeclared.dataset.locked = String(!can.end);

    dom.btnStart.disabled = !can.start || busy;
    dom.btnOpen.disabled = !can.open || busy;
    dom.btnClose.disabled = !can.close || busy;
    dom.btnResolve.disabled = !can.resolve || busy;
    dom.btnNext.disabled = !can.next || busy;
    dom.btnEnd.disabled = !can.end || busy;
    dom.btnReset.disabled = !can.reset || busy;
    dom.btnNew.disabled = !can.new || busy;
    dom.btnEndDeclared.disabled = !can.end || busy;

    dom.btnOpen.textContent = game.phase === 'closed' ? 'Reopen orders' : 'Open orders';

    dom.statusLine.innerHTML = '';
    const statusStrong = App.el('strong');
    const statusText = App.el('span');
    if (game.phase === 'lobby') {
      statusStrong.textContent = 'Lobby.';
      statusText.textContent =
        'Have each team claim a card, then press Start game to begin Night 1.';
    } else if (game.phase === 'submitting') {
      statusStrong.textContent = `Night ${game.round}: orders are open.`;
      statusText.textContent = game.pendingTeams.length
        ? `Waiting for ${game.pendingTeams.map((team) => team.name).join(', ')}. You can close orders and resolve once every claimed, living team has submitted.`
        : 'Every claimed, living team has submitted. Close orders when you are ready, then resolve.';
    } else if (game.phase === 'closed') {
      statusStrong.textContent = `Night ${game.round}: orders are locked.`;
      statusText.textContent = game.pendingTeams.length
        ? `Still missing: ${game.pendingTeams.map((team) => team.name).join(', ')}. Reopen orders or release the team from this console.`
        : 'Ready to resolve. The weather will be rolled only at resolution.';
    } else if (game.phase === 'reveal') {
      statusStrong.textContent = `Night ${game.round} has been resolved.`;
      statusText.textContent =
        'Show the results, then press Next night when the teams are ready. Accusations close when you do.';
    } else if (game.phase === 'ended') {
      statusStrong.textContent = 'The game has ended.';
      const winner =
        game.winner === 'draw'
          ? 'a draw'
          : `${((game.teams.find((team) => team.id === game.winner) || {}).name) || game.winner} won`;
      statusText.textContent = `Result: ${winner}. Reset resources or create a new game for another round.`;
    }
    dom.statusLine.append(statusStrong, statusText);

    renderTeams();
    renderScoreboard();
    renderWeather();
    renderSessions();
    renderShare();
    renderEndWinner();
    App.renderEventFeed(
      dom.hostEventFeed,
      game.events,
      'No public events yet. Start the game to begin.'
    );
  }

  function renderTeams() {
    dom.teamStatusList.innerHTML = '';
    const inWindow = host.phase === 'submitting' || host.phase === 'closed';
    const pending = host.pendingTeams.length;
    dom.submissionSummary.textContent =
      host.phase === 'submitting' || host.phase === 'closed'
        ? pending
          ? `${pending} pending`
          : 'All claimed teams submitted'
        : 'No active order window';

    for (const team of host.teams) {
      const row = App.el('div', 'team-status-row');
      const info = App.el('div', 'team-status-info');
      const name = App.el('div');
      const dot = App.el('span', 'team-dot');
      dot.style.setProperty('--dot', team.color);
      dot.style.marginRight = '7px';
      name.append(dot, document.createTextNode(team.name));
      info.appendChild(name);

      const session = (host.sessions || []).find((item) => item.teamId === team.id);
      const sub = App.el(
        'div',
        'sub',
        team.claimed
          ? session
            ? `Claimed · session ${session.ref} · seen ${App.timeAgo(session.lastSeen)}`
            : 'Claimed by a player'
          : 'Not claimed'
      );
      info.appendChild(sub);
      row.appendChild(info);

      let badge;
      if (!team.alive) badge = App.el('span', 'badge badge--bad', 'Eliminated');
      else if (!team.claimed) badge = App.el('span', 'badge', 'Unclaimed');
      else if (team.hasSubmission) badge = App.el('span', 'badge badge--good', 'Submitted');
      else if (inWindow) badge = App.el('span', 'badge badge--warn', 'Pending');
      else badge = App.el('span', 'badge', '—');
      row.appendChild(badge);

      const action = App.el('div', 'team-status-action');
      if (team.claimed) {
        const release = App.el('button', 'btn btn-ghost btn-sm', 'Release');
        release.type = 'button';
        release.addEventListener('click', () => releaseTeam(team));
        action.appendChild(release);
      }
      row.appendChild(action);
      dom.teamStatusList.appendChild(row);
    }
  }

  function renderScoreboard() {
    dom.scoreboard.innerHTML = '';
    dom.aliveCount.textContent = `${host.aliveCount} alive`;
    for (const team of host.teams) {
      const row = App.el(
        'div',
        `score-row${team.alive ? '' : ' is-out'}`
      );
      const teamBox = App.el('div', 'score-team');
      const dot = App.el('span', 'team-dot');
      dot.style.setProperty('--dot', team.color);
      teamBox.append(dot, App.el('span', 'score-team-name', team.name));

      const snow = App.el('span', 'score-snow');
      snow.appendChild(document.createTextNode(String(team.snow)));
      snow.appendChild(App.el('small', null, ` / ${host.maxSnow}`));

      let badge;
      if (host.winner === team.id) badge = App.el('span', 'badge badge--gold', 'Winner');
      else if (!team.alive) badge = App.el('span', 'badge badge--bad', 'Out');
      else badge = App.el('span', 'badge badge--good', 'Alive');

      row.append(teamBox, snow, badge);
      dom.scoreboard.appendChild(row);
    }
  }

  function renderWeather() {
    dom.weather.innerHTML = '';
    const weather = host.weather;
    if (!weather) {
      dom.weather.appendChild(App.el('span', 'weather-icon', '🌫️'));
      const box = App.el('div');
      box.append(
        App.el('strong', null, 'Not revealed yet'),
        App.el('span', null, 'No night has been resolved in this game.')
      );
      dom.weather.appendChild(box);
      return;
    }
    dom.weather.appendChild(App.el('span', 'weather-icon', weather.icon || '🌨️'));
    const box = App.el('div');
    box.append(
      App.el('strong', null, `Night ${weather.night}: ${weather.label}`),
      App.el('span', null, weather.blurb || '')
    );
    dom.weather.appendChild(box);
  }

  function renderShare() {
    if (!dom.shareList) return;
    dom.shareList.innerHTML = '';
    if (!serverInfo) {
      dom.shareList.appendChild(
        App.el('div', 'tiny muted', 'Network addresses unavailable.')
      );
      return;
    }

    const rows = [];
    if (serverInfo.publicUrl) {
      rows.push({ kind: 'Internet', url: serverInfo.publicUrl });
    }
    if (serverInfo.lanUrls && serverInfo.lanUrls.length) {
      serverInfo.lanUrls.forEach((url) => rows.push({ kind: 'Same network', url }));
    }
    if (!rows.length) {
      rows.push({ kind: 'This computer', url: serverInfo.localUrl });
    }

    for (const row of rows) {
      const wrap = App.el('div', 'share-row');
      wrap.appendChild(App.el('span', 'share-kind', row.kind));

      const input = document.createElement('input');
      input.type = 'text';
      input.readOnly = true;
      input.value = row.url;
      input.className = 'share-url';
      input.addEventListener('focus', () => input.select());
      wrap.appendChild(input);

      const copy = App.el('button', 'btn btn-ghost btn-sm', 'Copy');
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        const ok = await App.copyText(row.url);
        App.toast(ok ? 'Address copied.' : 'Copy failed — select and copy manually.', ok ? 'success' : 'error');
      });
      wrap.appendChild(copy);

      dom.shareList.appendChild(wrap);
    }

    if (!serverInfo.publicUrl) {
      dom.shareList.appendChild(
        App.el(
          'div',
          'tiny muted',
          'Only local addresses are shown. Run npm run share to create a public HTTPS link.'
        )
      );
    }
  }

  function renderSessions() {
    const sessions = host.sessions || [];
    dom.sessionCount.textContent = `${sessions.length} session${sessions.length === 1 ? '' : 's'}`;

    const previous = dom.sessionSelect.value;
    dom.sessionSelect.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a player session…';
    dom.sessionSelect.appendChild(placeholder);
    for (const session of sessions) {
      const option = document.createElement('option');
      option.value = session.ref;
      const team = host.teams.find((item) => item.id === session.teamId);
      option.textContent = `${session.ref} · ${team ? team.name : 'unassigned'} · ${App.timeAgo(
        session.lastSeen
      )}`;
      if (session.ref === previous) option.selected = true;
      dom.sessionSelect.appendChild(option);
    }

    const prevTeam = dom.assignTeamSelect.value;
    dom.assignTeamSelect.innerHTML = '';
    for (const team of host.teams) {
      const option = document.createElement('option');
      option.value = team.id;
      option.textContent = team.name;
      if (team.id === prevTeam) option.selected = true;
      dom.assignTeamSelect.appendChild(option);
    }
    if (!prevTeam && host.teams.length) {
      dom.assignTeamSelect.value = host.teams[0].id;
    }

    dom.sessionList.innerHTML = '';
    if (!sessions.length) {
      dom.sessionList.appendChild(
        App.el('div', 'tiny muted', 'No player sessions have visited yet.')
      );
      return;
    }
    for (const session of sessions.slice(0, 14)) {
      const item = App.el('div', 'session-item');
      const ref = document.createElement('code');
      ref.textContent = session.ref;
      const team = host.teams.find((entry) => entry.id === session.teamId);
      item.append(ref, document.createTextNode(' · '));
      item.appendChild(
        App.el(
          'span',
          'session-team',
          team ? team.name : 'unassigned'
        )
      );
      item.appendChild(
        App.el('span', 'tiny muted', App.timeAgo(session.lastSeen))
      );
      dom.sessionList.appendChild(item);
    }
  }

  function renderEndWinner() {
    const previous = dom.endWinnerSelect.value;
    dom.endWinnerSelect.innerHTML = '';
    const draw = document.createElement('option');
    draw.value = 'draw';
    draw.textContent = 'Draw';
    dom.endWinnerSelect.appendChild(draw);
    for (const team of host.teams) {
      const option = document.createElement('option');
      option.value = team.id;
      option.textContent = team.name;
      dom.endWinnerSelect.appendChild(option);
    }
    if (previous) {
      const exists = Array.from(dom.endWinnerSelect.options).some(
        (option) => option.value === previous
      );
      if (exists) dom.endWinnerSelect.value = previous;
    }
  }

  async function refresh() {
    try {
      host = await App.api('/api/host/state');
      render();
    } catch (err) {
      if (err.status === 403) {
        showLogin();
      } else {
        App.toast(err.message, 'error');
      }
    }
  }

  async function post(path, body = {}) {
    if (busy) return;
    setBusy(true);
    dom.message.textContent = '';
    try {
      await App.api(path, { method: 'POST', body });
      await refresh();
      return true;
    } catch (err) {
      const pending = err.data && err.data.pending;
      if (pending && pending.length) {
        dom.message.textContent = `Still waiting for: ${pending
          .map((team) => team.name)
          .join(', ')}.`;
      }
      App.toast(err.message, 'error');
      return false;
    } finally {
      setBusy(false);
      if (host) render();
    }
  }

  async function releaseTeam(team) {
    const ok = await App.confirmDialog({
      title: `Release ${team.name}?`,
      message:
        'The browser session will be detached from the team and returned to team selection. Their submitted orders for the current night stay in place.',
      confirmLabel: 'Release team',
      danger: true
    });
    if (!ok) return;
    if (await post('/api/host/release', { teamId: team.id })) {
      App.toast(`${team.name} released.`, 'success');
    }
  }

  async function login(event) {
    event.preventDefault();
    const password = dom.password.value;
    if (!password) return;
    try {
      await App.api('/api/host/login', {
        method: 'POST',
        body: { password }
      });
      dom.password.value = '';
      showShell();
      await refresh();
      App.toast('Host console unlocked.', 'success');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  dom.loginForm.addEventListener('submit', login);

  dom.logout.addEventListener('click', async () => {
    try {
      await App.api('/api/host/logout', { method: 'POST', body: {} });
    } catch (_) {
      /* ignore */
    }
    window.location.reload();
  });

  dom.btnStart.addEventListener('click', async () => {
    const ok = await App.confirmDialog({
      title: 'Start the game?',
      message:
        'This resets all snow, energy, structures, thefts and history, then opens Night 1. Team assignments are kept.',
      confirmLabel: 'Start game'
    });
    if (ok && (await post('/api/host/start'))) {
      App.toast('Night 1 is open.', 'success');
    }
  });

  dom.btnOpen.addEventListener('click', () => post('/api/host/open'));

  dom.btnClose.addEventListener('click', () => post('/api/host/close'));

  dom.btnResolve.addEventListener('click', async () => {
    const ok = await App.confirmDialog({
      title: `Resolve Night ${host.round}?`,
      message:
        'The server will validate every secret order, roll the weather, apply melting and protections, record thefts and reveal the results. This cannot be undone.',
      confirmLabel: 'Resolve night'
    });
    if (ok && (await post('/api/host/resolve'))) {
      App.toast('Night resolved. Weather and results revealed.', 'success');
    }
  });

  dom.btnNext.addEventListener('click', async () => {
    const ok = await App.confirmDialog({
      title: 'Open the next night?',
      message:
        'The scoreboard and results will remain visible, but any open accusation windows will close and new orders can be submitted.',
      confirmLabel: 'Next night'
    });
    if (ok && (await post('/api/host/next'))) {
      App.toast('Next night is open.', 'success');
    }
  });

  dom.btnEnd.addEventListener('click', async () => {
    const alive = host.teams.filter((team) => team.alive);
    const auto =
      alive.length === 1 ? `${alive[0].name} wins` : 'recorded as a draw';
    const ok = await App.confirmDialog({
      title: 'End the game now?',
      message: `This immediately ends the game and shows the victory screen. With the current board it will be ${auto}.`,
      confirmLabel: 'End game',
      danger: true
    });
    if (ok && (await post('/api/host/end'))) {
      App.toast('Game ended.', 'success');
    }
  });

  dom.btnReset.addEventListener('click', async () => {
    const ok = await App.confirmDialog({
      title: 'Reset all resources?',
      message:
        'Resets every team to full snow and 50 energy, clears structures, thefts, proposals, shelters, weather and history, and returns to the lobby. Team assignments are kept.',
      confirmLabel: 'Reset resources',
      danger: true
    });
    if (ok && (await post('/api/host/reset'))) {
      App.toast('Game reset. Assignments kept.', 'success');
    }
  });

  dom.btnNew.addEventListener('click', async () => {
    const ok = await App.confirmDialog({
      title: 'Create a brand-new game?',
      message:
        'All teams are released, decorations are cleared, and every player must claim a team again. This cannot be undone.',
      confirmLabel: 'New game',
      danger: true
    });
    if (ok && (await post('/api/host/new'))) {
      App.toast('New game created. Teams can claim again.', 'success');
    }
  });

  dom.btnAssign.addEventListener('click', async () => {
    const sessionRef = dom.sessionSelect.value;
    const teamId = dom.assignTeamSelect.value;
    if (!sessionRef) {
      App.toast('Choose a player session first.', 'error');
      return;
    }
    if (!teamId) {
      App.toast('Choose a team.', 'error');
      return;
    }
    if (await post('/api/host/assign', { sessionRef, teamId })) {
      App.toast('Session assigned.', 'success');
    }
  });

  dom.btnEndDeclared.addEventListener('click', async () => {
    const winner = dom.endWinnerSelect.value;
    const label =
      winner === 'draw'
        ? 'a draw'
        : (host.teams.find((team) => team.id === winner) || {}).name || winner;
    const ok = await App.confirmDialog({
      title: 'End and declare a result?',
      message: `The game will end immediately and the victory screen will announce ${label}.`,
      confirmLabel: 'End game',
      danger: true
    });
    if (ok && (await post('/api/host/end', { winner }))) {
      App.toast('Game ended.', 'success');
    }
  });

  async function boot() {
    try {
      serverInfo = await App.api('/api/server-info');
      renderShare();
    } catch (_) {
      serverInfo = null;
    }

    try {
      const me = await App.api('/api/me');
      if (me.role === 'host') {
        showShell();
        await refresh();
      } else {
        showLogin();
      }
    } catch (err) {
      showLogin();
      App.toast(err.message, 'error');
    }

    socket = App.connectSocket();
    if (socket) {
      socket.on('host-state', (next) => {
        host = next;
        render();
      });
      socket.on('connect', () => {
        if (host) refresh();
      });
      socket.on('disconnect', () => {
        App.toast('Host connection lost — reconnecting…', 'error', 2500);
      });
    }
  }

  boot();
})();
