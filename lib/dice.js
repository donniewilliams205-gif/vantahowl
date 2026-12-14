'use strict';
/*
 * Chat dice roller — /roll in any channel chat.
 *
 * Grammar (case-insensitive, spaces tolerated):
 *   /roll            → 1d20
 *   /roll d6         → 1d6
 *   /roll 2d6        → two six-sided dice
 *   /roll 1d20+3     → with a modifier (+ or -)
 *   /roll 4d6-2      → ditto
 * Anything else starting with /roll is a usage error, never a chat post.
 *
 * Caps keep the den sane: at most MAX_DICE dice, MAX_SIDES sides each,
 * modifier within ±MAX_MOD. Rolls use crypto randomness — the server
 * decides, the client only ever displays the result.
 */
const crypto = require('crypto');

const MAX_DICE = 20;
const MAX_SIDES = 1000;
const MAX_MOD = 1000;
const USAGE = '🎲 Usage: /roll, /roll 2d6, or /roll 1d20+3 (up to ' +
  MAX_DICE + ' dice, ' + MAX_SIDES + ' sides).';

/** True when a chat line is meant for the dice roller. */
function isRollCommand(text) {
  return /^\/roll(\s|$)/i.test(String(text || '').trim());
}

/**
 * Parse a /roll line. Returns { count, sides, mod } or { error }.
 * A bare /roll is the classic 1d20.
 */
function parseRoll(text) {
  const body = String(text || '').trim().replace(/^\/roll/i, '').trim();
  if (!body) return { count: 1, sides: 20, mod: 0 };
  const m = body.match(/^(\d{1,3})?\s*d\s*(\d{1,4})\s*(?:([+-])\s*(\d{1,4}))?$/i);
  if (!m) return { error: USAGE };
  const count = m[1] === undefined ? 1 : parseInt(m[1], 10);
  const sides = parseInt(m[2], 10);
  const mod = m[3] ? (m[3] === '-' ? -1 : 1) * parseInt(m[4], 10) : 0;
  if (count < 1 || count > MAX_DICE) return { error: USAGE };
  if (sides < 2 || sides > MAX_SIDES) return { error: USAGE };
  if (Math.abs(mod) > MAX_MOD) return { error: USAGE };
  return { count, sides, mod };
}

/** Roll a parsed spec. Returns { rolls, total, crit, fumble }. */
function rollDice(spec, randInt) {
  const rand = randInt || ((n) => crypto.randomInt(n));
  const rolls = [];
  for (let i = 0; i < spec.count; i++) rolls.push(rand(spec.sides) + 1);
  const total = rolls.reduce((a, b) => a + b, 0) + spec.mod;
  return {
    rolls,
    total,
    crit: spec.count === 1 && spec.sides === 20 && rolls[0] === 20,
    fumble: spec.count === 1 && spec.sides === 20 && rolls[0] === 1,
  };
}

/** Human line for the channel, e.g. "🎲 Luna rolled 2d6+3: [4, 5] + 3 = 12". */
function formatRoll(displayName, spec, result) {
  const notation = spec.count + 'd' + spec.sides +
    (spec.mod ? (spec.mod > 0 ? '+' + spec.mod : String(spec.mod)) : '');
  let line = '🎲 ' + displayName + ' rolled ' + notation + ': [' +
    result.rolls.join(', ') + ']' +
    (spec.mod ? (spec.mod > 0 ? ' + ' + spec.mod : ' − ' + Math.abs(spec.mod)) : '') +
    ' = ' + result.total;
  if (result.crit) line += ' — 🌟 NATURAL 20! The moon howls with you!';
  if (result.fumble) line += ' — 💀 Natural 1. The forest winces.';
  return line;
}

module.exports = { MAX_DICE, MAX_SIDES, MAX_MOD, USAGE, isRollCommand, parseRoll, rollDice, formatRoll };
