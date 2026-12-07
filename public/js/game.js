'use strict';

(() => {
  App.initSnowfall(30);

  const dom = {
    phasePill: document.getElementById('phasePill'),
    teamPill: document.getElementById('teamPill'),
    snowValue: document.getElementById('snowValue'),
    energyValue: document.getElementById('energyValue'),
    snowMax: document.querySelector('.resource-snow small'),
    energyMax: document.querySelector('.resource-energy small'),
    snowmanView: document.getElementById('snowmanView'),
    meltStatus: document.getElementById('meltStatus'),
    protectionChips: document.getElementById('protectionChips'),
    decorateChips: document.getElementById('decorateChips'),
    actionGrid: document.getElementById('actionGrid'),
    actionsRemaining: document.getElementById('actionsRemaining'),
    cooperationBlock: document.getElementById('cooperationBlock'),
    projection: document.getElementById('projection'),
    submitActions: document.getElementById('submitActions'),
    submittedNote: document.getElementById('submittedNote'),
    nightBanner: document.getElementById('nightBanner'),
    notificationsList: document.getElementById('notificationsList'),
    notificationCount: document.getElementById('notificationCount'),
    privateNotes: document.getElementById('privateNotes'),
    scoreboardList: document.getElementById('scoreboardList'),
    sheltersPanel: document.getElementById('sheltersPanel'),
    sheltersList: document.getElementById('sheltersList'),
    eventFeed: document.getElementById('eventFeed'),
    victoryOverlay: document.getElementById('victoryOverlay'),
    victoryKicker: document.getElementById('victoryKicker'),
    victoryTitle: document.getElementById('victoryTitle'),
    victoryTeam: document.getElementById('victoryTeam'),
    victorySnowman: document.getElementById('victorySnowman'),
    victoryMessage: document.getElementById('victoryMessage'),
    dismissVictory: document.getElementById('dismissVictory'),
    confettiLayer: document.getElementById('confettiLayer'),
    revealOverlay: document.getElementById('revealOverlay'),
    revealWeather: document.getElementById('revealWeather'),
    revealTitle: document.getElementById('revealTitle'),
    revealResources: document.getElementById('revealResources'),
    revealSections: document.getElementById('revealSections'),
    dismissReveal: document.getElementById('dismissReveal'),
    showReveal: document.getElementById('showReveal')
  };

  let cfg = null;
  let me = null;
  let pub = null;
  let priv = null;
  let socket = null;
  let selected = [];
  let selectionRound = null;
  let selectionInitialized = false;
  let victoryShown = false;
  let coopChoice = '';
  let hasConnectedOnce = false;
  let snowmanDragging = false;

  function teamById(id) {
    return (pub && pub.teams ? pub.teams : []).find((team) => team.id === id) || null;
  }

  function myTeam() {
    return priv ? priv.team : null;
  }

  function editable() {
    return Boolean(priv && priv.phase === 'submitting' && priv.team.alive);
  }

  function actionLabel(action) {
    if (!action) return '';
    if (action.type === 'collect') return `Collect ${action.amount} snow`;
    if (action.type === 'steal') {
      const target = teamById(action.target);
      return `Steal ${action.amount} from ${target ? target.name : action.target}`;
    }
    if (action.type === 'umbrella') return 'Build umbrella';
    if (action.type === 'igloo') return 'Build igloo';
    if (action.type === 'rest') return 'Rest';
    return action.type;
  }

  function selectedOf(type) {
    return selected.find((action) => action.type === type) || null;
  }

  function selectionCost(list) {
    let snowSpent = 0;
    let snowGain = 0;
    let energySpent = 0;
    let energyGain = 0;
    let stealGain = 0;
    for (const action of list) {
      if (action.type === 'collect') {
        snowGain += Number(action.amount) || 0;
        energySpent += (Number(action.amount) || 0) * cfg.collect.energyPerSnow;
      } else if (action.type === 'umbrella') {
        snowSpent += cfg.umbrella.snowCost;
        energySpent += cfg.umbrella.energyCost;
      } else if (action.type === 'igloo') {
        snowSpent += cfg.igloo.snowCost;
        energySpent += cfg.igloo.energyCost;
      } else if (action.type === 'rest') {
        energyGain += cfg.rest.energyGain;
      } else if (action.type === 'steal') {
        energySpent += cfg.steal.energyCost;
        stealGain += Number(action.amount) || 0;
      }
    }
    return { snowSpent, snowGain, energySpent, energyGain, stealGain };
  }

  function stealTarget(action) {
    if (!action || !priv) return null;
    return (priv.stealTargets || []).find((target) => target.id === action.target) || null;
  }

  function localError(list) {
    if (!priv || !priv.team) return 'Loading…';
    if (!list.length) return 'Choose at least one action.';
    if (list.length > cfg.game.actionsPerNight) return 'Choose at most two actions.';
    const types = list.map((action) => action.type);
    if (new Set(types).size !== types.length) return 'Choose two different actions.';
    if (types.includes('rest') && list.length > 1) {
      return 'Rest uses the whole night and cannot be combined.';
    }
    if (types.includes('umbrella') && priv.team.hasUmbrella) {
      return 'Your team already owns an umbrella.';
    }
    if (types.includes('igloo') && priv.team.hasIgloo) {
      return 'Your team already owns an igloo.';
    }
    const cost = selectionCost(list);
    if (cost.snowSpent > priv.team.snow) {
      return `That costs ${cost.snowSpent} snow, but you only have ${priv.team.snow}.`;
    }
    if (cost.energySpent > priv.team.energy) {
      return `That costs ${cost.energySpent} energy, but you only have ${priv.team.energy}.`;
    }
    for (const action of list) {
      if (action.type !== 'steal') continue;
      const target = stealTarget(action);
      if (!target) return 'Choose a valid team to steal from.';
      if (target.blocked) return `${target.name}: ${target.blockedReason}.`;
      const amount = Number(action.amount);
      if (
        !Number.isFinite(amount) ||
        amount < cfg.steal.minAmount ||
        amount > target.maxAmount
      ) {
        return `Choose a theft amount between ${cfg.steal.minAmount} and ${target.maxAmount}.`;
      }
    }
    return null;
  }

  function setSelected(next) {
    selected = next.map((action) => ({ ...action }));
    renderActions();
    renderProjection();
    renderSubmission();
  }

  function addOrToggle(action) {
    if (!editable()) return;
    const existing = selectedOf(action.type);
    if (existing) {
      setSelected(selected.filter((item) => item.type !== action.type));
      return;
    }
    if (action.type === 'rest') {
      setSelected([{ type: 'rest' }]);
      return;
    }
    const base = selected.filter((item) => item.type !== 'rest');
    if (base.length >= cfg.game.actionsPerNight) {
      App.toast('You already selected two actions for this night.', 'error');
      return;
    }
    const candidate = [...base, action];
    const error = localError(candidate);
    if (error) {
      App.toast(error, 'error');
      return;
    }
    setSelected(candidate);
  }

  function chooseCollect(amount) {
    if (!editable()) return;
    const base = selected.filter(
      (item) => item.type !== 'collect' && item.type !== 'rest'
    );
    const candidate = [...base, { type: 'collect', amount }];
    const error = localError(candidate);
    if (error) {
      App.toast(error, 'error');
      return;
    }
    setSelected(candidate);
  }

  function defaultCollectAmount() {
    for (const amount of cfg.collect.amounts) {
      const candidate = [
        ...selected.filter((item) => item.type !== 'collect' && item.type !== 'rest'),
        { type: 'collect', amount }
      ];
      if (!localError(candidate)) return amount;
    }
    return null;
  }

  function defaultStealAction() {
    const target = (priv.stealTargets || []).find(
      (item) => !item.blocked && item.maxAmount >= cfg.steal.minAmount
    );
    if (!target) return null;
    const amount = Math.min(
      cfg.steal.maxAmount,
      Math.max(cfg.steal.minAmount, target.maxAmount)
    );
    return { type: 'steal', target: target.id, amount };
  }

  function canAddCandidate(action) {
    const base = selected.filter((item) => item.type !== action.type && item.type !== 'rest');
    if (base.length >= cfg.game.actionsPerNight) return 'Two actions already selected.';
    const candidate = [...base, action];
    return localError(candidate);
  }

  function renderHeader() {
    if (!pub) return;
    dom.phasePill.textContent = pub.phaseLabel || 'Lobby';
    dom.phasePill.classList.toggle('pill--live', pub.phase === 'submitting');
    if (priv) {
      dom.teamPill.textContent = `● ${priv.team.name}`;
      dom.teamPill.style.color = priv.team.color;
      dom.teamPill.style.borderColor = priv.team.color;
    }
  }

  function renderResources() {
    if (!priv || !cfg) return;
    dom.snowValue.textContent = String(priv.team.snow);
    dom.energyValue.textContent = String(priv.team.energy);
    if (dom.snowMax) dom.snowMax.textContent = ` / ${cfg.game.maxSnow}`;
    if (dom.energyMax) dom.energyMax.textContent = ` / ${cfg.game.maxEnergy}`;
  }

  function renderSnowman() {
    if (!priv || snowmanDragging) return;
    App.renderInteractiveSnowman(dom.snowmanView, {
      decorations: priv.team.decorations,
      anchors: cfg.decorations.anchors,
      scarfColor: priv.team.color,
      accent: priv.team.accent,
      melting: priv.meltingStatus,
      energy: priv.team.energy,
      maxEnergy: cfg.game.maxEnergy,
      snow: priv.team.snow,
      maxSnow: cfg.game.maxSnow,
      hasUmbrella: priv.team.hasUmbrella,
      hasIgloo: priv.team.hasIgloo,
      shelter:
        priv.shelters && priv.shelters.length
          ? { color: priv.shelters[0].otherTeamColor }
          : null,
      editable: true,
      onDragState: (dragging) => {
        snowmanDragging = dragging;
      },
      onChange: (decorations) => {
        priv.team.decorations = decorations;
        saveDecorations(decorations);
        renderDecorations();
      }
    });
    dom.meltStatus.textContent = priv.meltingStatus;
    dom.meltStatus.className = `melt-status ${App.statusClass(priv.meltingStatus)}`;
    dom.meltStatus.title = 'Melting condition based on your private energy';
  }

  function renderProtection() {
    dom.protectionChips.innerHTML = '';
    if (!priv) return;
    if (priv.team.hasUmbrella) {
      dom.protectionChips.appendChild(
        App.el('span', 'chip chip--gold', '☂ Umbrella · sunny shield')
      );
    }
    if (priv.team.hasIgloo) {
      dom.protectionChips.appendChild(
        App.el('span', 'chip chip--green', '⌂ Igloo · wind shield')
      );
    }
    for (const shelter of priv.shelters || []) {
      dom.protectionChips.appendChild(
        App.el(
          'span',
          'chip chip--green',
          `🤝 Shelter with ${shelter.otherTeamName} · ${shelter.nightsRemaining} night${
            shelter.nightsRemaining === 1 ? '' : 's'
          }`
        )
      );
    }
    if (!dom.protectionChips.children.length) {
      dom.protectionChips.appendChild(
        App.el('span', 'chip', 'No protection yet')
      );
    }
  }

  function renderDecorations() {
    if (!priv || !cfg) return;
    dom.decorateChips.innerHTML = '';
    const decorations = priv.team.decorations || [];
    const counts = {};
    for (const item of decorations) {
      counts[item.type] = (counts[item.type] || 0) + 1;
    }
    for (const key of cfg.decorations.allowed) {
      const count = counts[key] || 0;
      const chip = App.el(
        'button',
        `decor-chip${count ? ' active' : ''}`,
        `${cfg.decorations.labels[key] || key}${count ? ` ×${count}` : ' +'}`
      );
      chip.type = 'button';
      chip.title = `Add another ${cfg.decorations.labels[key] || key}`;
      chip.addEventListener('click', () => addDecoration(key));
      dom.decorateChips.appendChild(chip);
    }
    if (decorations.length) {
      const clear = App.el('button', 'decor-chip decor-clear', 'Clear all');
      clear.type = 'button';
      clear.addEventListener('click', clearDecorations);
      dom.decorateChips.appendChild(clear);
    }
  }

  function addDecoration(type) {
    if (!priv || !cfg) return;
    const decorations = priv.team.decorations || [];
    const next = [
      ...decorations,
      App.makeCosmeticInstance(type, decorations, cfg.decorations.anchors)
    ];
    priv.team.decorations = next;
    renderSnowman();
    renderDecorations();
    saveDecorations(next);
  }

  async function clearDecorations() {
    const ok = await App.confirmDialog({
      title: 'Clear all decorations?',
      message: 'This removes every accessory from your snowman. It has no effect on the game.',
      confirmLabel: 'Clear decorations',
      danger: true
    });
    if (!ok) return;
    priv.team.decorations = [];
    renderSnowman();
    renderDecorations();
    saveDecorations([]);
  }

  async function saveDecorations(decorations) {
    try {
      const result = await App.api('/api/team/decorations', {
        method: 'POST',
        body: { decorations }
      });
      if (priv && Array.isArray(result.decorations)) {
        priv.team.decorations = result.decorations;
        renderSnowman();
        renderDecorations();
      }
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  function makeActionCard({ type, icon, title, desc, costPills, selected: isSelected, disabled, badge, body }) {
    const card = App.el(
      'article',
      `action-card${isSelected ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`
    );
    card.dataset.action = type;

    const check = App.el('div', 'action-check', isSelected ? '✓' : '');
    const top = App.el('div', 'action-top');
    const iconEl = App.el('div', 'action-icon', icon);
    const text = App.el('div');
    const titleEl = App.el('div', 'action-title');
    titleEl.appendChild(document.createTextNode(title));
    if (badge) titleEl.appendChild(App.el('span', 'badge badge--gold', badge));
    const descEl = App.el('div', 'action-desc', desc);
    text.append(titleEl, descEl);

    const cost = App.el('div', 'action-cost');
    for (const pill of costPills) {
      cost.appendChild(App.el('span', `cost-pill ${pill.className || ''}`, pill.text));
    }
    text.appendChild(cost);
    top.append(iconEl, text);
    card.append(check, top);
    if (body) card.appendChild(body);
    return card;
  }

  function renderActions() {
    if (!priv || !cfg) return;
    dom.actionGrid.innerHTML = '';
    if (!editable()) {
      // keep cards visible but inert
    }

    // ---------- Collect ----------
    const collect = selectedOf('collect');
    const defaultAmount = defaultCollectAmount();
    const collectCandidate = collect || (defaultAmount ? { type: 'collect', amount: defaultAmount } : null);
    const collectError = collectCandidate ? canAddCandidate(collectCandidate) : 'No collect amount fits right now.';
    const collectDisabled = !collect && (Boolean(collectError) || !editable());
    const collectBody = App.el('div', 'action-controls');
    const chips = App.el('div', 'amount-chips');
    for (const amount of cfg.collect.amounts) {
      const candidate = [
        ...selected.filter((item) => item.type !== 'collect' && item.type !== 'rest'),
        { type: 'collect', amount }
      ];
      const error = localError(candidate);
      const chip = App.el(
        'button',
        `amount-chip${collect && collect.amount === amount ? ' active' : ''}`,
        `+${amount}`
      );
      chip.type = 'button';
      chip.disabled = Boolean(error) || !editable();
      chip.title = error || `Gain ${amount} snow for ${amount} energy`;
      chip.addEventListener('click', (event) => {
        event.stopPropagation();
        chooseCollect(amount);
      });
      chips.appendChild(chip);
    }
    collectBody.appendChild(chips);
    if (!collect && defaultAmount == null) {
      const reason =
        priv.team.energy < Math.min(...cfg.collect.amounts)
          ? 'Not enough energy to collect snow.'
          : 'Your current orders leave no room for another action.';
      collectBody.appendChild(App.el('div', 'action-note', reason));
    } else if (!collect && priv.team.snow >= cfg.game.maxSnow) {
      collectBody.appendChild(
        App.el(
          'div',
          'action-note',
          `Snow is already at maximum — any snow collected tonight is capped at ${cfg.game.maxSnow}.`
        )
      );
    }
    const collectCard = makeActionCard({
      type: 'collect',
      icon: '❄️',
      title: 'Collect Snow',
      desc: 'Gather fresh snow. The energy cost equals the snow collected.',
      costPills: collect
        ? [
            { text: `+${collect.amount} snow`, className: 'cost-pill--snow' },
            { text: `−${collect.amount} energy`, className: 'cost-pill--energy' }
          ]
        : [
            { text: '+5 to +20 snow', className: 'cost-pill--snow' },
            { text: 'energy 1:1', className: 'cost-pill--energy' }
          ],
      selected: Boolean(collect),
      disabled: collectDisabled,
      body: collectBody
    });
    if (!collectDisabled) {
      collectCard.addEventListener('click', () => {
        if (!editable()) return;
        if (collect) {
          setSelected(selected.filter((item) => item.type !== 'collect'));
        } else if (defaultAmount != null) {
          chooseCollect(defaultAmount);
        }
      });
    }
    dom.actionGrid.appendChild(collectCard);

    // ---------- Umbrella ----------
    const umbrella = selectedOf('umbrella');
    const umbrellaCandidate = canAddCandidate({ type: 'umbrella' });
    const umbrellaDisabled = !umbrella && (Boolean(umbrellaCandidate) || !editable());
    const umbrellaCard = makeActionCard({
      type: 'umbrella',
      icon: '☂️',
      title: 'Build an Umbrella',
      desc: `Permanent. Blocks ${cfg.umbrella.protection.sunnySnowLossReduction} sunny snow loss and ${cfg.umbrella.protection.windEnergyLossReduction} wind energy loss.`,
      costPills: [
        { text: `−${cfg.umbrella.snowCost} snow`, className: 'cost-pill--snow' },
        { text: `−${cfg.umbrella.energyCost} energy`, className: 'cost-pill--energy' }
      ],
      selected: Boolean(umbrella),
      disabled: umbrellaDisabled,
      badge: priv.team.hasUmbrella ? 'Built' : null
    });
    if (!umbrellaDisabled) {
      umbrellaCard.addEventListener('click', () => addOrToggle({ type: 'umbrella' }));
    }
    dom.actionGrid.appendChild(umbrellaCard);

    // ---------- Igloo ----------
    const igloo = selectedOf('igloo');
    const iglooCandidate = canAddCandidate({ type: 'igloo' });
    const iglooDisabled = !igloo && (Boolean(iglooCandidate) || !editable());
    const iglooCard = makeActionCard({
      type: 'igloo',
      icon: '⛺',
      title: 'Build an Igloo',
      desc: `Permanent. Blocks ${cfg.igloo.protection.sunnySnowLossReduction} sunny snow loss and ${cfg.igloo.protection.windEnergyLossReduction} wind energy loss.`,
      costPills: [
        { text: `−${cfg.igloo.snowCost} snow`, className: 'cost-pill--snow' },
        { text: `−${cfg.igloo.energyCost} energy`, className: 'cost-pill--energy' }
      ],
      selected: Boolean(igloo),
      disabled: iglooDisabled,
      badge: priv.team.hasIgloo ? 'Built' : null
    });
    if (!iglooDisabled) {
      iglooCard.addEventListener('click', () => addOrToggle({ type: 'igloo' }));
    }
    dom.actionGrid.appendChild(iglooCard);

    // ---------- Steal ----------
    const steal = selectedOf('steal');
    const defaultSteal = defaultStealAction();
    const stealCandidate = steal || defaultSteal;
    const stealError = stealCandidate ? canAddCandidate(stealCandidate) : 'No valid target right now.';
    const stealDisabled = !steal && (Boolean(stealError) || !editable());
    let stealBody = null;
    if (steal) {
      const target = stealTarget(steal);
      stealBody = App.el('div', 'action-controls');
      const controls = App.el('div', 'steal-controls');

      const targetRow = App.el('div', 'steal-row');
      targetRow.appendChild(App.el('label', null, 'Target'));
      const select = document.createElement('select');
      select.className = 'select';
      for (const option of priv.stealTargets || []) {
        const opt = document.createElement('option');
        opt.value = option.id;
        opt.disabled = option.blocked;
        opt.textContent = option.blocked
          ? `${option.name} — ${option.blockedReason}`
          : `${option.name} (${option.snow} snow)`;
        if (option.id === steal.target) opt.selected = true;
        select.appendChild(opt);
      }
      select.addEventListener('click', (event) => event.stopPropagation());
      select.addEventListener('change', (event) => {
        event.stopPropagation();
        const nextTarget = (priv.stealTargets || []).find(
          (item) => item.id === event.target.value
        );
        if (!nextTarget || nextTarget.blocked) return;
        steal.target = nextTarget.id;
        steal.amount = Math.min(
          cfg.steal.maxAmount,
          Math.max(cfg.steal.minAmount, Math.min(steal.amount, nextTarget.maxAmount))
        );
        renderActions();
        renderProjection();
      });
      targetRow.appendChild(select);
      controls.appendChild(targetRow);

      const maxAmount = target
        ? Math.max(cfg.steal.minAmount, target.maxAmount)
        : cfg.steal.maxAmount;
      const range = document.createElement('input');
      range.type = 'range';
      range.className = 'range';
      range.min = String(cfg.steal.minAmount);
      range.max = String(maxAmount);
      range.step = '1';
      range.value = String(Math.min(Math.max(steal.amount, cfg.steal.minAmount), maxAmount));
      range.disabled = !target || target.blocked;
      range.addEventListener('click', (event) => event.stopPropagation());
      range.addEventListener('input', (event) => {
        steal.amount = Number(event.target.value);
        const summary = document.querySelector('[data-steal-amount]');
        if (summary) summary.textContent = String(steal.amount);
        renderProjection();
      });
      controls.appendChild(range);

      const summary = App.el('div', 'steal-summary');
      const left = App.el('span');
      left.append(document.createTextNode('Steal '));
      left.appendChild(
        App.el('strong', null, String(steal.amount))
      );
      left.lastChild.dataset.stealAmount = 'true';
      left.appendChild(document.createTextNode(' snow'));
      summary.appendChild(left);
      summary.appendChild(
        App.el('span', null, `Max ${target ? target.maxAmount : 0}`)
      );
      controls.appendChild(summary);
      stealBody.appendChild(controls);
    }
    const stealCard = makeActionCard({
      type: 'steal',
      icon: '🧤',
      title: 'Steal Snow',
      desc: 'Secretly take snow from a rival. The victim is notified tomorrow and may accuse a team.',
      costPills: [
        { text: `−${cfg.steal.energyCost} energy`, className: 'cost-pill--energy' },
        { text: '5–20 snow', className: 'cost-pill--snow' },
        { text: 'max ½ target' }
      ],
      selected: Boolean(steal),
      disabled: stealDisabled,
      body: stealBody
    });
    if (!stealCard.classList.contains('is-disabled')) {
      stealCard.addEventListener('click', (event) => {
        if (event.target.closest('.action-controls')) return;
        if (!editable()) return;
        if (steal) {
          setSelected(selected.filter((item) => item.type !== 'steal'));
        } else if (defaultSteal) {
          addOrToggle(defaultSteal);
        }
      });
    }
    dom.actionGrid.appendChild(stealCard);

    // ---------- Rest ----------
    const rest = selectedOf('rest');
    const restCard = makeActionCard({
      type: 'rest',
      icon: '😴',
      title: 'Rest',
      desc: `Recover ${cfg.rest.energyGain} energy. Rest uses the entire night — no other actions.`,
      costPills: [{ text: `+${cfg.rest.energyGain} energy`, className: 'cost-pill--energy' }],
      selected: Boolean(rest),
      disabled: !editable(),
      body: null
    });
    if (!restCard.classList.contains('is-disabled')) {
      restCard.addEventListener('click', () => {
        if (rest) setSelected([]);
        else setSelected([{ type: 'rest' }]);
      });
    }
    dom.actionGrid.appendChild(restCard);
  }

  function renderProjection() {
    if (!priv || !cfg) return;
    const canEdit = editable();
    const count = selected.length;
    if (selectedOf('rest')) {
      dom.actionsRemaining.textContent = 'Rest selected · whole night';
    } else {
      dom.actionsRemaining.textContent =
        count === 0
          ? `${cfg.game.actionsPerNight} actions remaining`
          : `${cfg.game.actionsPerNight - count} of ${cfg.game.actionsPerNight} actions remaining`;
    }

    const error = count ? localError(selected) : null;
    const cost = selectionCost(selected);
    const projectedSnow = Math.max(
      0,
      Math.min(cfg.game.maxSnow, priv.team.snow + cost.snowGain - cost.snowSpent + cost.stealGain)
    );
    const projectedEnergy = Math.max(
      0,
      Math.min(cfg.game.maxEnergy, priv.team.energy + cost.energyGain - cost.energySpent)
    );

    dom.projection.innerHTML = '';
    const values = App.el('div', 'projection-values');
    if (count) {
      values.appendChild(
        App.el('span', null, `After orders: ❄ ${projectedSnow} · ⚡ ${projectedEnergy}`)
      );
      if (cost.stealGain) {
        values.appendChild(
          App.el('span', 'tiny muted', `+${cost.stealGain} snow if the theft lands`)
        );
      }
    } else {
      values.appendChild(
        App.el('span', null, 'Choose up to two different actions for tonight.')
      );
    }
    dom.projection.appendChild(values);
    const note = App.el(
      'span',
      'tiny muted',
      'Preview only — melting and weather are applied by the host at resolution.'
    );
    dom.projection.appendChild(note);
    if (error) {
      dom.projection.appendChild(App.el('span', 'tiny', `⚠ ${error}`));
    }

    dom.submitActions.disabled = !canEdit || !count || Boolean(error);
    dom.submitActions.textContent = priv.submission
      ? 'Update orders'
      : 'Lock in actions';
  }

  function renderSubmission() {
    if (!priv) return;
    dom.submittedNote.innerHTML = '';
    if (priv.phase === 'lobby') {
      dom.submittedNote.textContent =
        'The game has not started yet. The host will open the first night.';
      return;
    }
    if (!priv.submission) {
      const text = priv.phase === 'submitting'
        ? 'Orders not submitted yet. Your choices stay private until the night is resolved.'
        : 'No orders were submitted for this night.';
      dom.submittedNote.textContent = text;
      return;
    }
    const time = new Date(priv.submission.submittedAt).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
    const line = App.el('div', 'small muted', `Orders submitted at ${time}.`);
    if (priv.phase === 'submitting') {
      line.textContent += ' You can update them until the host closes orders.';
    } else if (priv.phase === 'closed') {
      line.textContent += ' Orders are locked while the host resolves the night.';
    } else {
      line.textContent = `Your orders for Night ${priv.round} (${time}).`;
    }
    dom.submittedNote.appendChild(line);
    const chips = App.el('div');
    for (const action of priv.submission.actions) {
      chips.appendChild(App.el('span', 'chip', actionLabel(action)));
    }
    dom.submittedNote.appendChild(chips);
  }

  function renderNightBanner() {
    if (!pub || !priv) return;
    if (priv.phase === 'reveal') {
      dom.nightBanner.hidden = true;
      return;
    }
    const parts = [];
    if (!priv.team.alive) {
      parts.push(
        App.el(
          'div',
          'small',
          '💀 Your snowman has melted. You can still watch the final scoreboard and public events.'
        )
      );
    }

    const headline = App.el('div');
    const strong = App.el('strong');
    if (pub.phase === 'lobby') {
      strong.textContent = 'The game has not started yet.';
      headline.appendChild(strong);
      headline.appendChild(
        document.createTextNode(' The host will open Night 1 when all teams are ready.')
      );
    } else if (pub.phase === 'submitting') {
      strong.textContent = `Night ${pub.round} · orders are open.`;
      headline.appendChild(strong);
      headline.appendChild(
        document.createTextNode(' Choose one or two different actions, or rest for the whole night.')
      );
    } else if (pub.phase === 'closed') {
      strong.textContent = `Night ${pub.round} · orders are locked.`;
      headline.appendChild(strong);
      headline.appendChild(
        document.createTextNode(' The host is resolving the night. Watch the scoreboard for the reveal.')
      );
    } else if (pub.phase === 'ended') {
      strong.textContent = 'The game is over.';
      headline.appendChild(strong);
      if (pub.winner && pub.winner !== 'draw') {
        const winner = teamById(pub.winner);
        headline.appendChild(
          document.createTextNode(` ${winner ? winner.name : pub.winner} is the last snowman standing.`)
        );
      } else {
        headline.appendChild(document.createTextNode(' The winter claimed every snowman.'));
      }
    }
    parts.push(headline);

    dom.nightBanner.innerHTML = '';
    parts.forEach((part) => dom.nightBanner.appendChild(part));
    dom.nightBanner.hidden = false;
  }

  let revealStateKey = null;
  let revealForced = false;

  function revealKey(result) {
    return `meltdown-reveal-${result.resolvedAt || result.night}`;
  }

  function revealDismissed(result) {
    try {
      return window.localStorage.getItem(revealKey(result)) === '1';
    } catch (_) {
      return false;
    }
  }

  function openReveal(force) {
    if (!priv || !priv.lastResult) return;
    if (force) revealForced = true;
    renderRevealContent();
    dom.revealOverlay.hidden = false;
    dom.revealOverlay.classList.add('is-open');
  }

  function closeReveal() {
    if (priv && priv.lastResult) {
      try {
        window.localStorage.setItem(revealKey(priv.lastResult), '1');
      } catch (_) {
        /* storage may be unavailable */
      }
    }
    revealForced = false;
    dom.revealOverlay.classList.remove('is-open');
    dom.revealOverlay.hidden = true;
    renderVictory();
  }

  function deltaText(value) {
    if (!value) return '±0';
    return value > 0 ? `+${value}` : String(value);
  }

  function deltaClass(value) {
    if (value > 0) return 'is-up';
    if (value < 0) return 'is-down';
    return 'is-flat';
  }

  function resourceRow(icon, label, before, after, delta) {
    const row = App.el('div', 'reveal-resource');
    row.appendChild(App.el('span', 'reveal-resource-label', `${icon} ${label}`));
    const values = App.el('span', 'reveal-resource-values');
    values.appendChild(App.el('span', 'reveal-before', String(before)));
    values.appendChild(App.el('span', 'reveal-arrow', '→'));
    values.appendChild(App.el('span', 'reveal-after', String(after)));
    row.appendChild(values);
    row.appendChild(
      App.el('span', `reveal-delta ${deltaClass(delta)}`, deltaText(delta))
    );
    return row;
  }

  function renderRevealContent() {
    if (!priv || !priv.lastResult) return;
    const result = priv.lastResult;

    dom.revealTitle.textContent = `Night ${result.night} results`;

    dom.revealWeather.innerHTML = '';
    dom.revealWeather.appendChild(
      App.el('span', 'reveal-weather-icon', result.weather.icon)
    );
    const weatherBox = App.el('div', 'reveal-weather-text');
    weatherBox.appendChild(
      App.el('div', 'reveal-weather-title', result.weather.label)
    );
    weatherBox.appendChild(
      App.el('div', 'reveal-weather-blurb', result.weather.blurb)
    );
    weatherBox.appendChild(
      App.el('div', 'reveal-weather-effect', result.weather.effect)
    );
    dom.revealWeather.appendChild(weatherBox);

    dom.revealResources.innerHTML = '';
    dom.revealResources.appendChild(
      resourceRow(
        '❄',
        'Snow',
        result.before.snow,
        result.after.snow,
        result.snowDelta
      )
    );
    dom.revealResources.appendChild(
      resourceRow(
        '⚡',
        'Energy',
        result.before.energy,
        result.after.energy,
        result.energyDelta
      )
    );

    dom.revealSections.innerHTML = '';
    const outcome = App.el(
      'div',
      `reveal-outcome ${result.eliminated ? 'is-out' : 'is-alive'}`,
      result.eliminated
        ? '💀 Your snowman melted away this night.'
        : result.after.alive
          ? '⛄ Your snowman survived the night.'
          : 'Your snowman is out of the game.'
    );
    dom.revealSections.appendChild(outcome);

    if (result.meltLoss) {
      dom.revealSections.appendChild(
        App.el(
          'div',
          'reveal-melt',
          `Ordinary melting from energy: −${result.meltLoss} snow`
        )
      );
    }

    const addSection = (icon, title, items) => {
      if (!items.length) return;
      const block = App.el('div', 'reveal-section');
      block.appendChild(App.el('div', 'reveal-section-head', `${icon} ${title}`));
      const list = App.el('ul', 'reveal-list');
      for (const text of items) list.appendChild(App.el('li', null, text));
      block.appendChild(list);
      dom.revealSections.appendChild(block);
    };

    addSection(
      '🧤',
      'Theft',
      (result.thefts || []).map((theft) =>
        theft.role === 'victim'
          ? `Someone stole ${theft.amount} snow from your snowman.`
          : `Your raid on ${theft.otherTeamName} took ${theft.amount} snow.`
      )
    );

    addSection(
      '🤝',
      'Shared shelter',
      (result.shelters || []).map((shelter) =>
        shelter.status === 'built'
          ? `Your shared shelter with ${shelter.otherTeamName} was built.`
          : `Your shared shelter with ${shelter.otherTeamName} could not be built — not enough snow or energy.`
      )
    );

    addSection(
      '⚖️',
      'Accusations',
      (result.accusations || []).map((entry) => {
        if (entry.role === 'accuser') {
          return entry.correct
            ? `You accused ${entry.accusedName} — correct. ${entry.transferred} snow returned to you.`
            : `You accused ${entry.accusedName} — incorrect. No compensation.`;
        }
        return entry.correct
          ? `${entry.accuserName} correctly accused you. ${entry.transferred} snow was returned to them.`
          : `${entry.accuserName} accused you — incorrect. Nothing happened.`;
      })
    );

    addSection(
      '💀',
      'Eliminations',
      (result.eliminations || []).map((entry) =>
        entry.self ? 'Your snowman melted away.' : `${entry.name}'s snowman melted.`
      )
    );

    if (!dom.revealSections.querySelector('.reveal-section')) {
      dom.revealSections.appendChild(
        App.el('div', 'reveal-quiet', 'A quiet night — nothing else happened.')
      );
    }
  }

  function renderReveal() {
    if (!priv || !dom.revealOverlay) return;
    const result = priv.lastResult;
    const inWindow =
      Boolean(result) && (priv.phase === 'reveal' || priv.phase === 'ended');
    if (dom.showReveal) dom.showReveal.hidden = !inWindow;
    if (!inWindow) {
      revealForced = false;
      dom.revealOverlay.classList.remove('is-open');
      dom.revealOverlay.hidden = true;
      return;
    }

    const key = revealKey(result);
    if (key !== revealStateKey) {
      revealStateKey = key;
      revealForced = false;
    }

    if (!revealForced && revealDismissed(result)) {
      dom.revealOverlay.classList.remove('is-open');
      dom.revealOverlay.hidden = true;
      return;
    }

    renderRevealContent();
    dom.revealOverlay.hidden = false;
    dom.revealOverlay.classList.add('is-open');
  }

  function renderScoreboard() {
    if (!pub) return;
    dom.scoreboardList.innerHTML = '';
    for (const team of pub.teams) {
      const row = App.el(
        'div',
        `score-row${me && me.teamId === team.id ? ' is-me' : ''}${team.alive ? '' : ' is-out'}`
      );
      const teamBox = App.el('div', 'score-team');
      const dot = App.el('span', 'team-dot');
      dot.style.setProperty('--dot', team.color);
      teamBox.appendChild(dot);
      teamBox.appendChild(App.el('span', 'score-team-name', team.name));
      if (me && me.teamId === team.id) {
        teamBox.appendChild(App.el('span', 'badge badge--gold', 'You'));
      }

      const snow = App.el('span', 'score-snow');
      snow.appendChild(document.createTextNode(String(team.snow)));
      snow.appendChild(App.el('small', null, ` / ${pub.maxSnow}`));

      let badge;
      if (pub.winner === team.id) {
        badge = App.el('span', 'badge badge--gold', 'Winner');
      } else if (!team.alive) {
        badge = App.el('span', 'badge badge--bad', 'Out');
      } else {
        badge = App.el('span', 'badge badge--good', 'Alive');
      }

      row.append(teamBox, snow, badge);
      dom.scoreboardList.appendChild(row);
    }
  }

  function renderNotifications() {
    if (!priv) return;
    dom.notificationsList.innerHTML = '';
    dom.privateNotes.innerHTML = '';
    const thefts = priv.thefts || [];
    const pending = thefts.filter((item) => item.canAccuse).length;
    dom.notificationCount.textContent = pending
      ? `${pending} accusation${pending === 1 ? '' : 's'} open`
      : '';

    if (!thefts.length) {
      dom.notificationsList.appendChild(
        App.el('div', 'notifications-empty', 'No thefts against your snowman. Yet.')
      );
    }

    for (const theft of thefts) {
      const card = App.el(
        'div',
        `notification-card${theft.resolved ? ' is-resolved' : ''}`
      );
      const title = App.el(
        'div',
        'notification-title',
        `🧤 Someone stole ${theft.amount} snow points from your snowman!`
      );
      card.appendChild(title);
      card.appendChild(
        App.el('p', null, `Night ${theft.night} · your report arrived the following morning.`)
      );

      if (theft.resolved) {
        let resultText;
        if (theft.correct) {
          resultText = `You accused ${theft.accusedName} — correct! ${theft.transferred} snow came back to your snowman.`;
        } else {
          resultText = `You accused ${theft.accusedName} — incorrect. No compensation was awarded.`;
        }
        card.appendChild(
          App.el(
            'div',
            `notification-result ${theft.correct ? 'correct' : 'incorrect'}`,
            resultText
          )
        );
      } else if (theft.canAccuse) {
        card.appendChild(
          App.el(
            'p',
            null,
            'Accuse one of the other three teams. If you are right, the thief must return twice the stolen amount. If you are wrong, nothing happens.'
          )
        );
        const row = App.el('div', 'accuse-row');
        for (const team of pub.teams) {
          if (team.id === priv.team.id) continue;
          const button = App.el('button', 'btn btn-ghost', `Accuse ${team.name}`);
          button.type = 'button';
          button.addEventListener('click', () => accuse(theft, team));
          row.appendChild(button);
        }
        card.appendChild(row);
      } else if (theft.windowClosed) {
        card.appendChild(
          App.el('p', null, 'The accusation window has closed for this theft.')
        );
      }
      dom.notificationsList.appendChild(card);
    }

    const notes = (priv.events || []).filter(
      (event) => event.type !== 'theft' && event.type !== 'accusation'
    );
    if (notes.length) {
      const heading = App.el('div', 'event-meta', 'Private notes');
      heading.style.padding = '8px 16px 4px';
      dom.privateNotes.appendChild(heading);
      const feed = App.el('div', 'event-feed');
      feed.style.maxHeight = '220px';
      feed.style.padding = '0 12px 8px';
      for (const event of notes.slice(0, 10)) {
        feed.appendChild(App.renderEvent(event));
      }
      dom.privateNotes.appendChild(feed);
    }
  }

  async function accuse(theft, team) {
    const ok = await App.confirmDialog({
      title: `Accuse ${team.name}?`,
      message:
        'If they are the thief, they must return twice the stolen amount. If you are wrong, you receive no compensation. The result is announced publicly.',
      confirmLabel: `Accuse ${team.name}`,
      danger: true
    });
    if (!ok) return;
    try {
      await App.api(`/api/thefts/${theft.id}/accuse`, {
        method: 'POST',
        body: { teamId: team.id }
      });
      App.toast('Accusation submitted.', 'success');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  function renderShelters() {
    if (!priv) return;
    const shelters = priv.shelters || [];
    dom.sheltersPanel.hidden = shelters.length === 0;
    dom.sheltersList.innerHTML = '';
    for (const shelter of shelters) {
      const item = App.el('div', 'shelter-item');
      const label = App.el('span');
      label.appendChild(document.createTextNode('🤝 With '));
      label.appendChild(App.el('strong', null, shelter.otherTeamName));
      item.appendChild(label);
      item.appendChild(
        App.el(
          'span',
          'small muted',
          `${shelter.nightsRemaining} night${shelter.nightsRemaining === 1 ? '' : 's'} of protection left`
        )
      );
      dom.sheltersList.appendChild(item);
    }
  }

  function renderCooperation() {
    if (!priv || !cfg) return;
    dom.cooperationBlock.innerHTML = '';
    const head = App.el('div', 'cooperation-head');
    const title = App.el('h3');
    title.appendChild(document.createTextNode('🤝 Shared Shelter'));
    const badge = App.el('span', 'badge', 'Optional');
    title.appendChild(badge);
    head.appendChild(title);
    head.appendChild(
      App.el(
        'span',
        'tiny muted',
        `${cfg.cooperation.snowCost} snow + ${cfg.cooperation.energyCost} energy each · ${cfg.cooperation.durationNights} nights`
      )
    );
    dom.cooperationBlock.appendChild(head);
    dom.cooperationBlock.appendChild(
      App.el(
        'div',
        'action-note',
        `Blocks ${cfg.cooperation.protection.sunnySnowLossReduction} sunny snow loss and ${cfg.cooperation.protection.windEnergyLossReduction} wind energy loss. Both teams must agree in the same night.`
      )
    );

    if (priv.phase === 'submitting' && priv.team.alive) {
      const row = App.el('div', 'coop-propose');
      const select = document.createElement('select');
      select.className = 'select';
      if (!coopChoice) coopChoice = '';
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Choose a team…';
      select.appendChild(placeholder);
      for (const team of pub.teams) {
        if (team.id === priv.team.id || !team.alive) continue;
        const option = document.createElement('option');
        option.value = team.id;
        option.textContent = team.name;
        if (team.id === coopChoice) option.selected = true;
        select.appendChild(option);
      }
      select.disabled = !priv.canAffordCooperation;
      select.addEventListener('change', () => {
        coopChoice = select.value;
      });
      const button = App.el('button', 'btn btn-ghost', 'Send proposal');
      button.type = 'button';
      button.disabled = !priv.canAffordCooperation;
      button.addEventListener('click', () => propose(select.value));
      row.append(select, button);
      dom.cooperationBlock.appendChild(row);
      if (!priv.canAffordCooperation) {
        dom.cooperationBlock.appendChild(
          App.el(
            'div',
            'action-note',
            `You need ${cfg.cooperation.snowCost} snow and ${cfg.cooperation.energyCost} energy to join a shared shelter.`
          )
        );
      }
    }

    const incoming = (priv.proposals && priv.proposals.incoming) || [];
    const outgoing = (priv.proposals && priv.proposals.outgoing) || [];
    if (incoming.length || outgoing.length) {
      const list = App.el('div', 'proposal-list');
      for (const proposal of incoming) {
        list.appendChild(proposalRow(proposal, 'incoming'));
      }
      for (const proposal of outgoing) {
        list.appendChild(proposalRow(proposal, 'outgoing'));
      }
      dom.cooperationBlock.appendChild(list);
    } else if (priv.phase !== 'submitting') {
      dom.cooperationBlock.appendChild(
        App.el('div', 'action-note', 'No cooperation talks involving your team this night.')
      );
    }
  }

  function proposalRow(proposal, direction) {
    const row = App.el('div', 'proposal');
    const text = App.el('div');
    const who =
      direction === 'incoming'
        ? `${proposal.fromName} → you`
        : `You → ${proposal.toName}`;
    text.appendChild(App.el('div', null, who));
    text.appendChild(
      App.el(
        'span',
        `proposal-status proposal-status--${proposal.status}`,
        proposal.status
      )
    );
    row.appendChild(text);
    if (direction === 'incoming' && proposal.canRespond) {
      const actions = App.el('div', 'proposal-actions');
      const accept = App.el('button', 'btn btn-success btn-sm', 'Accept');
      accept.type = 'button';
      accept.addEventListener('click', () => respond(proposal, true));
      const decline = App.el('button', 'btn btn-ghost btn-sm', 'Decline');
      decline.type = 'button';
      decline.addEventListener('click', () => respond(proposal, false));
      actions.append(accept, decline);
      row.appendChild(actions);
    }
    return row;
  }

  async function propose(to) {
    if (!to) {
      App.toast('Choose a team to propose a shared shelter.', 'error');
      return;
    }
    try {
      await App.api('/api/cooperation/propose', {
        method: 'POST',
        body: { to }
      });
      coopChoice = '';
      App.toast('Proposal sent. It stays private until both teams agree.', 'success');
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  async function respond(proposal, accept) {
    if (accept) {
      const ok = await App.confirmDialog({
        title: `Accept ${proposal.fromName}'s shelter?`,
        message: `Each team pays ${cfg.cooperation.snowCost} snow and ${cfg.cooperation.energyCost} energy when the night resolves. The shared shelter lasts ${cfg.cooperation.durationNights} nights.`,
        confirmLabel: 'Accept',
        danger: false
      });
      if (!ok) return;
    }
    try {
      await App.api(`/api/cooperation/${proposal.id}/respond`, {
        method: 'POST',
        body: { accept }
      });
      App.toast(
        accept ? 'Shared shelter accepted.' : 'Proposal declined.',
        accept ? 'success' : 'info'
      );
    } catch (err) {
      App.toast(err.message, 'error');
    }
  }

  function renderEvents() {
    if (!pub) return;
    App.renderEventFeed(
      dom.eventFeed,
      pub.events,
      'The winter is quiet… for now.'
    );
  }

  function renderVictory() {
    if (!pub) return;
    if (pub.phase !== 'ended') {
      dom.victoryOverlay.classList.remove('is-open');
      victoryShown = false;
      dom.confettiLayer.innerHTML = '';
      return;
    }
    if (
      dom.revealOverlay &&
      dom.revealOverlay.classList.contains('is-open')
    ) {
      return;
    }
    if (victoryShown) return;
    victoryShown = true;
    dom.confettiLayer.innerHTML = '';
    const winner = pub.winner && pub.winner !== 'draw' ? teamById(pub.winner) : null;

    if (winner) {
      dom.victoryKicker.textContent =
        pub.aliveCount === 1 ? 'The last snowman standing' : 'Host decision';
      dom.victoryTitle.textContent = 'Victory';
      dom.victoryTeam.textContent = `${winner.name} wins!`;
      dom.victoryMessage.textContent = winner.alive
        ? `A surviving snowman with ${winner.snow} snow. The long winter belongs to ${winner.name}.`
        : `The host declared ${winner.name} the winner of this winter.`;
      App.renderSnowman(dom.victorySnowman, {
        decorations: ['hat', 'scarf', 'carrot', 'sticks', 'buttons', 'lights'],
        scarfColor: winner.color,
        accent: winner.accent,
        melting: winner.alive ? 'Stable' : 'Critical'
      });
      makeConfetti();
    } else if (pub.aliveCount > 0) {
      dom.victoryKicker.textContent = 'Host decision';
      dom.victoryTitle.textContent = 'Draw';
      dom.victoryTeam.textContent = 'The winter ends in a draw';
      dom.victoryMessage.textContent = `The host ended the game as a draw with ${pub.aliveCount} snowman${
        pub.aliveCount === 1 ? '' : 's'
      } still standing.`;
      App.renderSnowman(dom.victorySnowman, {
        decorations: ['hat', 'scarf', 'carrot', 'sticks'],
        scarfColor: '#6b7c88',
        accent: '#9fb7c9',
        melting: 'Stable'
      });
    } else {
      dom.victoryKicker.textContent = 'No snowmen remain';
      dom.victoryTitle.textContent = 'Draw';
      dom.victoryTeam.textContent = 'The winter claimed them all';
      dom.victoryMessage.textContent =
        'Every remaining snowman melted on the same night. Nobody wins this winter.';
      App.renderSnowman(dom.victorySnowman, {
        decorations: ['hat', 'scarf', 'carrot', 'sticks'],
        scarfColor: '#6b7c88',
        accent: '#9fb7c9',
        melting: 'Critical'
      });
    }
    dom.victoryOverlay.classList.add('is-open');
  }

  function makeConfetti() {
    const colors = ['#f4c96b', '#d84747', '#8fd8ff', '#6fce9a', '#ffffff', '#d9c2f5'];
    for (let i = 0; i < 64; i += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDuration = `${3.6 + Math.random() * 3.6}s`;
      piece.style.animationDelay = `${-Math.random() * 6}s`;
      piece.style.setProperty('--sway', `${(Math.random() - 0.5) * 180}px`);
      piece.style.opacity = String(0.55 + Math.random() * 0.45);
      dom.confettiLayer.appendChild(piece);
    }
  }

  function renderAll() {
    if (!priv || !pub || !cfg) return;
    renderHeader();
    renderResources();
    renderSnowman();
    renderProtection();
    renderDecorations();
    renderActions();
    renderProjection();
    renderSubmission();
    renderNightBanner();
    renderReveal();
    renderScoreboard();
    renderNotifications();
    renderShelters();
    renderCooperation();
    renderEvents();
    renderVictory();
  }

  function handlePrivate(next) {
    if (!next) {
      window.location.replace('/teams.html');
      return;
    }
    const localDecorations =
      snowmanDragging && priv ? priv.team.decorations : null;
    priv = next;
    if (cfg) {
      priv.team.decorations = App.normalizeDecorations(
        priv.team.decorations,
        cfg.decorations.anchors
      );
    }
    if (localDecorations) priv.team.decorations = localDecorations;
    if (!selectionInitialized || selectionRound !== priv.round) {
      selectionInitialized = true;
      selectionRound = priv.round;
      selected = (priv.submission && priv.submission.actions
        ? priv.submission.actions
        : []
      ).map((action) => ({ ...action }));
    }
    if (priv.phase === 'lobby') {
      victoryShown = false;
    }
    renderAll();
  }

  async function submitActions() {
    if (!editable() || !selected.length) return;
    const error = localError(selected);
    if (error) {
      App.toast(error, 'error');
      return;
    }
    dom.submitActions.disabled = true;
    dom.submitActions.textContent = 'Submitting…';
    try {
      const result = await App.api('/api/team/submit', {
        method: 'POST',
        body: { actions: selected }
      });
      selected = (result.actions || []).map((action) => ({ ...action }));
      App.toast('Orders locked in for tonight.', 'success');
      renderActions();
      renderProjection();
      renderSubmission();
    } catch (err) {
      App.toast(err.message, 'error');
      renderProjection();
    }
  }

  async function load() {
    try {
      const [config, meData, publicState] = await Promise.all([
        App.api('/api/config'),
        App.api('/api/me'),
        App.api('/api/state')
      ]);
      cfg = config;
      me = meData;
      pub = publicState;
      if (!me.teamId) {
        window.location.replace('/teams.html');
        return;
      }
      const privateState = await App.api('/api/team/state');
      handlePrivate(privateState);
      renderScoreboard();
      renderEvents();

      socket = App.connectSocket();
      if (socket) {
        socket.on('state', (next) => {
          pub = next;
          renderHeader();
          renderNightBanner();
          renderScoreboard();
          renderEvents();
          renderVictory();
        });
        socket.on('team-state', (next) => {
          handlePrivate(next);
        });
        socket.on('connect', async () => {
          if (hasConnectedOnce) {
            try {
              const privateState = await App.api('/api/team/state');
              handlePrivate(privateState);
            } catch (_) {
              /* the next broadcast will recover */
            }
          } else {
            hasConnectedOnce = true;
          }
        });
        socket.on('disconnect', () => {
          App.toast('Connection lost — reconnecting…', 'error', 2500);
        });
      }
    } catch (err) {
      App.toast(err.message, 'error');
      if (err.status === 403) {
        window.location.replace('/teams.html');
      }
    }
  }

  dom.submitActions.addEventListener('click', submitActions);
  dom.showReveal.addEventListener('click', () => openReveal(true));
  dom.dismissReveal.addEventListener('click', closeReveal);
  dom.dismissVictory.addEventListener('click', () => {
    dom.victoryOverlay.classList.remove('is-open');
  });

  load();
})();
