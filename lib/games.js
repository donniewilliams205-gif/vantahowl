'use strict';
/*
 * Games & Economy (v1.11.0) — Weekly Pack Lottery, Howl Slots, daily
 * scratch cards, pet racing, the weekly co-op Boss Battle, the Daily
 * Treasure Hunt and the Auction House.
 *
 * Economy guardrails (house rules, same spirit as coinflip/duels):
 * every outcome is resolved on the server with crypto randomness, every
 * gambling surface has a small-but-real house edge plus daily caps, and
 * every new coin source is modest next to quests (~75/day) and the
 * wheel (~13/day). This module owns the pure math + state shapes;
 * server.js owns persistence markers, bot posts and coin movement
 * (always through game.awardCoins so the ledger balances).
 */
const crypto = require('crypto');
const { dayKey, weekKey } = require('./util');
const duelsLib = require('./duels');
const petsLib = require('./pets');

/** Crypto randInt(n) -> [0,n), injectable in tests. */
function defaultRandInt(n) { return crypto.randomInt(n); }

/* ---------------- Weekly Pack Lottery ----------------
 * 10🪙 a ticket, at most 5 per member per week. The bot seeds the pot
 * with 25🪙; ticket sales make up the rest, so the prize is mostly the
 * pack's own coins moving around (a sink-neutral transfer + a small
 * seed). Sales close and the winner is drawn Sunday 18:00 UTC. */
const LOTTERY_TICKET_PRICE = 10;
const LOTTERY_MAX_TICKETS = 5;
const LOTTERY_SEED = 25;

/** Sunday 18:00 UTC of the ISO week containing ts (draw time). */
function lotteryDrawAt(ts) {
  const d = new Date(ts || Date.now());
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  return monday - dow * 864e5 + 6 * 864e5 + 18 * 3600 * 1000;
}
function newLotteryRound(ts) {
  const t = ts || Date.now();
  return {
    weekKey: weekKey(t), drawAt: lotteryDrawAt(t),
    tickets: {}, // userId -> count
    drawn: false, winnerId: null, pot: LOTTERY_SEED, drawnAt: null,
  };
}
function lotteryPot(round) {
  const sold = Object.values(round.tickets || {}).reduce((a, b) => a + b, 0);
  return LOTTERY_SEED + sold * LOTTERY_TICKET_PRICE;
}
function lotteryTicketCount(round) {
  return Object.values(round.tickets || {}).reduce((a, b) => a + b, 0);
}
/** Weighted winner pick. Returns userId or null when nobody entered. */
function drawLotteryWinner(round, randInt) {
  const rand = randInt || defaultRandInt;
  const entries = Object.entries(round.tickets || {}).filter(([, n]) => n > 0);
  const total = entries.reduce((a, [, n]) => a + n, 0);
  if (!total) return null;
  let r = rand(total);
  for (const [userId, n] of entries) {
    if (r < n) return userId;
    r -= n;
  }
  return entries[entries.length - 1][0];
}

/* ---------------- Howl Slots ----------------
 * Three reels, weighted symbols. Any pair returns the stake; triples
 * pay the table below. Return-to-player works out to ~89% (pair
 * ~51.3% + triples ~37.6%), a real house edge that still feels kind.
 * Payouts are capped so a max-stake crown triple is a celebration,
 * not an economy event. Caps mirror coinflip: 20 spins and 200🪙
 * wagered per member per day, stakes 5–25. */
const SLOT_SYMBOLS = [
  { id: 'bone', icon: '🦴', name: 'Bone', weight: 34, triple: 4 },
  { id: 'paw', icon: '🐾', name: 'Paw', weight: 26, triple: 6 },
  { id: 'moon', icon: '🌙', name: 'Moon', weight: 18, triple: 10 },
  { id: 'ember', icon: '🔥', name: 'Ember', weight: 12, triple: 20 },
  { id: 'wolf', icon: '🐺', name: 'Wolf', weight: 7, triple: 50 },
  { id: 'crown', icon: '👑', name: 'Crown', weight: 3, triple: 150 },
];
const SLOT_MIN_STAKE = 5;
const SLOT_MAX_STAKE = 25;
const SLOT_DAILY_SPINS = 20;
const SLOT_DAILY_WAGER = 200;
const SLOT_MAX_PAYOUT = 500;
const SLOT_PAIR_MULT = 1;

