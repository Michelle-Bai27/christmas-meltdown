'use strict';

const config = require('./config');

const SNOWMAN_WIDTH = 320;
const SNOWMAN_HEIGHT = 380;

function clampPosition(value, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(max, Math.round(number)));
}

function sanitiseId(value, fallback) {
  const id = String(value || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 60);
  return id || fallback;
}

/**
 * Normalise the cosmetic list coming from the database or a client.
 * Each item is { id, type, x, y }. Old string-only lists are upgraded to
 * placed copies at their default anchors.
 */
function normalizeDecorations(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch (_) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];

  const allowed = new Set(config.decorations.allowed);
  const anchors = config.decorations.anchors;
  const result = [];
  const usedIds = new Set();
  const maxItems = Number(config.decorations.maxItems) || 500;

  for (let index = 0; index < list.length && result.length < maxItems; index += 1) {
    const item = list[index];
    const type =
      typeof item === 'string' ? item : item && typeof item.type === 'string' ? item.type : null;
    if (!type || !allowed.has(type)) continue;

    const anchor = anchors[type] || { x: SNOWMAN_WIDTH / 2, y: SNOWMAN_HEIGHT / 2 };
    const x = clampPosition(
      typeof item === 'object' ? item.x : anchor.x,
      SNOWMAN_WIDTH,
      anchor.x
    );
    const y = clampPosition(
      typeof item === 'object' ? item.y : anchor.y,
      SNOWMAN_HEIGHT,
      anchor.y
    );

    let id = sanitiseId(
      typeof item === 'object' ? item.id : null,
      `legacy-${type}-${index}`
    );
    if (usedIds.has(id)) id = `${id}-${index}`;
    usedIds.add(id);

    result.push({ id, type, x, y });
  }

  return result;
}

module.exports = {
  SNOWMAN_WIDTH,
  SNOWMAN_HEIGHT,
  normalizeDecorations
};
