'use strict';
/*
 * Winter Howl (v1.14.0) — New Year resolutions, treasure-map clues,
 * companion talent shows, Game Night hype, snowball fights, Lucky
 * Howl Hours and the auto-approved Founder Message of the Day.
 * Pure math / pools / state shapes live here; server.js owns
 * persistence markers, bot posts and coin movement.
 */
const crypto = require('crypto');
const { dayKey } = require('./util');
const petsLib = require('./pets');
const duelsLib = require('./duels');

function hashNum(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ---------------- 1. New Year countdown + resolution wall ----------------
 * December points at the coming year; January–November keep that
 * year's wall up as an archive while counting to the next Jan 1, so
 * the card never looks broken in February. */
function resolutionSeason(ts) {
  const d = new Date(ts || Date.now());
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const wallYear = month === 11 ? year + 1 : year;
  const nextNewYearUtc = Date.UTC(month === 11 ? year + 1 : year + 1, 0, 1);
  return {
    wallYear,
    nextNewYearUtc,
    phase: month === 11 ? 'countdown' : month === 0 ? 'fresh' : 'archive',
  };
}
const RESOLUTION_REWARD = 5;
const RESOLUTION_MAX = 160;

/* ---------------- 2. Treasure map clue progression ----------------
 * Same chest, same prize — the map just tells its story in stages:
 * region in the morning, landmark at midday, exact hint by evening
 * (UTC). Signed-in wolves still see the chest itself where it sits. */
function treasureMap(spot, ts) {
  const now = ts || Date.now();
  const hour = new Date(now).getUTCHours();
  const stage = hour < 12 ? 1 : hour < 18 ? 2 : 3;
  if (!spot) return { stage, clues: [], nodes: ['🌲', '🧭', '🗺️', '🧰'] };
  const region = spot.kind === 'channel' ? 'a channel feed' : 'a den view';
  const all = [
    '🌲 The trail starts in ' + region + ' of the den.',
    '🧭 Paw prints lead ' + spot.hint + '.',
    '🗺️ X marks it: ' + (spot.kind === 'channel' ? 'the ' + spot.target + ' channel' : 'the ' + spot.target + ' view') + '.',
  ];
  return {
    stage,
    clues: all.slice(0, stage),
    nextClueAt: stage === 1 ? 'midday UTC' : stage === 2 ? 'evening UTC' : null,
    nodes: ['🌲', '🧭', '🗺️', '🧰'],
  };
}

/* ---------------- 3. Companion Talent Show ----------------
 * Bot-run daily: every adopted companion is auto-entered, the day's
 * category rotates, score = duel power + a deterministic daily
 * flourish (same result on every restart, no re-rolls). Podium pays
 * 15/10/5 coins + pet XP — modest, once a day, no entry fee. */
const TALENT_CATEGORIES = [
  { id: 'howl', icon: '🌕', name: 'Moon Howl Solo', flavor: 'One note. Whole forest. Goosebumps.' },
  { id: 'tricks', icon: '🎩', name: 'Trick Showcase', flavor: 'Flips, spins and at least one dramatic bow.' },
  { id: 'costume', icon: '🎭', name: 'Costume Parade', flavor: 'The forest floor is a runway tonight.' },
  { id: 'dance', icon: '💃', name: 'Den Dance-Off', flavor: 'Paws up, tails wagging, beat drops.' },
  { id: 'sing', icon: '🎤', name: 'Campfire Singalong', flavor: 'Harmonies optional. Heart mandatory.' },
  { id: 'agility', icon: '🏃', name: 'Obstacle Zoomies', flavor: 'Over logs, under branches, zero brakes.' },
  { id: 'cute', icon: '🥺', name: 'Cutest Face Contest', flavor: 'Weapon-grade puppy eyes. Judges never stood a chance.' },
];
const TALENT_PRIZES = [15, 10, 5];
const TALENT_XP = [12, 8, 5];
function talentCategoryForDay(dateStr) {
  const idx = hashNum('talent:' + dateStr) % TALENT_CATEGORIES.length;
  return TALENT_CATEGORIES[idx];
}
/** Score the whole field. users = db.users; returns ranked entries. */
function runTalentShow(users, dateStr) {
  const category = talentCategoryForDay(dateStr);
  const entries = (users || [])
    .filter((u) => u && !u.banned && u.role !== 'bot' && u.pet && petsLib.petById(u.pet.typeId))
    .map((u) => {
      const def = petsLib.petById(u.pet.typeId);
      const flourish = hashNum(dateStr + ':' + category.id + ':' + u.id) % 31;
      return {
        userId: u.id, ownerName: u.displayName, username: u.username,
        petName: u.pet.name || def.name, emoji: def.emoji,
        level: petsLib.levelFromXp(u.pet.xp || 0),
        score: duelsLib.powerOf(u.pet) + flourish, flourish,
      };
    })
    .sort((a, b) => b.score - a.score || String(a.userId).localeCompare(String(b.userId)));
  entries.forEach((e, i) => {
    e.place = i + 1;
    e.prize = TALENT_PRIZES[i] || 0;
    e.xp = TALENT_XP[i] || 0;
  });
  return { date: dateStr, category, entries };
}

/* ---------------- 4. Stream Hype Meter ----------------
 * Fills from pack activity during the Game Night window (Sat 8 PM CT
 * + 4 hours). Per-wolf cap so chat spam can't solo it; milestones
 * announce once; hitting 100 pays every contributor 10 coins once. */
const HYPE_POINTS = { post: 5, comment: 3, chat: 2 };
const HYPE_USER_CAP = 50;
const HYPE_MILESTONES = [25, 50, 100, 200];
const HYPE_GOAL = 100;
const HYPE_REWARD = 10;
const HYPE_WINDOW_MS = 4 * 3600 * 1000;
function hypeMilestonesCrossed(before, after, announced) {
  const done = new Set(announced || []);
  return HYPE_MILESTONES.filter((m) => before < m && after >= m && !done.has(m));
}

/* ---------------- 5. Snowball fights ----------------
 * Winter only (Dec–Feb, UTC). No coins — pure pack chaos — with a
 * per-wolf daily cap and cooldown so it can't become a spam hose. */
const SNOWBALL_DAILY_CAP = 20;
const SNOWBALL_COOLDOWN_MS = 60 * 1000;
const SNOWBALL_HIT_CHANCE = 0.7;
const SNOWBALL_FLAVOR = [
  'a perfect arc, right between the ears',
  'a face full of fresh powder',
  'snow down the back of the neck — COLD',
  'a direct hit that explodes into glittering spray',
  'a sneaky lob from behind the pines',
  'a championship throw, the pack goes wild',
];
const SNOWBALL_MISS = [
  'it sails past and splats a pine tree',
  'the target ducks at the last second',
  'it crumbles mid-air into harmless flurries',
  'wide left — the snowbank takes the hit',
];
function isSnowballSeason(ts) {
  const m = new Date(ts || Date.now()).getUTCMonth();
  return m === 11 || m === 0 || m === 1;
}
function isSnowballCommand(text) { return /^\/snowball\b/i.test(String(text || '').trim()); }
function parseSnowball(text) {
  const m = /^\/snowball\s+@?([A-Za-z0-9_]{3,20})\s*$/i.exec(String(text || '').trim());
  if (!m) return { error: '❄️ Usage: /snowball @username — winter pack chaos, no coins, just glory.' };
  return { target: m[1] };
}
function throwSnowball(rand) {
  const roll = rand || (() => crypto.randomInt(1000000) / 1000000);
  const hit = roll() < SNOWBALL_HIT_CHANCE;
  const pool = hit ? SNOWBALL_FLAVOR : SNOWBALL_MISS;
  return { hit, flavor: pool[Math.floor(roll() * pool.length) % pool.length] };
}

/* ---------------- 7. Lucky Howl Hours ----------------
 * One surprise 60-minute window a day, seeded by the date so it is
 * the same window on every restart. First pack activity inside the
 * window pays a flat 10 coins, once per wolf per day. */
const LUCKY_REWARD = 10;
const LUCKY_WINDOW_MS = 60 * 60 * 1000;
function luckyWindow(dateStr) {
  const dayStart = Date.parse(dateStr + 'T00:00:00Z');
  const startHour = 14 + (hashNum('lucky:' + dateStr) % 10); // 14:00–23:00 UTC
  const startAt = dayStart + startHour * 3600 * 1000;
  return { date: dateStr, startAt, endAt: startAt + LUCKY_WINDOW_MS };
}
function luckyState(dateStr, ts) {
  const w = luckyWindow(dateStr);
  const now = ts || Date.now();
  return { ...w, active: now >= w.startAt && now < w.endAt, passed: now >= w.endAt };
}

/* ---------------- 8. Founder Message of the Day ----------------
 * BludHound420 explicitly auto-approved this on 2026-12-25: the bot
 * picks from this pool (no repeats until it runs out) and posts it
 * daily with NO approval tap. Clearly labeled bot-posted in chat. */
const FOUNDER_MESSAGES = [
  'Pack, remember why we howl. Show up for each other today. 🐺🌕',
  'New day, same den, same family. Let\'s make some noise. 🔥',
  'Whatever game you\'re grinding today, run it like the alpha you are. 👑',
  'Hydrate, stretch, then we run it back. Pack health is pack wealth. 💧',
  'Somebody in this den needs a W today. Be the reason they get one. 🌟',
  'We don\'t chase clout, we build a home. Welcome to Vantahowl. 🌲',
  'Missed a shot? Shake it off. The pack hunts again tonight. 🎯',
  'Lurkers are family too. We see you, we appreciate you. 👀🐺',
  'Keep the vibes loud and the hate silent. That\'s the den rule. 🩸',
  'Game Night energy starts now. Who\'s pulling up Saturday? 🎮',
  'Your clip, your art, your win — drop it in the den. We celebrate here. 🏆',
  'Stay dangerous, stay kind. Hellhound heart, pack soul. ❤️‍🔥',
  'One howl from you can carry the whole forest. Don\'t hold back. 🌕',
  'Grind quiet, win loud. Let the results do the talking. 🪙',
  'If today gets heavy, lean on the pack. That\'s literally what we\'re for. 🐾',
  'Fresh moon, fresh chances. Spin that wheel, run that quest. 🎡',
  'Respect the mods, respect each other, fear nobody. 🛡️',
  'We built this den from nothing. Every wolf here matters. 🏰',
  'Take your break, spark your vibe, come back stronger. 🌿',
  'Champions adjust. Whatever today throws, we adapt and howl. ⚔️',
  'Drop a howl for somebody who carried you this week. 🐺❤️',
  'Small pack, big heart, louder than the whole forest. 🔊',
  'Your companion believes in you. Feed it, play with it, flex it. 🦴',
  'No lone wolves left behind. Check on your packmates today. 🤝',
  'Saturday is coming. Loadouts ready, snacks ready, howls ready. 🍕',
  'We don\'t do fake love here. Real ones only, all day. 💯',
  'Every legend started as a pup who refused to quit. Keep going. 🌱',
  'The blood moon watches over this den. So do I. — BludHound420 🩸🌕',
  'Post the win. Post the fail. Post the story. This is your den. 📸',
  'Energy check: if you\'re reading this, you\'re pack. Act like it. 🔥',
  'Rest is part of the grind. Recharge, then we hunt. 🌙',
  'Bring one friend to the den this week. Grow the pack right. 🐺🐺',
  'Kindness is alpha behavior. Remember that out there. 👑',
  'Whatever you\'re building — channel, clip, dream — keep building. 🔨',
  'Tonight we howl a little louder for the ones who need it. 🌕🐺',
  'Vantahowl forever. One pack, one howl, no exceptions. 🩸',
];
/** Pick today's founder message, no repeats until the pool runs out. */
function pickFounderMessage(state, dateStr) {
  if (!state || typeof state !== 'object') state = { date: '', index: -1, used: [] };
  if (!Array.isArray(state.used)) state.used = [];
  if (state.date === dateStr && state.index >= 0) {
    return { text: FOUNDER_MESSAGES[state.index], index: state.index };
  }
  let pool = FOUNDER_MESSAGES.map((_, i) => i).filter((i) => !state.used.includes(i));
  if (!pool.length) { state.used = []; pool = FOUNDER_MESSAGES.map((_, i) => i); }
  const idx = pool[hashNum('founder:' + dateStr) % pool.length];
  state.date = dateStr;
  state.index = idx;
  state.used.push(idx);
  return { text: FOUNDER_MESSAGES[idx], index: idx };
}

module.exports = {
  hashNum, resolutionSeason, RESOLUTION_REWARD, RESOLUTION_MAX,
  treasureMap,
  TALENT_CATEGORIES, TALENT_PRIZES, TALENT_XP, talentCategoryForDay, runTalentShow,
  HYPE_POINTS, HYPE_USER_CAP, HYPE_MILESTONES, HYPE_GOAL, HYPE_REWARD,
  HYPE_WINDOW_MS, hypeMilestonesCrossed,
  SNOWBALL_DAILY_CAP, SNOWBALL_COOLDOWN_MS, SNOWBALL_HIT_CHANCE,
  isSnowballSeason, isSnowballCommand, parseSnowball, throwSnowball,
  LUCKY_REWARD, LUCKY_WINDOW_MS, luckyWindow, luckyState,
  FOUNDER_MESSAGES, pickFounderMessage,
};