function slotSymbol(id) { return SLOT_SYMBOLS.find((s) => s.id === id) || null; }
function spinReel(randInt) {
  const rand = randInt || defaultRandInt;
  const total = SLOT_SYMBOLS.reduce((a, s) => a + s.weight, 0);
  let r = rand(total);
  for (const s of SLOT_SYMBOLS) {
    if (r < s.weight) return s.id;
    r -= s.weight;
  }
  return SLOT_SYMBOLS[0].id;
}
/** Resolve one spin. Returns { reels:[ids], kind, multiplier, payout }. */
function resolveSlots(stake, randInt) {
  const reels = [spinReel(randInt), spinReel(randInt), spinReel(randInt)];
  let kind = 'none';
  let multiplier = 0;
  if (reels[0] === reels[1] && reels[1] === reels[2]) {
    kind = reels[0] === 'crown' ? 'jackpot' : 'triple';
    multiplier = slotSymbol(reels[0]).triple;
  } else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) {
    kind = 'pair';
    multiplier = SLOT_PAIR_MULT;
  }
  const payout = Math.min(SLOT_MAX_PAYOUT, Math.floor(stake * multiplier));
  return { reels, kind, multiplier, payout };
}
/** Exact RTP of the table (before the payout cap) — for tests/docs. */
function slotsRtp() {
  const total = SLOT_SYMBOLS.reduce((a, s) => a + s.weight, 0);
  let rtp = 0;
  for (const s of SLOT_SYMBOLS) {
    const p = s.weight / total;
    rtp += Math.pow(p, 3) * s.triple; // triple
    rtp += 3 * p * p * (1 - p) * SLOT_PAIR_MULT; // exactly a pair
  }
  return rtp;
}

/* ---------------- Daily scratch cards ----------------
 * One free card a day; extras are a 10🪙 Pack Shop consumable. Prize
 * table EV is 8.75🪙 — a free card is a modest daily treat (under the
 * wheel's ~13), a bought card is a small sink. At most 5 scratches a
 * day however the cards were obtained. */
const SCRATCH_PRIZES = [
  { amount: 0, weight: 45 }, { amount: 5, weight: 25 },
  { amount: 10, weight: 15 }, { amount: 20, weight: 8 },
  { amount: 35, weight: 4 }, { amount: 75, weight: 2 },
  { amount: 150, weight: 1 },
];
const SCRATCH_DAILY_CAP = 5;
const SCRATCH_ITEM_ID = 'scratch-card';
const SCRATCH_SYMBOLS = ['🌙', '🐺', '🦴', '🔥', '👑', '🐾'];
function scratchEv() {
  const total = SCRATCH_PRIZES.reduce((a, p) => a + p.weight, 0);
  return SCRATCH_PRIZES.reduce((a, p) => a + p.amount * p.weight, 0) / total;
}
/** Draw a prize + the three display symbols that tell its story. */
function drawScratch(randInt) {
  const rand = randInt || defaultRandInt;
  const total = SCRATCH_PRIZES.reduce((a, p) => a + p.weight, 0);
  let r = rand(total);
  let amount = 0;
  for (const p of SCRATCH_PRIZES) {
    if (r < p.weight) { amount = p.amount; break; }
    r -= p.weight;
  }
  let symbols;
  if (amount > 0) {
    const icon = amount >= 75 ? '👑' : amount >= 35 ? '🐺' : amount >= 20 ? '🔥' : amount >= 10 ? '🌙' : '🦴';
    symbols = [icon, icon, icon];
  } else {
    const a = SCRATCH_SYMBOLS[rand(SCRATCH_SYMBOLS.length)];
    let b = SCRATCH_SYMBOLS[rand(SCRATCH_SYMBOLS.length)];
    if (b === a) b = SCRATCH_SYMBOLS[(SCRATCH_SYMBOLS.indexOf(a) + 1) % SCRATCH_SYMBOLS.length];
    let c = SCRATCH_SYMBOLS[rand(SCRATCH_SYMBOLS.length)];
    if (c === a || c === b) c = SCRATCH_SYMBOLS.find((s) => s !== a && s !== b);
    symbols = [a, b, c];
  }
  return { amount, symbols };
}

/* ---------------- Pet racing ----------------
 * On-demand races: the field is the pack's companions (strongest six)
 * topped up with wild forest racers so even a solo wolf can race.
 * Finish order is power (level/rarity, same math as duels) plus real
 * randomness — favorites win more, never always. Betting pays
 * 0.9/winChance (10% house edge), capped at 6×. Stake 5–25, at most
 * 5 staked races and 100🪙 wagered a day, 10-minute personal cooldown
 * between races so the track can't be farmed. */
