'use strict';
/*
 * Companion Duels — arena-style pet-vs-pet matches.
 *
 * The challenger picks another member's companion and stakes a small
 * Howl Coin wager. The match resolves instantly on the server (no
 * accept step to wait on): win chance comes from each companion's
 * power — level first, rarity as a nudge, XP as seasoning — clamped
 * so an underdog always has a real shot and a favorite is never a
 * sure thing. Win and the house returns the wager plus a 75% prize;
 * lose and the wager stays with the house. The opponent never loses
 * coins — their companion just earns a little XP for showing up.
 *
 * Anti-farming: a cooldown between duels, a daily duel cap, a wager
 * cap, and the clamped odds keep the expected payout modest.
 */
const crypto = require('crypto');
const petsLib = require('./pets');
const { dayKey } = require('./util');

const MIN_WAGER = 5;
const MAX_WAGER = 25;
const PRIZE_RATE = 0.75; // profit on a win, as a fraction of the wager
const COOLDOWN_MS = 30 * 60 * 1000;
const DAILY_CAP = 6;
const MIN_WIN_PCT = 32;
const MAX_WIN_PCT = 68;
const WIN_XP = 6;  // challenger's companion, on a win
const LOSS_XP = 3; // challenger's companion, on a loss (good sport)
const DEFENDER_XP = 2; // opponent's companion, either way

const RARITY_POWER = { common: 0, rare: 6, epic: 14, legendary: 24 };

/** Fighting power of a stored pet: level-led, rarity nudged. */
function powerOf(pet) {
  if (!pet) return 0;
  const def = petsLib.petById(pet.typeId);
  const level = petsLib.levelFromXp(pet.xp || 0);
  const rarity = def ? (RARITY_POWER[def.rarity] || 0) : 0;
  return 20 + level * 8 + rarity + Math.min(10, Math.floor((pet.xp || 0) / 100));
}

/** Challenger win probability (0–1), clamped to [32%, 68%]. */
function winChance(challengerPet, defenderPet) {
  const a = powerOf(challengerPet);
  const b = powerOf(defenderPet);
  const raw = a / (a + b);
  return Math.min(MAX_WIN_PCT / 100, Math.max(MIN_WIN_PCT / 100, raw));
}

/** Coins returned to the challenger on a win (wager + prize). */
function payoutFor(wager) {
  return wager + Math.ceil(wager * PRIZE_RATE);
}

/**
 * Resolve one duel. `rand` returns [0,1) — injectable for tests.
 * Returns { win, chance, roll } where chance is the win probability.
 */
function resolveDuel(challengerPet, defenderPet, rand) {
  const chance = winChance(challengerPet, defenderPet);
  const roll = (rand || (() => crypto.randomInt(1000000) / 1000000))();
  return { win: roll < chance, chance, roll };
}

/** Per-user duel state lives on user.duelState { lastAt, dayKey, today }. */
function ensureDuelState(user) {
  if (!user.duelState || typeof user.duelState !== 'object') {
    user.duelState = { lastAt: 0, dayKey: '', today: 0 };
  }
  const dk = dayKey();
  if (user.duelState.dayKey !== dk) {
    user.duelState.dayKey = dk;
    user.duelState.today = 0;
  }
  return user.duelState;
}

/** Milliseconds until the user may duel again (0 = ready). */
function cooldownLeft(user, now) {
  const st = ensureDuelState(user);
  const t = now || Date.now();
  return Math.max(0, COOLDOWN_MS - (t - (st.lastAt || 0)));
}

/** Duels the user may still start today. */
function duelsLeftToday(user) {
  const st = ensureDuelState(user);
  return Math.max(0, DAILY_CAP - st.today);
}

module.exports = {
  MIN_WAGER, MAX_WAGER, PRIZE_RATE, COOLDOWN_MS, DAILY_CAP,
  MIN_WIN_PCT, MAX_WIN_PCT, WIN_XP, LOSS_XP, DEFENDER_XP,
  powerOf, winChance, payoutFor, resolveDuel,
  ensureDuelState, cooldownLeft, duelsLeftToday,
};
