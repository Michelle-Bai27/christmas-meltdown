'use strict';

(() => {
  App.initSnowfall(34);

  const grid = document.getElementById('teamGrid');
  const banner = document.getElementById('claimBanner');
  const phasePill = document.getElementById('phasePill');
  let me = null;
  let publicState = null;
  let busy = false;

  function renderBanner() {
    banner.innerHTML = '';
    if (me && me.teamId) {
      const team = (publicState && publicState.teams || []).find(
        (item) => item.id === me.teamId
      );
      banner.hidden = false;
      banner.style.setProperty('--team', team ? team.color : '#f4c96b');

      const text = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = `You are ${me.teamName || `Team ${me.teamId}`}`;
      text.appendChild(strong);
      const note = document.createElement('span');
      note.className = 'small muted';
      note.style.display = 'block';
      note.textContent =
        'This browser session is locked to your team, so you cannot accidentally control another.';
      text.appendChild(note);

      const enter = document.createElement('a');
      enter.className = 'btn btn-gold';
      enter.href = '/game.html';
      enter.textContent = 'Enter your game page →';

      banner.append(text, enter);
    } else {
      banner.hidden = true;
    }
  }

  function renderTeams() {
    if (!publicState) return;
    phasePill.textContent = publicState.phaseLabel || 'Lobby';
    grid.innerHTML = '';

    const teams = publicState.teams || [];
    for (const team of teams) {
      const card = document.createElement('article');
      card.className = 'team-card';
      card.style.setProperty('--team-color', team.color);
      card.style.setProperty('--team-accent', team.accent || '#fff');
      card.style.setProperty(
        '--team-glow',
        `${hexToRgba(team.color, 0.24)}`
      );
      if (me && me.teamId === team.id) card.classList.add('is-mine');
      if (team.claimed && (!me || me.teamId !== team.id)) card.classList.add('is-taken');

      const monogram = document.createElement('div');
      monogram.className = 'team-monogram';
      monogram.textContent = team.id;

      const snowman = document.createElement('div');
      snowman.className = 'card-snowman';
      snowman.innerHTML = App.snowmanSVG({
        decorations: ['hat', 'scarf', 'carrot', 'sticks', 'buttons'],
        scarfColor: team.color,
        accent: team.accent
      });

      const title = document.createElement('h2');
      title.textContent = team.name;

      const status = document.createElement('div');
      status.className = 'team-status';
      if (me && me.teamId === team.id) {
        status.textContent = 'This is your team.';
      } else if (team.claimed) {
        status.textContent = 'Taken by another player.';
      } else if (!team.alive) {
        status.textContent = 'Eliminated — still claimable for spectating.';
      } else {
        status.textContent = team.snow != null
          ? `Open · ${team.snow} snow on the board`
          : 'Open to claim.';
      }

      const actions = document.createElement('div');
      actions.className = 'team-actions';

      if (me && me.teamId === team.id) {
        const enter = document.createElement('a');
        enter.className = 'btn btn-gold btn-block';
        enter.href = '/game.html';
        enter.textContent = 'Enter game';
        actions.appendChild(enter);
      } else {
        const button = document.createElement('button');
        button.className = 'btn btn-block ' + (team.claimed ? 'btn-ghost' : 'btn-primary');
        button.textContent = team.claimed
          ? 'Taken'
          : me && me.teamId
            ? 'Already controlling a team'
            : `Claim ${team.name}`;
        button.disabled = Boolean(team.claimed) || Boolean(me && me.teamId) || busy;
        button.addEventListener('click', () => claim(team.id, button));
        actions.appendChild(button);
      }

      const note = document.createElement('div');
      note.className = 'tiny-note';
      if (me && me.teamId && me.teamId !== team.id) {
        note.textContent = 'Release your current team with the host first.';
      } else if (team.claimed && (!me || me.teamId !== team.id)) {
        note.textContent = 'Ask the host if this player has left.';
      }

      card.append(monogram, snowman, title, status, actions, note);
      grid.appendChild(card);
    }
  }

  function hexToRgba(hex, alpha) {
    const value = String(hex || '').replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(value)) return `rgba(255,255,255,${alpha})`;
    const num = parseInt(value, 16);
    return `rgba(${num >> 16}, ${(num >> 8) & 255}, ${num & 255}, ${alpha})`;
  }

  async function claim(teamId, button) {
    if (busy) return;
    busy = true;
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Claiming…';
    try {
      await App.api(`/api/teams/${encodeURIComponent(teamId)}/claim`, {
        method: 'POST',
        body: {}
      });
      window.location.href = '/game.html';
    } catch (err) {
      busy = false;
      button.disabled = false;
      button.textContent = original;
      App.toast(err.message, 'error');
      await load();
    }
  }

  async function load() {
    try {
      const [meData, state] = await Promise.all([
        App.api('/api/me'),
        App.api('/api/state')
      ]);
      me = meData;
      publicState = state;
      renderBanner();
      renderTeams();
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  const socket = App.connectSocket();
  if (socket) {
    socket.on('state', (state) => {
      publicState = state;
      renderBanner();
      renderTeams();
    });
  }

  load();
})();