const RACE_MIN_STAKE = 5;
const RACE_MAX_STAKE = 25;
const RACE_DAILY_BETS = 5;
const RACE_DAILY_WAGER = 100;
const RACE_COOLDOWN_MS = 10 * 60 * 1000;
const RACE_FIELD_SIZE = 6;
const RACE_MIN_FIELD = 4;
const RACE_MAX_MULT = 6;
const RACE_EDGE = 0.9;
const WILD_RACERS = [
  { id: 'wild-fox', name: 'Wild Fox', emoji: '🦊', power: 34 },
  { id: 'wild-owl', name: 'Night Owl', emoji: '🦉', power: 30 },
  { id: 'wild-boar', name: 'Forest Boar', emoji: '🐗', power: 38 },
  { id: 'wild-deer', name: 'Swift Deer', emoji: '🦌', power: 36 },
  { id: 'wild-bat', name: 'Cave Bat', emoji: '🦇', power: 28 },
];
/**
 * Build the race field from member records (server passes db.users).
 * Racers: { id (owner userId or wild id), ownerId|null, petName, emoji,
 * level, rarity, power, winChance, multiplier }.
 */
function raceField(users) {
  const racers = (users || [])
    .filter((u) => u && !u.banned && u.role !== 'bot' && u.pet && petsLib.petById(u.pet.typeId))
    .map((u) => {
      const def = petsLib.petById(u.pet.typeId);
      return {
        id: u.id, ownerId: u.id, ownerName: u.displayName,
        petName: u.pet.name || def.name, emoji: def.emoji,
        level: petsLib.levelFromXp(u.pet.xp || 0), rarity: def.rarity,
        power: duelsLib.powerOf(u.pet),
      };
    })
    .sort((a, b) => b.power - a.power)
    .slice(0, RACE_FIELD_SIZE);
  let wi = 0;
  while (racers.length < RACE_MIN_FIELD && wi < WILD_RACERS.length) {
    const w = WILD_RACERS[wi++];
    racers.push({
      id: w.id, ownerId: null, ownerName: 'the wild forest',
      petName: w.name, emoji: w.emoji, level: null, rarity: 'wild', power: w.power,
    });
  }
  const totalPower = racers.reduce((a, r) => a + r.power, 0) || 1;
  for (const r of racers) {
    r.winChance = Math.round((r.power / totalPower) * 1000) / 1000;
    r.multiplier = Math.round(Math.min(RACE_MAX_MULT, RACE_EDGE / (r.power / totalPower)) * 100) / 100;
  }
  return racers;
}
/** Simulate a race: score = power × (0.65…1.35), best score wins. */
function runRace(field, rand) {
  const roll = rand || (() => crypto.randomInt(1000000) / 1000000);
  const results = field.map((r) => ({
    ...r,
    score: Math.round(r.power * (0.65 + roll() * 0.7) * 10) / 10,
  })).sort((a, b) => b.score - a.score);
  results.forEach((r, i) => { r.place = i + 1; });
  return results;
}

/* ---------------- Weekly co-op Boss Battle ----------------
 * One boss a week, scaled for a small pack: 500 HP, damage from normal
 * den life (posts/chat/duels/quest claims), capped at 60 damage per
 * member per day so nobody solos it in an afternoon and chat spam
 * can't melt it. Defeat splits a 300🪙 pool by damage share (min 10,
 * cap 100 per member). Undefeated by Monday, it escapes — no payout. */
