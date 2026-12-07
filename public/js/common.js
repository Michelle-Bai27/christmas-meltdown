'use strict';

/* Shared helpers for all pages. */

const App = (() => {
  let snowmanCounter = 0;

  async function api(path, options = {}) {
    const opts = { credentials: 'same-origin', ...options };
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }
    const response = await fetch(path, opts);
    let data = null;
    try {
      data = await response.json();
    } catch (_) {
      data = null;
    }
    if (!response.ok) {
      const error = new Error(
        (data && data.error) || `Request failed (${response.status})`
      );
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function qs(selector, root = document) {
    return root.querySelector(selector);
  }

  function qsa(selector, root = document) {
    return Array.from(root.querySelectorAll(selector));
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function initSnowfall(count = 42) {
    if (document.getElementById('snowfall')) return;
    const layer = el('div');
    layer.id = 'snowfall';
    layer.setAttribute('aria-hidden', 'true');
    const pieces = ['❄', '❅', '❆', '✦'];
    for (let i = 0; i < count; i += 1) {
      const flake = el('span', 'snowflake', pieces[i % pieces.length]);
      const size = 7 + Math.random() * 12;
      flake.style.left = `${Math.random() * 100}%`;
      flake.style.fontSize = `${size}px`;
      flake.style.opacity = String(0.22 + Math.random() * 0.55);
      flake.style.animationDuration = `${9 + Math.random() * 15}s`;
      flake.style.animationDelay = `${-Math.random() * 22}s`;
      flake.style.setProperty('--drift', `${(Math.random() - 0.5) * 140}px`);
      layer.appendChild(flake);
    }
    document.body.prepend(layer);
  }

  function connectSocket() {
    if (typeof io !== 'function') return null;
    return io({ transports: ['websocket', 'polling'] });
  }

  function toast(message, type = 'info', duration = 4200) {
    let stack = document.querySelector('.toast-stack');
    if (!stack) {
      stack = el('div', 'toast-stack');
      stack.setAttribute('role', 'status');
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    const item = el(
      'div',
      `toast${type === 'error' ? ' toast--error' : type === 'success' ? ' toast--success' : ''}`,
      message
    );
    stack.appendChild(item);
    window.setTimeout(() => {
      item.style.opacity = '0';
      item.style.transform = 'translateY(6px)';
      item.style.transition = 'opacity .2s ease, transform .2s ease';
      window.setTimeout(() => item.remove(), 240);
    }, duration);
  }

  function confirmDialog({
    title = 'Are you sure?',
    message = '',
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false
  } = {}) {
    return new Promise((resolve) => {
      const layer = el('div', 'modal-layer is-open');
      const modal = el('div', 'modal');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');

      const heading = el('h2', null, title);
      const body = el('p', null, message);
      const actions = el('div', 'modal-actions');
      const cancel = el('button', 'btn btn-ghost', cancelLabel);
      const confirm = el(
        'button',
        `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
        confirmLabel
      );
      actions.append(cancel, confirm);
      modal.append(heading, body, actions);
      layer.appendChild(modal);
      document.body.appendChild(layer);
      confirm.focus();

      const close = (value) => {
        document.removeEventListener('keydown', onKey);
        layer.remove();
        resolve(value);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') close(false);
        if (event.key === 'Enter') close(true);
      };
      cancel.addEventListener('click', () => close(false));
      confirm.addEventListener('click', () => close(true));
      layer.addEventListener('click', (event) => {
        if (event.target === layer) close(false);
      });
      document.addEventListener('keydown', onKey);
    });
  }

  function statusClass(label) {
    const value = String(label || '').toLowerCase();
    if (value === 'stable') return 'status-stable';
    if (value === 'melting faster') return 'status-melting-faster';
    if (value === 'melting quickly') return 'status-melting-quickly';
    return 'status-critical';
  }

  function timeAgo(iso) {
    if (!iso) return '';
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return '';
    const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
    if (seconds < 45) return 'just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  function snowmanSVG(options = {}) {
    const decorations = new Set(options.decorations || []);
    const scarfColor = options.scarfColor || '#c93c3c';
    const melting = String(options.melting || 'Stable').toLowerCase();
    const accent = options.accent || '#d7f2ff';
    const prefix = `sm${++snowmanCounter}`;
    const svgClass = options.className ? ` class="${options.className}"` : '';
    const critical = melting === 'critical';
    const quick = melting === 'melting quickly';

    const energy = Number(options.energy);
    const maxEnergy = Number(options.maxEnergy) || 50;
    const energyRatio = Number.isFinite(energy)
      ? Math.max(0, Math.min(1, energy / maxEnergy))
      : 1;
    const mood =
      options.mood || (energyRatio <= 0.25 ? 'grim' : energyRatio <= 0.6 ? 'tired' : 'happy');
    const hasUmbrella = Boolean(options.hasUmbrella);
    const hasIgloo = Boolean(options.hasIgloo);
    const shelter = options.shelter || null;
    const shelterColor = shelter && shelter.color ? shelter.color : '#9bc4d8';

    const drips = critical
      ? `
        <ellipse cx="160" cy="356" rx="104" ry="18" fill="rgba(126,196,227,.28)"/>
        <ellipse cx="160" cy="357" rx="66" ry="10" fill="rgba(161,221,246,.4)"/>
        <path d="M104 246 q-4 12 2 18 q7 6 12 -1 q4 -7 -2 -17z" fill="#bfe9fa" opacity=".9"/>
        <path d="M214 268 q-4 12 2 18 q7 6 12 -1 q4 -7 -2 -17z" fill="#bfe9fa" opacity=".9"/>
        <path d="M156 326 q-5 13 2 20 q8 6 13 -1 q5 -8 -2 -19z" fill="#bfe9fa" opacity=".85"/>
      `
      : quick
        ? `<ellipse cx="160" cy="357" rx="82" ry="12" fill="rgba(140,206,235,.24)"/>`
        : '';

    const lights = decorations.has('lights')
      ? `
        <g filter="url(#${prefix}-glow)">
          <circle cx="100" cy="318" r="4.4" fill="#ffcf6d"/>
          <circle cx="122" cy="332" r="4.2" fill="#ff7d7d"/>
          <circle cx="148" cy="341" r="4.2" fill="#8fe0ff"/>
          <circle cx="176" cy="341" r="4.2" fill="#b8f5a6"/>
          <circle cx="203" cy="332" r="4.2" fill="#ffcf6d"/>
          <circle cx="224" cy="317" r="4.4" fill="#ff7d7d"/>
        </g>
        <path d="M100 318 Q122 336 148 341 Q176 341 203 332 Q215 326 224 317"
          fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.4"/>
      `
      : '';

    const arms = decorations.has('sticks')
      ? `
        <g stroke="#6d4b2f" stroke-width="5" stroke-linecap="round" fill="none">
          <path d="M110 205 Q78 185 52 162"/>
          <path d="M78 185 L65 165"/>
          <path d="M210 205 Q242 183 268 160"/>
          <path d="M242 183 L256 163"/>
        </g>
      `
      : '';

    const buttons = decorations.has('buttons')
      ? `
        <g fill="#26313a">
          <circle cx="160" cy="196" r="4.2"/>
          <circle cx="160" cy="222" r="4.2"/>
          <circle cx="160" cy="276" r="4.6"/>
          <circle cx="160" cy="302" r="4.6"/>
        </g>
      `
      : '';

    const scarf = decorations.has('scarf')
      ? `
        <path d="M121 169 Q160 187 199 169 L195 184 Q160 202 125 184 Z"
          fill="url(#${prefix}-scarf)" stroke="rgba(80,10,10,.28)" stroke-width="1"/>
        <path d="M184 181 Q192 206 199 232 L182 235 Q177 210 170 190 Z"
          fill="url(#${prefix}-scarf)" stroke="rgba(80,10,10,.25)" stroke-width="1"/>
        <g stroke="${scarfColor}" stroke-width="3" stroke-linecap="round">
          <path d="M183 235 L180 246"/>
          <path d="M189 234 L188 246"/>
          <path d="M195 232 L197 243"/>
        </g>
      `
      : '';

    const hat = decorations.has('hat')
      ? `
        <g>
          <ellipse cx="160" cy="102" rx="55" ry="11" fill="#1c2830"/>
          <rect x="128" y="46" width="64" height="56" rx="7" fill="#23313b"/>
          <rect x="128" y="46" width="64" height="56" rx="7" fill="url(#${prefix}-hat)" opacity=".55"/>
          <rect x="128" y="85" width="64" height="10" fill="${scarfColor}"/>
          <ellipse cx="160" cy="46" rx="32" ry="7" fill="#2b3a45"/>
        </g>
      `
      : '';

    const carrot = decorations.has('carrot')
      ? `
        <path d="M158 141 L202 150 L158 157 Z" fill="url(#${prefix}-carrot)"
          stroke="#b95c22" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M168 146 L176 146" stroke="rgba(150,70,20,.35)" stroke-width="1"/>
      `
      : '';

    const shelterBack = shelter
      ? `
        <g class="structure-shelter">
          <path d="M18 132 L160 52 L302 132" fill="none" stroke="#8b6239"
            stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M18 132 L160 52 L302 132" fill="none" stroke="${shelterColor}"
            stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>
          <rect x="24" y="126" width="9" height="228" rx="4" fill="#8b6239"/>
          <rect x="287" y="126" width="9" height="228" rx="4" fill="#8b6239"/>
        </g>
      `
      : '';

    const iglooBack = hasIgloo
      ? `
        <g class="structure-igloo">
          <path d="M-14 354 A174 174 0 0 1 334 354 Z" fill="url(#${prefix}-igloo)"
            stroke="#a9d4e8" stroke-width="2"/>
          <path d="M52 306 Q160 286 268 306" fill="none"
            stroke="rgba(148,196,220,.55)" stroke-width="2"/>
          <path d="M76 252 Q160 230 244 252" fill="none"
            stroke="rgba(148,196,220,.5)" stroke-width="2"/>
          <path d="M110 198 Q160 182 210 198" fill="none"
            stroke="rgba(148,196,220,.45)" stroke-width="2"/>
          <path d="M160 198 L160 354" stroke="rgba(148,196,220,.35)" stroke-width="2"/>
          <path d="M106 290 L100 354" stroke="rgba(148,196,220,.35)" stroke-width="1.6"/>
          <path d="M214 290 L220 354" stroke="rgba(148,196,220,.35)" stroke-width="1.6"/>
        </g>
      `
      : '';

    const umbrella = hasUmbrella
      ? `
        <g class="structure-umbrella">
          <path d="M62 62 Q160 0 258 62 Q232 52 208 62 Q184 52 160 62 Q136 52 112 62 Q88 52 62 62 Z"
            fill="#3f78a8" stroke="#e8f7ff" stroke-width="2" stroke-linejoin="round"/>
          <path d="M160 62 L160 100" stroke="#7a5737" stroke-width="4" stroke-linecap="round"/>
          <circle cx="160" cy="56" r="3.4" fill="#ffd479"/>
        </g>
      `
      : '';

    const iglooFront = hasIgloo
      ? `
        <path d="M40 348 Q160 368 280 348 L280 360 Q160 380 40 360 Z"
          fill="#d9effb" opacity=".95" stroke="#a9d4e8" stroke-width="1.6"/>
      `
      : '';

    const cheeks =
      mood === 'happy'
        ? `
          <circle cx="126" cy="146" r="5.6" fill="rgba(255,150,150,.25)"/>
          <circle cx="194" cy="146" r="5.6" fill="rgba(255,150,150,.25)"/>
        `
        : `
          <circle cx="126" cy="146" r="5.6" fill="rgba(255,150,150,.13)"/>
          <circle cx="194" cy="146" r="5.6" fill="rgba(255,150,150,.13)"/>
        `;

    const face =
      mood === 'grim'
        ? `
          <g stroke="#24323c" stroke-linecap="round">
            <path d="M139 126 L153 131" stroke-width="2.8"/>
            <path d="M167 131 L181 126" stroke-width="2.8"/>
          </g>
          <circle cx="146" cy="136" r="3.2" fill="#24323c"/>
          <circle cx="174" cy="136" r="3.2" fill="#24323c"/>
          ${carrot}
          <path d="M148 158 Q160 147 172 158" fill="none" stroke="#3a4650"
            stroke-width="2.4" stroke-linecap="round"/>
          ${cheeks}
        `
        : mood === 'tired'
          ? `
            <g fill="none" stroke="#24323c" stroke-width="2.6" stroke-linecap="round">
              <path d="M140 132 Q146 128 152 132"/>
              <path d="M168 132 Q174 128 180 132"/>
            </g>
            ${carrot}
            <path d="M149 154 Q160 150 171 154" fill="none" stroke="#3a4650"
              stroke-width="2.4" stroke-linecap="round"/>
            ${cheeks}
          `
          : `
            <g>
              <circle cx="146" cy="132" r="4.6" fill="#24323c"/>
              <circle cx="174" cy="132" r="4.6" fill="#24323c"/>
              <circle cx="147.6" cy="130.4" r="1.4" fill="#ffffff" opacity=".85"/>
              <circle cx="175.6" cy="130.4" r="1.4" fill="#ffffff" opacity=".85"/>
            </g>
            ${carrot}
            <path d="M148 151 Q160 161 172 151" fill="none" stroke="#3a4650"
              stroke-width="2.4" stroke-linecap="round"/>
            ${cheeks}
          `;

    return `
      <svg${svgClass} viewBox="0 0 320 380" role="img" aria-label="Snowman" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="${prefix}-snow" cx="38%" cy="28%" r="78%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="58%" stop-color="#eefaff"/>
            <stop offset="100%" stop-color="#c9e6f5"/>
          </radialGradient>
          <radialGradient id="${prefix}-snow2" cx="34%" cy="24%" r="82%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="62%" stop-color="#f2fcff"/>
            <stop offset="100%" stop-color="#cfe9f6"/>
          </radialGradient>
          <radialGradient id="${prefix}-head" cx="36%" cy="24%" r="82%">
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="60%" stop-color="#f5fdff"/>
            <stop offset="100%" stop-color="#d5edf8"/>
          </radialGradient>
          <linearGradient id="${prefix}-scarf" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="${scarfColor}"/>
            <stop offset="100%" stop-color="${shade(scarfColor, -28)}"/>
          </linearGradient>
          <linearGradient id="${prefix}-carrot" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#f5a34b"/>
            <stop offset="100%" stop-color="#e07a24"/>
          </linearGradient>
          <linearGradient id="${prefix}-hat" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#4d6472"/>
            <stop offset="100%" stop-color="#18232b"/>
          </linearGradient>
          <linearGradient id="${prefix}-igloo" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#eaf8ff"/>
            <stop offset="100%" stop-color="#b7dcef"/>
          </linearGradient>
          <filter id="${prefix}-glow" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="2.4" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>

        ${drips}
        ${shelterBack}
        ${iglooBack}
        <ellipse cx="162" cy="356" rx="96" ry="15" fill="rgba(0,0,0,.28)"/>

        <g>
          <circle cx="160" cy="290" r="74" fill="url(#${prefix}-snow)" stroke="#bfe0f1" stroke-width="1.5"/>
          <circle cx="160" cy="205" r="55" fill="url(#${prefix}-snow2)" stroke="#c3e3f3" stroke-width="1.3"/>
          <circle cx="160" cy="138" r="42" fill="url(#${prefix}-head)" stroke="#c9e7f5" stroke-width="1.2"/>

          <path d="M96 300 q18 34 64 42" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="5"
            stroke-linecap="round" opacity=".55"/>
          <path d="M111 216 q12 24 40 32" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="4"
            stroke-linecap="round" opacity=".55"/>
          <path d="M132 122 q10 -14 28 -16" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="3.6"
            stroke-linecap="round" opacity=".6"/>

          ${arms}
          ${buttons}
          ${scarf}
          ${hat}

          ${face}

          ${lights}
        </g>

        ${umbrella}
        ${iglooFront}

        <g fill="${accent}" opacity=".85">
          <path d="M62 116 l2.1 5.4 5.4 2.1 -5.4 2.1 -2.1 5.4 -2.1 -5.4 -5.4 -2.1 5.4 -2.1z" opacity=".5"/>
          <path d="M258 96 l1.8 4.4 4.4 1.8 -4.4 1.8 -1.8 4.4 -1.8 -4.4 -4.4 -1.8 4.4 -1.8z" opacity=".45"/>
          <path d="M252 254 l1.5 3.8 3.8 1.5 -3.8 1.5 -1.5 3.8 -1.5 -3.8 -3.8 -1.5 3.8 -1.5z" opacity=".4"/>
          <path d="M70 262 l1.4 3.4 3.4 1.4 -3.4 1.4 -1.4 3.4 -1.4 -3.4 -3.4 -1.4 3.4 -1.4z" opacity=".4"/>
        </g>
      </svg>
    `;
  }

  function shade(hex, amount) {
    const value = String(hex).replace('#', '');
    if (!/^[0-9a-f]{6}$/i.test(value)) return hex;
    const num = parseInt(value, 16);
    const clamp = (n) => Math.max(0, Math.min(255, n));
    const r = clamp((num >> 16) + amount);
    const g = clamp(((num >> 8) & 0xff) + amount);
    const b = clamp((num & 0xff) + amount);
    return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
  }

  function normalizeDecorations(raw, anchors = {}) {
    if (!Array.isArray(raw)) return [];
    const result = [];
    const used = new Set();
    raw.forEach((item, index) => {
      const type =
        typeof item === 'string'
          ? item
          : item && typeof item.type === 'string'
            ? item.type
            : null;
      if (!type) return;
      const anchor = anchors[type] || { x: 160, y: 190 };
      const xRaw = typeof item === 'object' ? Number(item.x) : anchor.x;
      const yRaw = typeof item === 'object' ? Number(item.y) : anchor.y;
      const x = Math.max(0, Math.min(320, Number.isFinite(xRaw) ? xRaw : anchor.x));
      const y = Math.max(0, Math.min(380, Number.isFinite(yRaw) ? yRaw : anchor.y));
      let id = String(
        (typeof item === 'object' && item.id) ||
          `legacy-${type}-${index}`
      ).replace(/[^a-zA-Z0-9_-]/g, '');
      if (!id) id = `legacy-${type}-${index}`;
      if (used.has(id)) id = `${id}-${index}`;
      used.add(id);
      result.push({ id, type, x, y });
    });
    return result;
  }

  function makeCosmeticInstance(type, existing, anchors = {}) {
    const anchor = anchors[type] || { x: 160, y: 190 };
    const count = (existing || []).filter((item) => item.type === type).length;
    let x = anchor.x;
    let y = anchor.y;
    if (count > 0) {
      const angle = count * 1.15;
      const radius = 8 + ((count - 1) % 4) * 6;
      x += Math.cos(angle) * radius;
      y += Math.sin(angle) * radius;
    }
    x = Math.max(12, Math.min(308, x));
    y = Math.max(12, Math.min(368, y));
    return {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      type,
      x: Math.round(x),
      y: Math.round(y)
    };
  }

  function accessoryMarkup(type, prefix, scarfColor) {
    if (type === 'carrot') {
      return `
        <path d="M158 141 L202 150 L158 157 Z" fill="url(#${prefix}-carrot)"
          stroke="#b95c22" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M168 146 L176 146" stroke="rgba(150,70,20,.35)" stroke-width="1"/>
      `;
    }
    if (type === 'sticks') {
      return `
        <g stroke="#6d4b2f" stroke-width="5" stroke-linecap="round" fill="none">
          <path d="M110 205 Q78 185 52 162"/>
          <path d="M78 185 L65 165"/>
          <path d="M210 205 Q242 183 268 160"/>
          <path d="M242 183 L256 163"/>
        </g>
      `;
    }
    if (type === 'buttons') {
      return `
        <g fill="#26313a">
          <circle cx="160" cy="196" r="4.2"/>
          <circle cx="160" cy="222" r="4.2"/>
          <circle cx="160" cy="276" r="4.6"/>
          <circle cx="160" cy="302" r="4.6"/>
        </g>
      `;
    }
    if (type === 'scarf') {
      return `
        <path d="M121 169 Q160 187 199 169 L195 184 Q160 202 125 184 Z"
          fill="url(#${prefix}-scarf)" stroke="rgba(80,10,10,.28)" stroke-width="1"/>
        <path d="M184 181 Q192 206 199 232 L182 235 Q177 210 170 190 Z"
          fill="url(#${prefix}-scarf)" stroke="rgba(80,10,10,.25)" stroke-width="1"/>
        <g stroke="${scarfColor}" stroke-width="3" stroke-linecap="round">
          <path d="M183 235 L180 246"/>
          <path d="M189 234 L188 246"/>
          <path d="M195 232 L197 243"/>
        </g>
      `;
    }
    if (type === 'hat') {
      return `
        <g>
          <ellipse cx="160" cy="102" rx="55" ry="11" fill="#1c2830"/>
          <rect x="128" y="46" width="64" height="56" rx="7" fill="#23313b"/>
          <rect x="128" y="46" width="64" height="56" rx="7" fill="url(#${prefix}-hat)" opacity=".55"/>
          <rect x="128" y="85" width="64" height="10" fill="${scarfColor}"/>
          <ellipse cx="160" cy="46" rx="32" ry="7" fill="#2b3a45"/>
        </g>
      `;
    }
    if (type === 'lights') {
      return `
        <g filter="url(#${prefix}-glow)">
          <circle cx="100" cy="318" r="4.4" fill="#ffcf6d"/>
          <circle cx="122" cy="332" r="4.2" fill="#ff7d7d"/>
          <circle cx="148" cy="341" r="4.2" fill="#8fe0ff"/>
          <circle cx="176" cy="341" r="4.2" fill="#b8f5a6"/>
          <circle cx="203" cy="332" r="4.2" fill="#ffcf6d"/>
          <circle cx="224" cy="317" r="4.4" fill="#ff7d7d"/>
        </g>
        <path d="M100 318 Q122 336 148 341 Q176 341 203 332 Q215 326 224 317"
          fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.4"/>
      `;
    }
    return '';
  }

  function accessoryHitArea(type) {
    if (type === 'sticks') {
      return `<path class="cosmetic-hit cosmetic-hit--line"
        d="M110 205 Q78 185 52 162 M78 185 L65 165 M210 205 Q242 183 268 160 M242 183 L256 163"/>`;
    }
    if (type === 'carrot') {
      return `<rect class="cosmetic-hit" x="144" y="132" width="66" height="34" rx="9"/>`;
    }
    if (type === 'buttons') {
      return `<rect class="cosmetic-hit" x="149" y="184" width="22" height="130" rx="11"/>`;
    }
    if (type === 'scarf') {
      return `<rect class="cosmetic-hit" x="112" y="158" width="95" height="92" rx="14"/>`;
    }
    if (type === 'hat') {
      return `<rect class="cosmetic-hit" x="102" y="34" width="116" height="80" rx="14"/>`;
    }
    if (type === 'lights') {
      return `<rect class="cosmetic-hit" x="86" y="306" width="148" height="50" rx="14"/>`;
    }
    return '';
  }

  /**
   * Render a snowman plus draggable cosmetic copies.
   * Each decoration is { id, type, x, y } in the snowman's 320x380 space.
   */
  function renderInteractiveSnowman(container, options = {}) {
    const anchors = options.anchors || {};
    const decorations = normalizeDecorations(options.decorations, anchors);
    const scarfColor = options.scarfColor || '#c93c3c';
    const prefix = `cos${++snowmanCounter}`;
    const base = snowmanSVG({
      className: 'base-snowman',
      decorations: [],
      scarfColor,
      accent: options.accent,
      melting: options.melting,
      energy: options.energy,
      maxEnergy: options.maxEnergy,
      hasUmbrella: options.hasUmbrella,
      hasIgloo: options.hasIgloo,
      shelter: options.shelter
    });

    const groups = decorations
      .map((item) => {
        const anchor = anchors[item.type] || { x: 160, y: 190 };
        const dx = item.x - anchor.x;
        const dy = item.y - anchor.y;
        const safeId = String(item.id).replace(/"/g, '&quot;');
        return `
          <g class="cosmetic-group" data-cosmetic-id="${safeId}" data-type="${item.type}"
             transform="translate(${dx} ${dy})">
            <title>Drag to move — double-click to remove</title>
            ${accessoryMarkup(item.type, prefix, scarfColor)}
            ${accessoryHitArea(item.type)}
          </g>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="snowman-canvas">
        ${base}
        <svg class="cosmetic-layer" viewBox="0 0 320 380" preserveAspectRatio="xMidYMid meet"
             aria-label="Draggable snowman decorations">
          <defs>
            <linearGradient id="${prefix}-scarf" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="${scarfColor}"/>
              <stop offset="100%" stop-color="${shade(scarfColor, -28)}"/>
            </linearGradient>
            <linearGradient id="${prefix}-carrot" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stop-color="#f5a34b"/>
              <stop offset="100%" stop-color="#e07a24"/>
            </linearGradient>
            <linearGradient id="${prefix}-hat" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#4d6472"/>
              <stop offset="100%" stop-color="#18232b"/>
            </linearGradient>
            <filter id="${prefix}-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.4" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
          </defs>
          ${groups}
        </svg>
      </div>
    `;

    const snow = Number(options.snow);
    const maxSnow = Number(options.maxSnow);
    if (Number.isFinite(snow) && Number.isFinite(maxSnow) && maxSnow > 0) {
      const ratio = Math.max(0, Math.min(1, snow / maxSnow));
      const scale = 0.5 + 0.5 * ratio;
      const canvas = container.querySelector('.snowman-canvas');
      if (canvas) {
        canvas.style.transform = `scale(${scale.toFixed(3)})`;
        canvas.style.transformOrigin = '50% 100%';
      }
    }

    if (!options.editable) return;

    const layer = container.querySelector('.cosmetic-layer');
    if (!layer) return;

    let drag = null;

    const toSvgPoint = (clientX, clientY) => {
      const matrix = layer.getScreenCTM();
      if (!matrix) return { x: clientX, y: clientY };
      const point = layer.createSVGPoint();
      point.x = clientX;
      point.y = clientY;
      return point.matrixTransform(matrix.inverse());
    };

    const endDrag = (event) => {
      if (!drag) return;
      const finished = drag;
      drag = null;
      finished.group.classList.remove('dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      try {
        layer.releasePointerCapture(finished.pointerId);
      } catch (_) {
        /* pointer capture may already be released */
      }
      options.onDragState && options.onDragState(false);
      if (finished.moved) options.onChange && options.onChange(decorations);
      if (event) event.preventDefault();
    };

    const onMove = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const point = toSvgPoint(event.clientX, event.clientY);
      const item = decorations.find((entry) => entry.id === drag.id);
      if (!item) return;
      const anchor = anchors[item.type] || { x: 160, y: 190 };
      const nextX = Math.max(0, Math.min(320, drag.originX + point.x - drag.startX));
      const nextY = Math.max(0, Math.min(380, drag.originY + point.y - drag.startY));
      item.x = Math.round(nextX);
      item.y = Math.round(nextY);
      drag.moved =
        drag.moved ||
        Math.abs(item.x - drag.originX) > 1 ||
        Math.abs(item.y - drag.originY) > 1;
      drag.group.setAttribute(
        'transform',
        `translate(${item.x - anchor.x} ${item.y - anchor.y})`
      );
      event.preventDefault();
    };

    layer.addEventListener('pointerdown', (event) => {
      if (event.button != null && event.button !== 0) return;
      const group = event.target.closest('.cosmetic-group');
      if (!group) return;
      const id = group.dataset.cosmeticId;
      const item = decorations.find((entry) => entry.id === id);
      if (!item) return;
      event.preventDefault();
      const point = toSvgPoint(event.clientX, event.clientY);
      drag = {
        id,
        group,
        pointerId: event.pointerId,
        startX: point.x,
        startY: point.y,
        originX: item.x,
        originY: item.y,
        moved: false
      };
      group.classList.add('dragging');
      try {
        layer.setPointerCapture(event.pointerId);
      } catch (_) {
        /* ignore unsupported pointer capture */
      }
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
      options.onDragState && options.onDragState(true);
    });

    layer.addEventListener('dblclick', (event) => {
      const group = event.target.closest('.cosmetic-group');
      if (!group) return;
      const id = group.dataset.cosmeticId;
      const index = decorations.findIndex((entry) => entry.id === id);
      if (index === -1) return;
      event.preventDefault();
      decorations.splice(index, 1);
      group.remove();
      options.onChange && options.onChange(decorations);
    });
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      /* fall through to the legacy path */
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  const EVENT_ICONS = {
    weather: '🌨️',
    action: '❄️',
    build: '🏠',
    rest: '😴',
    theft: '🧤',
    cooperation: '🤝',
    elimination: '💀',
    accusation: '⚖️',
    warning: '⚠️',
    info: '✦'
  };

  function eventIcon(type) {
    return EVENT_ICONS[type] || '✦';
  }

  function renderEvent(event) {
    const item = el('div', `event-item type-${event.type || 'info'}`);
    const icon = el('div', 'event-icon', eventIcon(event.type));
    const body = el('div', 'event-body');
    const message = el('div', null, event.message);
    const meta = el('div', 'event-meta', `Night ${event.night}`);
    body.append(message, meta);
    item.append(icon, body);
    return item;
  }

  function renderEventFeed(container, events, emptyText = 'Nothing has happened yet.') {
    container.innerHTML = '';
    if (!events || !events.length) {
      container.appendChild(el('div', 'feed-empty', emptyText));
      return;
    }
    for (const event of events) {
      container.appendChild(renderEvent(event));
    }
  }

  function renderSnowman(container, options = {}) {
    container.innerHTML = snowmanSVG(options);
  }

  return {
    api,
    qs,
    qsa,
    el,
    initSnowfall,
    connectSocket,
    toast,
    confirmDialog,
    statusClass,
    timeAgo,
    snowmanSVG,
    renderSnowman,
    normalizeDecorations,
    makeCosmeticInstance,
    renderInteractiveSnowman,
    copyText,
    eventIcon,
    renderEvent,
    renderEventFeed
  };
})();

window.App = App;
