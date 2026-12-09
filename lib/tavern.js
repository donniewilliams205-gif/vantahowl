'use strict';
/*
 * The Tavern Hearth — one shared fireplace for the whole pack, living in
 * The Tavern channel. Anyone can toss a log to stoke it; left alone it
 * cools back down to ashes.
 *
 * State is a single record on the db (db.tavern):
 *   { level: 0–100, lastKeeper: username|null, lastKeeperAt, updatedAt,
 *     keepers: { userId: lastLogTs } }   // per-user toss cooldowns
 *
 * Decay is LAZY — nothing runs on a timer. getHearth() folds the elapsed
 * time since updatedAt into the level on every read: 1 point per
 * DECAY_MS_PER_POINT (5 minutes), so a roaring fire left untended dies
 * in about 8 hours. updatedAt advances by only the whole points consumed,
 * so partial progress toward the next point is never lost.
 */
const LOG_BOOST = 15;                    // fire gained per tossed log
const COOLDOWN_MS = 30 * 60 * 1000;      // one log per wolf per 30 minutes
const DECAY_MS_PER_POINT = 5 * 60 * 1000; // 1 level lost per 5 minutes idle

const STAGES = ['Cold Ashes', 'Embers', 'Cozy Fire', 'Roaring Hearth', 'Blazing Feast Fire'];

/** Stage name for a fire level: 0 cold, then 1–25 / 26–60 / 61–90 / 91–100. */
function stageFor(level) {
  if (level <= 0) return STAGES[0];
  if (level <= 25) return STAGES[1];
  if (level <= 60) return STAGES[2];
  if (level <= 90) return STAGES[3];
  return STAGES[4];
}

function stageIndex(level) {
  return STAGES.indexOf(stageFor(level));
}

function defaultHearth(now) {
  return { level: 0, lastKeeper: null, lastKeeperAt: null, updatedAt: now || Date.now(), keepers: {} };
}

/** The shared hearth record (created on first touch). */
function ensureHearth(store, now) {
  if (!store.data.tavern || typeof store.data.tavern !== 'object') {
    store.data.tavern = defaultHearth(now);
  }
  const h = store.data.tavern;
  if (typeof h.level !== 'number') h.level = 0;
  if (!h.keepers || typeof h.keepers !== 'object') h.keepers = {};
  if (typeof h.updatedAt !== 'number') h.updatedAt = now || Date.now();
  return h;
}

/** The hearth with lazy decay applied for time `ts` (defaults to now). */
function getHearth(store, ts) {
  const now = ts || Date.now();
  const h = ensureHearth(store, now);
  const elapsed = now - h.updatedAt;
  if (elapsed >= DECAY_MS_PER_POINT && h.level > 0) {
    const points = Math.floor(elapsed / DECAY_MS_PER_POINT);
    h.level = Math.max(0, h.level - points);
    h.updatedAt += points * DECAY_MS_PER_POINT;
  }
  return h;
}

/** Whole seconds left on this user's toss cooldown (0 = ready). */
function cooldownSec(store, user, ts) {
  const now = ts || Date.now();
  const h = ensureHearth(store, now);
  const last = h.keepers[user.id];
  if (!last) return 0;
  const left = COOLDOWN_MS - (now - last);
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/**
 * Toss a log on the fire for `user`. Applies decay first, then the boost.
 * Returns { ok: true, hearth } or { ok: false, cooldownSec } when the
 * user's 30-minute cooldown is still running.
 */
function tossLog(store, user, ts) {
  const now = ts || Date.now();
  const left = cooldownSec(store, user, now);
  if (left > 0) return { ok: false, cooldownSec: left };
  const h = getHearth(store, now);
  h.level = Math.min(100, h.level + LOG_BOOST);
  h.lastKeeper = user.username;
  h.lastKeeperAt = now;
  h.updatedAt = now;
  h.keepers[user.id] = now;
  /* Prune long-expired cooldown entries so the record stays small. */
  for (const id of Object.keys(h.keepers)) {
    if (now - h.keepers[id] > COOLDOWN_MS) delete h.keepers[id];
  }
  return { ok: true, hearth: h };
}

/** API view of the hearth for one user (decay applied). */
function serialize(store, user, ts) {
  const now = ts || Date.now();
  const h = getHearth(store, now);
  return {
    level: h.level,
    stage: stageFor(h.level),
    stageIndex: stageIndex(h.level),
    lastKeeper: h.lastKeeper,
    lastKeeperAt: h.lastKeeperAt,
    myCooldownSec: user ? cooldownSec(store, user, now) : 0,
  };
}

module.exports = {
  LOG_BOOST, COOLDOWN_MS, DECAY_MS_PER_POINT, STAGES,
  stageFor, stageIndex, ensureHearth, getHearth, cooldownSec, tossLog, serialize,
};