const BOSSES = [
  { id: 'ember-wyrm', icon: '🐉', name: 'Ember Wyrm of the Hollow', flavor: 'It nested in the hollow and it is NOT paying rent.' },
  { id: 'frost-ogre', icon: '👹', name: 'Frost Ogre of the North Ridge', flavor: 'He keeps stealing the pack\'s firewood. And snacks.' },
  { id: 'moon-wraith', icon: '👻', name: 'Wraith of the Blood Moon', flavor: 'She howls back. Wrong. In harmony. It is unsettling.' },
  { id: 'thorn-titan', icon: '🌳', name: 'Thorn Titan of the Deep Forest', flavor: 'The trees are walking again and this one is grumpy.' },
  { id: 'gloom-spider', icon: '🕷️', name: 'Gloom Spider of the Cave Mouth', flavor: 'Eight legs, zero respect for the den\'s boundaries.' },
  { id: 'ash-phoenix', icon: '🦅', name: 'Ash Phoenix of the Burned Grove', flavor: 'It keeps rising from the ashes just to start drama.' },
  { id: 'river-leviathan', icon: '🐙', name: 'Leviathan of the Black River', flavor: 'Something big is splashing where the pack drinks.' },
  { id: 'bone-king', icon: '💀', name: 'Bone King of the Old Den', flavor: 'The old alpha\'s bones refuse to stay buried.' },
];
const BOSS_HP = 500;
const BOSS_DAILY_DAMAGE_CAP = 60;
const BOSS_REWARD_POOL = 300;
const BOSS_REWARD_MIN = 10;
const BOSS_REWARD_MAX = 100;
const BOSS_DAMAGE = { post: 10, comment: 5, chat: 2, duel: 15, questClaim: 20 };
/** Deterministic boss for an ISO week — rotates through the pool. */
function bossForWeek(wk) {
  let h = 0;
  const key = String(wk || weekKey());
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return BOSSES[h % BOSSES.length];
}
function newBossState(ts) {
  const t = ts || Date.now();
  const wk = weekKey(t);
  const def = bossForWeek(wk);
  return {
    weekKey: wk, bossId: def.id, maxHp: BOSS_HP, hp: BOSS_HP,
    damage: {}, // userId -> { total, dayKey, today }
    defeated: false, defeatedAt: null, rewardsPaid: false,
    announcedSpawn: false, announcedEnd: false,
  };
}
/**
 * Apply damage respecting the daily cap. Mutates state; returns
 * { dealt, hpLeft, defeatedNow } — defeatedNow only on the killing blow.
 */
function applyBossDamage(state, userId, amount, ts) {
  if (!state || state.defeated || !(amount > 0)) return { dealt: 0, hpLeft: state ? state.hp : 0, defeatedNow: false };
  const today = dayKey(ts);
  if (!state.damage[userId]) state.damage[userId] = { total: 0, dayKey: today, today: 0 };
  const rec = state.damage[userId];
  if (rec.dayKey !== today) { rec.dayKey = today; rec.today = 0; }
  const room = Math.max(0, BOSS_DAILY_DAMAGE_CAP - rec.today);
  const dealt = Math.min(amount, room, state.hp);
  if (dealt <= 0) return { dealt: 0, hpLeft: state.hp, defeatedNow: false };
  rec.today += dealt;
  rec.total += dealt;
  state.hp -= dealt;
  const defeatedNow = state.hp <= 0;
  if (defeatedNow) { state.hp = 0; state.defeated = true; state.defeatedAt = ts || Date.now(); }
  return { dealt, hpLeft: state.hp, defeatedNow };
}
/** Split the reward pool by damage share. Returns { userId: coins }. */
function bossRewards(state) {
  const entries = Object.entries(state.damage || {}).filter(([, r]) => r.total > 0);
  const total = entries.reduce((a, [, r]) => a + r.total, 0);
  const out = {};
  if (!total) return out;
  for (const [userId, r] of entries) {
    const share = Math.round((r.total / total) * BOSS_REWARD_POOL);
    out[userId] = Math.max(BOSS_REWARD_MIN, Math.min(BOSS_REWARD_MAX, share));
  }
  return out;
}

/* ---------------- Daily Treasure Hunt ----------------
 * The bot hides one chest a day in a rotating spot (a channel feed or
 * a den view) and drops a hint in The Lobby. First member to click it
 * claims 25–40🪙 — the claim, prize and winner are all decided and
 * recorded on the server; the client only renders the chest. */
const TREASURE_SPOTS = [
  { id: 'chan-lobby', kind: 'channel', target: 'The Lobby', hint: 'where the pack gathers first' },
  { id: 'chan-clips', kind: 'channel', target: 'Clips & Videos', hint: 'among the clips and videos' },
  { id: 'chan-pics', kind: 'channel', target: 'Pics', hint: 'in the picture pile' },
  { id: 'chan-music', kind: 'channel', target: 'Music', hint: 'where the tracks play' },
  { id: 'chan-chill', kind: 'channel', target: 'Chill Chat', hint: 'in the chill corner' },
  { id: 'chan-pets', kind: 'channel', target: 'Pack Pets', hint: 'with the real-life good boys and girls' },
  { id: 'chan-memes', kind: 'channel', target: 'Memes', hint: 'buried under the memes' },
  { id: 'chan-night-owls', kind: 'channel', target: 'Night Owls', hint: 'where the late-night wolves roost' },
  { id: 'chan-tavern', kind: 'channel', target: 'The Tavern', hint: 'by the tavern hearth' },
  { id: 'chan-quest-board', kind: 'channel', target: 'Quest Board', hint: 'pinned near the quest board' },
  { id: 'view-arcade', kind: 'view', target: 'arcade', hint: 'among the arcade machines' },
  { id: 'view-shop', kind: 'view', target: 'shop', hint: 'on a shelf in the Pack Shop' },
  { id: 'view-pets', kind: 'view', target: 'pets', hint: 'where the companions play' },
  { id: 'view-leaderboard', kind: 'view', target: 'leaderboard', hint: 'under the leaderboard' },
  { id: 'view-pack', kind: 'view', target: 'pack', hint: 'with the pack itself' },
];
const TREASURE_MIN_PRIZE = 25;
const TREASURE_MAX_PRIZE = 40;
function treasureSpot(id) { return TREASURE_SPOTS.find((s) => s.id === id) || null; }
function newTreasureState(ts, randInt) {
  const rand = randInt || defaultRandInt;
  const spot = TREASURE_SPOTS[rand(TREASURE_SPOTS.length)];
  return {
    date: dayKey(ts), spotId: spot.id,
    prize: TREASURE_MIN_PRIZE + rand(TREASURE_MAX_PRIZE - TREASURE_MIN_PRIZE + 1),
    claimedBy: null, claimedAt: null, announced: false,
  };
}

/* ---------------- Auction House ----------------
 * Members auction owned shop UNLOCKS (cosmetics, auras, frames,
 * banners, the custom-title unlock). Listing escrows the item out of
 * the seller's owned set; bids escrow coins, outbid refunds are
 * immediate, settlement transfers the item and pays the seller minus
 * a 5% house fee (a gentle sink). Anti-abuse: no self-bidding, min
 * increments, bid caps, anti-snipe extension, one active listing per
 * item per seller (the escrow makes duplicates impossible anyway). */
const AUCTION_MIN_START = 10;
const AUCTION_MAX_START = 2000;
const AUCTION_MAX_BID = 2500;
const AUCTION_FEE_RATE = 0.05;
const AUCTION_DURATIONS = [
  { hours: 6, label: '6 hours' }, { hours: 24, label: '24 hours' },
  { hours: 72, label: '3 days' },
];
const AUCTION_NOTABLE = 300; // bot announces auctions at/above this
const AUCTION_ANTI_SNIPE_MS = 5 * 60 * 1000;
function auctionMinNextBid(auction) {
  if (!auction.highBid) return auction.startingBid;
  return auction.highBid + Math.max(5, Math.ceil(auction.highBid * 0.05));
}
function auctionSellerPayout(highBid) {
  return highBid - Math.floor(highBid * AUCTION_FEE_RATE);
}

module.exports = {
  LOTTERY_TICKET_PRICE, LOTTERY_MAX_TICKETS, LOTTERY_SEED,
  lotteryDrawAt, newLotteryRound, lotteryPot, lotteryTicketCount, drawLotteryWinner,
  SLOT_SYMBOLS, SLOT_MIN_STAKE, SLOT_MAX_STAKE, SLOT_DAILY_SPINS, SLOT_DAILY_WAGER,
  SLOT_MAX_PAYOUT, SLOT_PAIR_MULT, slotSymbol, resolveSlots, slotsRtp,
  SCRATCH_PRIZES, SCRATCH_DAILY_CAP, SCRATCH_ITEM_ID, scratchEv, drawScratch,
  RACE_MIN_STAKE, RACE_MAX_STAKE, RACE_DAILY_BETS, RACE_DAILY_WAGER, RACE_COOLDOWN_MS,
  RACE_FIELD_SIZE, RACE_MIN_FIELD, RACE_MAX_MULT, WILD_RACERS, raceField, runRace,
  BOSSES, BOSS_HP, BOSS_DAILY_DAMAGE_CAP, BOSS_REWARD_POOL, BOSS_REWARD_MIN,
  BOSS_REWARD_MAX, BOSS_DAMAGE, bossForWeek, newBossState, applyBossDamage, bossRewards,
  TREASURE_SPOTS, TREASURE_MIN_PRIZE, TREASURE_MAX_PRIZE, treasureSpot, newTreasureState,
  AUCTION_MIN_START, AUCTION_MAX_START, AUCTION_MAX_BID, AUCTION_FEE_RATE,
  AUCTION_DURATIONS, AUCTION_NOTABLE, AUCTION_ANTI_SNIPE_MS,
  auctionMinNextBid, auctionSellerPayout,
};
