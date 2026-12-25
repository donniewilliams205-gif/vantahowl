'use strict';
/*
 * Vantahowl — server-backed community site for Bludhound420 and the pack.
 * Node + Express 4 + Socket.IO 4, JSON datastore, bcryptjs, JWT cookie auth.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { Server } = require('socket.io');

const { Store, uid } = require('./lib/store');
const { dayKey, weekKey, ageFromDob, youtubeId, sniffImage, maskProfanity, cleanText } = require('./lib/util');
const game = require('./lib/game');
const trivia = require('./lib/trivia');
const nicknames = require('./lib/nicknames');
const emotesLib = require('./lib/emotes');
const automod = require('./lib/automod');
const mottoLib = require('./lib/motto');
const petsLib = require('./lib/pets');
const packQuests = require('./lib/quests');
const tavernLib = require('./lib/tavern');
const releasesLib = require('./lib/releases');
const diceLib = require('./lib/dice');
const duelsLib = require('./lib/duels');
const weeklyQuest = require('./lib/weekly-quest');
const shopLib = require('./lib/shop');
const autopilot = require('./lib/autopilot');
const themesLib = require('./lib/themes');
const gamesLib = require('./lib/games');
const autopilot2 = require('./lib/autopilot2');
const community = require('./lib/community');
const winter = require('./lib/winter');

/* ---------------- config ---------------- */
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const FOUNDER_USERNAME = (process.env.FOUNDER_USERNAME || 'bludhound420').toLowerCase();
const BOT_USERNAME = 'vantahowl_bot';
const JWT_SECRET = process.env.JWT_SECRET || 'vantahowl-dev-secret-change-me';
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_COOKIE = 'vh_session';
const CSRF_COOKIE = 'vh_csrf';
const REACTIONS = ['🔥', '❤️', '🌿', '🎮', '👑', '🐺'];
const VIBES = ['Hyped', 'Chill', 'Locked in', 'Lifted', 'Tired', 'Low'];

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const store = new Store(DATA_DIR);
const db = store.data;

/* Seed the five default channels on first boot. */
if (!Array.isArray(db.channels) || db.channels.length === 0) {
  const seed = [
    { name: 'The Lobby', emoji: '🌕', topic: 'Where the pack gathers. Say hey, drop a howl.' },
    { name: 'Clips & Videos', emoji: '🎬', topic: 'Your best clips and full videos.' },
    { name: 'Pics', emoji: '📸', topic: 'Screenshots, setups, pets, fits — show the pack.' },
    { name: 'Music', emoji: '🎵', topic: 'Tracks, playlists and the Song of the Day.' },
    { name: 'Chill Chat', emoji: '☕', topic: 'Low-key talk. No pressure, just vibes.' },
  ];
  db.channels = seed.map((c, i) => ({ id: uid('chan_'), name: c.name, emoji: c.emoji, topic: c.topic, hidden: false, order: i }));
  for (const c of db.channels) db.messages[c.id] = [];
  store.save();
}
/* Feature-pack migration: newer default channels appear on existing data too. */
(function ensureNewChannels() {
  const want = [
    { name: 'Pack Pets', emoji: '🐾', topic: 'Pet pics only. All good boys and girls welcome.', gate: null },
    { name: 'Stoner Lounge', emoji: '🌿', topic: '21+ chill corner. Adults only, keep it mellow.', gate: '21+' },
    { name: 'Setup Showcase', emoji: '🖥️', topic: 'Show off your battlestation. Rigs, desks, RGB — flex your setup.', gate: null },
    { name: 'Express Yourself', emoji: '🎨', topic: 'Art, fits, tattoos, poems — your style, your story. Be you, pack.', gate: null },
    { name: 'Loot & Wins', emoji: '🏆', topic: 'Flex the victories. Rare drops, big wins, hard-earned glory.', gate: null },
    { name: 'Memes', emoji: '😂', topic: 'Pack humor. Keep it funny, keep it kind.', gate: null },
    { name: 'The Workshop', emoji: '🔧', topic: 'PC build help, tech questions, troubleshooting. No dumb questions here.', gate: null },
    { name: 'Game Night HQ', emoji: '🎯', topic: 'Plan Game Nights, polls, squads and LFG for Saturday nights.', gate: null },
    { name: 'Patch Notes', emoji: '📰', topic: "Game news, updates, patch talk and what's dropping next.", gate: null },
    { name: 'Fan Art & Edits', emoji: '🎨', topic: 'Your art, edits, thumbnails and creations — show the pack.', gate: null },
    { name: 'Snack Bar', emoji: '🍕', topic: 'Food pics, munchie runs and snack rankings. Bring napkins.', gate: null },
    { name: 'Night Owls', emoji: '🌙', topic: "For the pack that's up way too late. Quiet hours, loud thoughts.", gate: null },
    { name: 'The Tavern', emoji: '🏰', topic: 'Pull up a stool by the fire. Quests, characters and glorious nonsense.', gate: null },
    { name: 'Quest Board', emoji: '📜', topic: 'Post and claim gaming quests: LFG, challenges, achievement hunts and co-op runs.', gate: null },
    { name: 'Hall of Fame', emoji: '🏆', topic: 'The winners wall. Clip Contest champions, Pack MVPs and Game Night legends live here forever.', gate: null },
    { name: 'Horror Corner', emoji: '👻', topic: 'Horror games, scary movies and things that go bump in the night. Enter if you dare.', gate: null },
    { name: 'Anime Club', emoji: '🌸', topic: 'Anime talk, recommendations and watch picks. Dubs, subs and everything in between.', gate: null },
    { name: 'The Jukebox', emoji: '🎵', topic: 'Songs on repeat, Pack-made tracks and the one stuck in your head right now.', gate: null },
    { name: 'The Mod Den', emoji: '🐉', topic: 'Game mods and modded builds: showcases, loadouts, WIPs and help getting yours running.', gate: null },
    { name: 'The Dice Den', emoji: '🎲', topic: 'Tabletop, D&D and character talk. Roll initiative — /roll works right in chat.', gate: null },
    { name: 'Loadouts & Builds', emoji: '🏹', topic: 'Warzone and MW4 loadouts, class setups and meta talk. Drop your build.', gate: null },
    { name: 'Movie Night', emoji: '🎬', topic: 'Watch-party picks and what-to-watch talk. Horror Fridays, anyone?', gate: null },
    { name: 'Starwatch', emoji: '🌌', topic: 'Moon phases, night skies and stargazing. The blood moon keeps the schedule.', gate: null },
    { name: 'Grind & Gains', emoji: '🏋️', topic: 'Workouts, progress pics and accountability. Small reps, big howls.', gate: null },
    { name: 'Confession Den', emoji: '🎭', topic: 'Anonymous confessions. No names shown — mods can still see who posted, and the Guardian still watches.', gate: null, anonymous: true },
  ];
  let changed = false;
  for (const w of want) {
    if (!db.channels.some((c) => c.name === w.name)) {
      const ch = { id: uid('chan_'), name: w.name, emoji: w.emoji, topic: w.topic, hidden: false, order: db.channels.length, gate: w.gate, anonymous: !!w.anonymous };
      db.channels.push(ch);
      if (!db.messages[ch.id]) db.messages[ch.id] = [];
      changed = true;
    }
  }
  for (const c of db.channels) {
    if (c.name === 'Confession Den' && c.anonymous !== true) { c.anonymous = true; changed = true; }
  }
  if (!db.howl || typeof db.howl !== 'object') { db.howl = { total: 0, daily: { date: '', count: 0 } }; changed = true; }
  if (changed) store.save();
})();
for (const u of db.users) game.ensureUserShape(u);

/* Pack Guardian migration: settings + mod queue exist on older data too. */
if (!db.automod || typeof db.automod !== 'object') db.automod = { ...automod.DEFAULT_SETTINGS };
else db.automod = Object.assign({ ...automod.DEFAULT_SETTINGS }, db.automod);
if (!Array.isArray(db.modQueue)) db.modQueue = [];
/* Donnie's call (2026-12-02): "let people cuss, that's not an issue."
   One-time migration on existing data: turn OFF the profanity mask and the
   Guardian's profanity signal. He can re-enable either in the Console. */
if (!db.settings.cussAllowedV1) {
  db.settings.profanityMask = false;
  db.automod.profanity = false;
  db.settings.cussAllowedV1 = true;
  store.save();
}

/* Daily Pack Motto migration: older data gets an untouched cycle state. */
if (!db.motto || typeof db.motto !== 'object') {
  db.motto = { date: '', mottoIndex: -1, used: [] };
} else {
  if (typeof db.motto.date !== 'string') db.motto.date = '';
  if (!Number.isInteger(db.motto.mottoIndex)) db.motto.mottoIndex = -1;
  if (!Array.isArray(db.motto.used)) db.motto.used = [];
}

/* Vantahowl Bot activity counters (welcomes sent, motto posts, quest pins). */
if (!db.botStats || typeof db.botStats !== 'object') db.botStats = { welcomes: 0, mottoPosts: 0, weeklyQuestPosts: 0 };
if (typeof db.botStats.welcomes !== 'number') db.botStats.welcomes = 0;
if (typeof db.botStats.mottoPosts !== 'number') db.botStats.mottoPosts = 0;
if (typeof db.botStats.weeklyQuestPosts !== 'number') db.botStats.weeklyQuestPosts = 0;
for (const k of ['triviaPosts', 'howlPosts', 'spotlightPosts', 'recapPosts', 'anniversaryPosts', 'clipCrowns', 'bloodMoonPosts', 'lotteryPosts', 'bossPosts', 'treasurePosts', 'auctionPosts', 'quotePosts', 'historyPosts', 'weatherPosts', 'inactiveNudges', 'welcomeChainsCompleted', 'pollPosts', 'talentPosts', 'hypePosts', 'luckyPosts', 'founderMsgPosts', 'newYearPosts']) {
  if (typeof db.botStats[k] !== 'number') db.botStats[k] = 0;
}

/* Autopilot (v1.9.0) migration: persisted markers for every self-running
 * bot job, so restarts and repeat reads can never double-post. Each job
 * advances its marker even when its Console toggle is off (house rule),
 * so re-enabling never dumps a stale backlog. */
if (!db.autopilot || typeof db.autopilot !== 'object') db.autopilot = {};
{
  const ap = db.autopilot;
  if (!ap.dailyTrivia || typeof ap.dailyTrivia !== 'object') ap.dailyTrivia = { date: '', qIndex: -1, answeredBy: null, answeredAt: null, used: [] };
  if (!Array.isArray(ap.dailyTrivia.used)) ap.dailyTrivia.used = [];
  if (!ap.howl || typeof ap.howl !== 'object') ap.howl = { date: '', index: -1, used: [] };
  if (!Array.isArray(ap.howl.used)) ap.howl.used = [];
  if (typeof ap.spotlightWeek !== 'string') ap.spotlightWeek = '';
  if (typeof ap.recapWeek !== 'string') ap.recapWeek = '';
  if (typeof ap.clipWeek !== 'string') ap.clipWeek = '';
  if (typeof ap.bloodMoonDay !== 'string') ap.bloodMoonDay = '';
  if (!ap.anniversaries || typeof ap.anniversaries !== 'object') ap.anniversaries = {};
  if (!ap.clipOfWeek || typeof ap.clipOfWeek !== 'object') ap.clipOfWeek = null;
  /* Autopilot II (v1.12.0) daily-post markers, same house rules. */
  if (typeof ap.quoteDay !== 'string') ap.quoteDay = '';
  if (typeof ap.historyDay !== 'string') ap.historyDay = '';
  if (typeof ap.weatherDay !== 'string') ap.weatherDay = '';
}
/* Inactive-nudge migration: seed lastActiveAt for existing members
 * from their last streak day when we have one, else their join date.
 * Internal only — never serialized in publicUser, never shown. */
for (const u of db.users) {
  if (typeof u.lastActiveAt !== 'number' || !(u.lastActiveAt > 0)) {
    const streakDay = u.streak && u.streak.lastDate
      ? Date.parse(u.streak.lastDate + 'T12:00:00Z') : NaN;
    u.lastActiveAt = Number.isFinite(streakDay) ? streakDay : (u.createdAt || Date.now());
  }
}

/* Weekly Quest migration: which week the bot last pinned to the board. */
if (!db.weeklyQuest || typeof db.weeklyQuest !== 'object') db.weeklyQuest = { announcedWeek: '' };
if (typeof db.weeklyQuest.announcedWeek !== 'string') db.weeklyQuest.announcedWeek = '';

/* Games & Economy (v1.11.0) migration: lottery/boss/treasure/auction
 * state shapes on older data too. Shape only here — the lazy jobs
 * (ensureGames) run at listen/bootstrap once io exists. */
if (!db.games || typeof db.games !== 'object') {
  db.games = { lottery: null, lastLottery: null, boss: null, treasure: null, auctions: [], races: [] };
}
if (!Array.isArray(db.games.auctions)) db.games.auctions = [];
if (!Array.isArray(db.games.races)) db.games.races = [];

/* Community (v1.13.0) migration: weekly poll state, Kudos Wall,
 * Clan Houses (+ clan chat), Watch Party queue. Shape only here. */
if (!db.community || typeof db.community !== 'object') db.community = {};
{
  const cm = db.community;
  if (!cm.poll || typeof cm.poll !== 'object') cm.poll = { weekKey: '', announcedWeek: '', votes: {}, rewarded: {} };
  if (typeof cm.poll.weekKey !== 'string') cm.poll.weekKey = '';
  if (typeof cm.poll.announcedWeek !== 'string') cm.poll.announcedWeek = '';
  if (!cm.poll.votes || typeof cm.poll.votes !== 'object') cm.poll.votes = {};
  if (!cm.poll.rewarded || typeof cm.poll.rewarded !== 'object') cm.poll.rewarded = {};
  if (!Array.isArray(cm.kudosWall)) cm.kudosWall = [];
  if (!Array.isArray(cm.clans)) cm.clans = [];
  if (!cm.clanMessages || typeof cm.clanMessages !== 'object') cm.clanMessages = {};
  if (!cm.watch || typeof cm.watch !== 'object') cm.watch = { queue: [], skipVotes: {} };
  if (!Array.isArray(cm.watch.queue)) cm.watch.queue = [];
  if (!cm.watch.skipVotes || typeof cm.watch.skipVotes !== 'object') cm.watch.skipVotes = {};
}

/* Winter Howl (v1.14.0) migration: resolutions wall, talent show,
 * hype meter, lucky window and founder-message markers. Shape only
 * here — lazy jobs run at boot/bootstrap once io exists. */
if (!db.winter || typeof db.winter !== 'object') db.winter = {};
{
  const w = db.winter;
  if (!Array.isArray(w.resolutions)) w.resolutions = [];
  if (typeof w.newYearAnnounced !== 'number') w.newYearAnnounced = 0;
  if (!w.talent || typeof w.talent !== 'object') w.talent = { date: '', lastShow: null };
  if (typeof w.talent.date !== 'string') w.talent.date = '';
  if (!w.hype || typeof w.hype !== 'object') {
    w.hype = { startAt: 0, points: 0, contributors: {}, announced: [], rewarded: false, announcedEnd: false };
  }
  if (!w.hype.contributors || typeof w.hype.contributors !== 'object') w.hype.contributors = {};
  if (!Array.isArray(w.hype.announced)) w.hype.announced = [];
  if (!w.lucky || typeof w.lucky !== 'object') w.lucky = { date: '', announced: false, claimed: {} };
  if (!w.lucky.claimed || typeof w.lucky.claimed !== 'object') w.lucky.claimed = {};
  if (!w.founderMsg || typeof w.founderMsg !== 'object') {
    w.founderMsg = { date: '', index: -1, used: [], postedDate: '' };
  }
  if (!Array.isArray(w.founderMsg.used)) w.founderMsg.used = [];
}

/** Roll (once per dayKey) and return the public Daily Pack Motto payload. */
function ensureMotto() {
  const before = JSON.stringify(db.motto);
  const picked = mottoLib.pickMotto(db.motto, dayKey());
  if (JSON.stringify(db.motto) !== before) {
    store.saveSoon();
    /* A brand-new day just rolled (state changed) — the bot announces the
     * motto in The Lobby. Same-day reads never re-roll, so a restart can
     * never double-post. A bot hiccup must never break the motto itself. */
    try { botAnnounceMotto(picked.text); } catch (e) { console.error('motto bot failed', e); }
  }
  return {
    text: picked.text,
    date: db.motto.date,
    cycleDay: picked.cycleDay,
    poolSize: picked.poolSize,
  };
}

/* ---------------- pack nicknames ----------------
 * Every member gets a random wolf/forest nickname. New signups are assigned
 * one at signup; this startup backfill covers members who joined before the
 * feature existed (Founder included). Nicknames start unequipped — each
 * member chooses whether to wear theirs.
 */
function takenNicknames(exceptId) {
  const taken = [];
  for (const x of db.users) {
    if (x.id !== exceptId && x.nickname) taken.push(x.nickname);
  }
  return taken;
}
/* Nickname styles: a member's explicit style choice always wins. On
 * 'auto', the pool follows the gender they stated at signup — female
 * members get a pretty name, male members an epic one, and anyone who
 * didn't say (or picked 'other') gets the classic pack pool. Gender is
 * private: it only steers this pick and is never sent to clients. */
const NICKNAME_STYLES = ['auto', 'pretty', 'epic', 'classic'];
const GENDERS = ['female', 'male', 'other'];
function resolveNicknamePool(user) {
  const style = (user && user.nicknameStyle) || 'auto';
  if (style === 'pretty' || style === 'epic' || style === 'classic') return style;
  if (user && user.gender === 'female') return 'pretty';
  if (user && user.gender === 'male') return 'epic';
  return 'classic';
}
function generateForStyle(pool, taken) {
  if (pool === 'pretty') return nicknames.generatePrettyNickname(taken);
  if (pool === 'epic') return nicknames.generateEpicNickname(taken);
  return nicknames.generateNickname(taken);
}
function assignNickname(user) {
  user.nickname = generateForStyle(resolveNicknamePool(user), takenNicknames(user.id));
  if (typeof user.nicknameEquipped !== 'boolean') user.nicknameEquipped = false;
  return user.nickname;
}
(function backfillNicknames() {
  let changed = false;
  for (const u of db.users) {
    if (u.role === 'bot') continue; // the bot wears no pack nickname
    if (typeof u.nicknameEquipped !== 'boolean') { u.nicknameEquipped = false; changed = true; }
    if (!u.nickname) { assignNickname(u); changed = true; }
  }
  if (changed) store.save();
})();

/* Official built-in emotes: seeded approved on boot, no approval needed. */
if (emotesLib.seedBuiltinEmotes(db, uid)) store.save();

/* ---------------- Vantahowl Bot account ----------------
 * A system user (role 'bot') that welcomes new members and posts the
 * daily motto. Seeded once, idempotent. Its password hash is random
 * garbage (not a bcrypt hash of anything), and /api/login refuses bot
 * accounts outright — it can never be logged into. */
(function seedBotUser() {
  if (db.users.some((u) => u.username === BOT_USERNAME)) return;
  const bot = game.ensureUserShape({
    id: uid('user_'), username: BOT_USERNAME, displayName: 'Vantahowl Bot',
    passwordHash: crypto.randomBytes(32).toString('hex'),
    dob: '2000-01-01', role: 'bot', banned: false, createdAt: Date.now(),
    coins: 0, points: 0, badges: [], statusLine: '🤖 Beep boop — I keep the den cozy.',
    accent: '#7C5CFF', vibe: null, lastSpinDate: null, sprintBest: null,
    loginFails: 0, lockedUntil: 0,
  });
  db.users.push(bot);
  store.save();
})();
function getBotUser() { return findUserByName(BOT_USERNAME); }

/* ---------------- helpers ---------------- */
function securityLog(event, detail) {
  db.securityLog.push({ at: new Date().toISOString(), event, detail: String(detail || '') });
  if (db.securityLog.length > 1000) db.securityLog.splice(0, db.securityLog.length - 1000);
  store.saveSoon();
}

function findUser(id) { return db.users.find((u) => u.id === id) || null; }
function findUserByName(name) {
  return db.users.find((u) => u.username.toLowerCase() === String(name || '').toLowerCase()) || null;
}
function findChannel(id) { return db.channels.find((c) => c.id === id) || null; }
function findPost(id) { return db.posts.find((p) => p.id === id) || null; }

/* Compact Pack Companion badge for user payloads (profiles, members, posts). */
function petBadge(u) {
  if (!u || !u.pet) return null;
  const def = petsLib.petById(u.pet.typeId);
  if (!def) return null;
  const level = petsLib.levelFromXp(u.pet.xp || 0);
  return {
    typeId: def.id, name: u.pet.name || def.name, emoji: def.emoji,
    level,
    evolution: petsLib.evolutionFor(def.id, level),
    aura: shopLib.publicPetAura(u), // Pack Shop cosmetic (item id or null)
  };
}

/**
 * Quietly grant companion XP for den activity (posts, chat). Wrapped so a
 * pet bug can never break posting or chatting: worst case the pet just
 * misses a treat. Chat XP is capped per day inside the pet record.
 */
function grantPetXp(user, amount, opts) {
  try {
    if (!user || !user.pet || !(amount > 0)) return 0;
    if (opts && opts.chat) {
      const today = dayKey();
      if (user.pet.chatXpDate !== today) { user.pet.chatXpDate = today; user.pet.chatXpToday = 0; }
      const room = Math.max(0, petsLib.CHAT_XP_DAILY_CAP - (user.pet.chatXpToday || 0));
      amount = Math.min(amount, room);
      if (amount <= 0) return 0;
      user.pet.chatXpToday += amount;
    }
    user.pet.xp = (user.pet.xp || 0) + amount;
    return amount;
  } catch (e) { return 0; }
}

/* Clan Houses (v1.13.0): a member's house, for profile rosters. */
function clanOf(userId) {
  if (!userId || !db.community || !Array.isArray(db.community.clans)) return null;
  return db.community.clans.find((c) => c.memberIds.includes(userId)) || null;
}
function clanBadge(u) {
  const c = u ? clanOf(u.id) : null;
  return c ? { id: c.id, name: c.name, color: c.color, emoji: c.emoji } : null;
}
function publicUser(u, viewer) {
  if (!u) return null;
  const rank = game.rankFor(u.points);
  const base = {
    id: u.id, username: u.username, displayName: u.displayName, role: u.role,
    bot: u.role === 'bot',
    pet: petBadge(u),
    clan: clanBadge(u),
    cosmetics: shopLib.publicCosmetics(u), // Pack Shop glow/frame/title
    // Pack nickname: visible to others only while equipped; the owner always sees their own.
    nickname: u.nickname && (u.nicknameEquipped || (viewer && viewer.id === u.id)) ? u.nickname : null,
    nicknameEquipped: !!u.nicknameEquipped,
    rank, badges: u.badges, statusLine: u.statusLine || '', accent: u.accent || '#E1062C',
    banner: u.banner || '', nowPlaying: u.nowPlaying || '',
    avatar: u.avatar || '', bio: u.bio || '', pronouns: u.pronouns || '',
    location: u.location || '', favoriteGame: u.favoriteGame || '',
    platform: u.platform || '',
    links: {
      kick: (u.links && u.links.kick) || '', youtube: (u.links && u.links.youtube) || '',
      twitch: (u.links && u.links.twitch) || '', instagram: (u.links && u.links.instagram) || '',
      tiktok: (u.links && u.links.tiktok) || '', x: (u.links && u.links.x) || '',
    },
    gamertags: {
      steam: (u.gamertags && u.gamertags.steam) || '', xbox: (u.gamertags && u.gamertags.xbox) || '',
      psn: (u.gamertags && u.gamertags.psn) || '', nintendo: (u.gamertags && u.gamertags.nintendo) || '',
      epic: (u.gamertags && u.gamertags.epic) || '', discord: (u.gamertags && u.gamertags.discord) || '',
    },
    kudosReceived: (u.stats && u.stats.kudosReceived) || 0,
    createdAt: u.createdAt,
  };
  if (viewer && viewer.id === u.id) {
    base.coins = u.coins;
    base.points = u.points;
    base.weeklyPoints = u.weekly && u.weekly.key === weekKey() ? u.weekly.points : 0;
    base.vibe = u.vibe || null;
    base.lastSpinDate = u.lastSpinDate || null;
    base.sprintBest = u.sprintBest || null;
    base.stats = u.stats;
    base.streak = u.streak ? u.streak.count : 0;
    base.streakBest = u.streak ? u.streak.best : 0;
    base.howls = u.howls ? { total: u.howls.total, streak: u.howls.streak } : { total: 0, streak: 0 };
    base.kudosLeft = game.kudosLeft(u);
    /* Own nickname style choice (drives the profile editor). NOTE: the
     * member's gender is deliberately never exposed here — not even to
     * the owner through this serializer; it stays a server-side field. */
    base.nicknameStyle = u.nicknameStyle || 'auto';
    /* v1.10.0 theme picks — owner-only; they style the member's own view. */
    base.theme = { ...themesLib.ensureThemeState(u) };
  }
  return base;
}

function blockedIds(user) {
  if (!user) return new Set();
  return new Set(db.blocks.filter((b) => b.userId === user.id).map((b) => b.blockedId));
}
function isHiddenAuthor(authorId, viewer) {
  const author = findUser(authorId);
  if (author && author.banned) return true;
  if (viewer && blockedIds(viewer).has(authorId)) return true;
  return false;
}
function canSeeChannel(channel, user) {
  if (!channel) return false;
  if (channel.gate === '21+') {
    // Hard server-side age gate: under-21 (and anonymous) users never see it.
    if (!user) return false;
    const age = ageFromDob(user.dob);
    if (age === null || age < 21) return false;
  }
  if (!channel.hidden) return true;
  return !!user && (user.role === 'founder' || user.role === 'moderator');
}

/* Pseudo-author for system messages (Trivia Moon). */
const SYSTEM_AUTHOR = {
  id: 'system', username: 'trivia_moon', displayName: '🎲 Trivia Moon', role: 'system',
  nickname: null, nicknameEquipped: false,
  rank: { id: 'alpha', name: 'Alpha', icon: '🌕', next: null }, badges: [],
  statusLine: '', accent: '#FFB020', banner: '', nowPlaying: '', createdAt: 0,
  avatar: '', bio: '', pronouns: '', location: '', favoriteGame: '', platform: '',
  links: { kick: '', youtube: '', twitch: '', instagram: '', tiktok: '', x: '' },
  gamertags: { steam: '', xbox: '', psn: '', nintendo: '', epic: '', discord: '' },
  pet: null, bot: false, cosmetics: { glow: null, frame: null, banner: null, title: '' },
};
function authorFor(authorId, viewer) {
  if (authorId === 'system') return SYSTEM_AUTHOR;
  return publicUser(findUser(authorId), viewer);
}

/* Confession Den anonymity (v1.13.0): the channel is a real channel,
 * but authorship is masked at EVERY serializer. The server keeps the
 * real authorId for moderation; only founder/mods see who posted.
 * Everyone else (author included) sees the Anonymous Wolf — plus a
 * `mine` flag so the author can still delete their own confession. */
const ANON_AUTHOR = {
  id: 'anonymous', username: 'anonymous_wolf', displayName: '🎭 Anonymous Wolf',
  role: 'member', nickname: null, nicknameEquipped: false,
  rank: { id: 'pup', name: 'Pup', icon: '🎭', next: null }, badges: [],
  statusLine: '', accent: '#8a8f98', banner: '', nowPlaying: '', createdAt: 0,
  avatar: '', bio: '', pronouns: '', location: '', favoriteGame: '', platform: '',
  links: { kick: '', youtube: '', twitch: '', instagram: '', tiktok: '', x: '' },
  gamertags: { steam: '', xbox: '', psn: '', nintendo: '', epic: '', discord: '' },
  pet: null, clan: null, bot: false, cosmetics: { glow: null, frame: null, banner: null, title: '' },
  kudosReceived: 0,
};
function isAnonChannel(channel) { return !!(channel && channel.anonymous); }
function isStaff(user) { return !!user && (user.role === 'founder' || user.role === 'moderator'); }
/** Author payload honoring anonymity: staff see the real author. */
function maskedAuthor(authorId, viewer, anonymous) {
  if (anonymous && !isStaff(viewer)) return ANON_AUTHOR;
  return publicUser(findUser(authorId), viewer);
}
function serializePost(p, viewer) {
  const channel = findChannel(p.channelId);
  const anonymous = isAnonChannel(channel);
  const comments = db.comments
    .filter((c) => c.postId === p.id && !isHiddenAuthor(c.authorId, viewer))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((c) => ({
      id: c.id, text: c.text, createdAt: c.createdAt,
      author: maskedAuthor(c.authorId, viewer, anonymous),
      mine: !!(viewer && viewer.id === c.authorId),
    }));
  const reactions = {};
  for (const [emoji, users] of Object.entries(p.reactions || {})) {
    if (users.length) reactions[emoji] = { count: users.length, mine: viewer ? users.includes(viewer.id) : false };
  }
  return {
    id: p.id, channelId: p.channelId, text: p.text, image: p.image || null,
    youtubeId: p.youtubeId || null, createdAt: p.createdAt,
    author: maskedAuthor(p.authorId, viewer, anonymous),
    anonymous, mine: !!(viewer && viewer.id === p.authorId),
    comments, reactions,
    gifts: (p.gifts || []).map((g) => ({ ...g, from: publicUser(findUser(g.fromId), viewer) })),
    spotlight: db.settings.spotlightPostId === p.id,
    crowned: !!p.crowned,
    clipVotes: Array.isArray(p.clipVotes) ? p.clipVotes.length : 0,
    clipVoted: !!(viewer && Array.isArray(p.clipVotes) && p.clipVotes.includes(viewer.id)),
    pinned: !!p.pinned,
    bookmarked: !!(viewer && Array.isArray(viewer.bookmarks) && viewer.bookmarks.includes(p.id)),
  };
}

/* ---------------- notifications ----------------
 * Per-user inbox (kudos / gifts / DMs / @mentions), stored in
 * db.notifications, capped at the latest 50 per user. Live copies are
 * pushed to the recipient's personal socket room ('user:<id>', the same
 * room DM alerts use); the REST endpoints below are the source of truth. */
function serializeNotification(n, viewer) {
  /* Deep-link support: when refId points at a post, also hand the client
   * the post's channel so a click can jump straight to it. Null-safe for
   * older notifications whose refs no longer resolve. */
  let refChannelId = null;
  if (n.refId) {
    const post = findPost(n.refId);
    if (post) refChannelId = post.channelId;
  }
  return {
    id: n.id, type: n.type, text: n.text, createdAt: n.createdAt, read: !!n.read,
    refId: n.refId || null, refChannelId,
    from: n.fromId ? publicUser(findUser(n.fromId), viewer) : null,
  };
}
function unreadNotifCount(user) {
  if (!user || !Array.isArray(db.notifications)) return 0;
  return db.notifications.filter((n) => n.userId === user.id && !n.read).length;
}
function notifyUser(recipientId, type, text, fromId, refId) {
  if (!recipientId || (fromId && recipientId === fromId)) return null; // never notify yourself
  const recipient = findUser(recipientId);
  if (!recipient || recipient.banned) return null;
  if (!Array.isArray(db.notifications)) db.notifications = [];
  const n = {
    id: uid('ntf_'), userId: recipientId, type, text: cleanText(text, 300),
    fromId: fromId || null, refId: refId || null, createdAt: Date.now(), read: false,
  };
  db.notifications.push(n);
  const mine = db.notifications.filter((x) => x.userId === recipientId);
  if (mine.length > 50) {
    const drop = new Set(mine.slice(0, mine.length - 50).map((x) => x.id));
    db.notifications = db.notifications.filter((x) => !drop.has(x.id));
  }
  io.to('user:' + recipientId).emit('notif:new', { notification: serializeNotification(n, recipient) });
  store.saveSoon();
  return n;
}

/* @mentions: @username tokens with a word boundary (so emails don't match). */
function mentionedUsers(text, exceptId) {
  const found = [];
  const seen = new Set();
  const re = /(^|[^\w@])@([A-Za-z0-9_]{3,20})\b/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const u = findUserByName(m[2]);
    if (u && u.id !== exceptId && !seen.has(u.id)) { seen.add(u.id); found.push(u); }
  }
  return found;
}
function notifyMentions(text, actor, refId, where) {
  for (const u of mentionedUsers(text, actor.id)) {
    notifyUser(u.id, 'mention',
      actor.displayName + ' mentioned you in ' + where + ': "' + String(text).slice(0, 80) + '"',
      actor.id, refId || null);
  }
}

/* ---------------- Vantahowl Bot jobs ----------------
 * The bot speaks by writing straight into the stores (chat messages /
 * DMs) and emitting the same socket events a human send would. It never
 * goes through guardian checks, rewards or trivia — it is the house. */
function lobbyChannel() {
  return db.channels.find((c) => c.name === 'The Lobby') || db.channels[0] || null;
}
/** Persist a bot chat message in a channel + broadcast it. Returns the message. */
function botSay(channel, text) {
  const bot = getBotUser();
  if (!bot || !channel) return null;
  const msg = { id: uid('msg_'), authorId: bot.id, text, createdAt: Date.now() };
  if (!db.messages[channel.id]) db.messages[channel.id] = [];
  db.messages[channel.id].push(msg);
  if (db.messages[channel.id].length > 2000) {
    db.messages[channel.id].splice(0, db.messages[channel.id].length - 2000);
  }
  io.to('chan:' + channel.id).emit('chat:message', {
    channelId: channel.id,
    message: { id: msg.id, text: msg.text, createdAt: msg.createdAt, author: publicUser(bot, bot) },
  });
  store.saveSoon();
  return msg;
}
/** Welcome a freshly signed-up member: a DM from the bot + a Lobby shout. */
function botWelcome(user) {
  if (!automodSettings().welcomeBot) return;
  const bot = getBotUser();
  if (!bot) return;
  /* Skip the very first account (the Founder bootstrap signup) — there was
   * no pack to welcome them into yet. */
  if (db.users.filter((u) => u.role !== 'bot').length <= 1) return;
  const nick = user.nickname
    ? ' Your pack nickname is "' + user.nickname + '" — equip it from your profile whenever you like.'
    : '';
  const dmText = '🐺 Welcome to Vantahowl, ' + user.displayName + '! I\'m the Vantahowl Bot — I keep the den cozy while the pack sleeps.' + nick +
    '\n\nQuick pointers:\n👋 Say hi in The Lobby\n🐾 Pick a companion in 🐾 Pets\n🎨 Fill out your profile so the pack can find you\n🎮 Game Night is Saturdays 8 PM CT — pull up!' +
    (user.welcomeChain
      ? '\n\n🧭 Your welcome quests are live on the Den Feed (and in 🎯 Pack Quests): post an intro, say hi in chat, react, adopt a companion and spin the Howl Wheel — ' +
        autopilot2.WELCOME_TOTAL + '🪙 total, paid automatically as you go.'
      : '') +
    '\n\nHowl loud, be kind. 🤖';
  const dm = { id: uid('dm_'), fromId: bot.id, toId: user.id, text: dmText, createdAt: Date.now(), read: false };
  db.dms.push(dm);
  if (db.dms.length > 10000) db.dms.splice(0, db.dms.length - 10000);
  io.to('user:' + user.id).emit('dm:new', {
    from: publicUser(bot, user),
    message: { id: dm.id, text: dm.text, createdAt: dm.createdAt, mine: false },
  });
  /* No bell notification for the welcome DM — the DM badge is the alert,
   * and a brand-new member's bell starts clean. */
  const lobby = lobbyChannel();
  if (lobby) {
    botSay(lobby, '🐺 Welcome to the pack, @' + user.username + '! Say hi, grab a companion in 🐾 Pets, and check the motto up top.');
  }
  db.botStats.welcomes = (db.botStats.welcomes || 0) + 1;
  store.saveSoon();
}
/** Announce a freshly rolled daily motto in The Lobby. */
function botAnnounceMotto(text) {
  if (!automodSettings().mottoBot) return;
  const lobby = lobbyChannel();
  if (!lobby) return;
  if (botSay(lobby, '🌅 Today\'s Pack Motto: "' + text + '"')) {
    db.botStats.mottoPosts = (db.botStats.mottoPosts || 0) + 1;
    store.saveSoon();
  }
}
function questBoardChannel() {
  return db.channels.find((c) => c.name === 'Quest Board') || null;
}
/**
 * The automatic Weekly Quest (v1.7.0): when a new week's quest becomes
 * active, the bot pins it to the 📜 Quest Board as a post and drops a
 * one-liner in The Lobby. Lazy, motto-style — checked on boot, on
 * bootstrap, and on /api/weekly-quest reads — and guarded by
 * db.weeklyQuest.announcedWeek so restarts and repeat reads can never
 * double-post the same week. With the weeklyQuestBot toggle off the
 * marker still advances WITHOUT posting (same house rule as patch
 * notes), so re-enabling later never dumps a stale quest. Returns the
 * current quest payload either way; a bot hiccup never breaks the quest.
 */
function ensureWeeklyQuest() {
  const quest = weeklyQuest.questForWeek();
  try {
    if (db.weeklyQuest.announcedWeek !== quest.weekKey) {
      if (!automodSettings().weeklyQuestBot) {
        db.weeklyQuest.announcedWeek = quest.weekKey;
        store.save(); // durable: the marker must survive a crash, not just 250ms
      } else {
        const board = questBoardChannel();
        if (board && getBotUser()) {
          /* Mark first, then post: even if a post throws midway, this
           * week can never be announced twice. */
          db.weeklyQuest.announcedWeek = quest.weekKey;
          const deadline = new Date(quest.endsAt).toUTCString().slice(0, 16);
          botPost(board,
            '📜 WEEKLY QUEST — ' + quest.icon + ' ' + quest.title + '\n\n' +
            quest.desc + '\n\n' +
            '🎯 Goal: ' + quest.goal + '\n' +
            '🏆 Reward: ' + quest.coins + ' Howl Coins + ' + quest.points + ' rank points\n' +
            '⏳ Deadline: ' + deadline + ' 00:00 UTC — a fresh quest pins itself here every Monday.\n\n' +
            'Track your progress and claim in 🎯 Pack Quests. One claim per wolf, pack — good hunting! 🐺');
          const lobby = lobbyChannel();
          if (lobby) {
            botSay(lobby, '📜 New Weekly Quest on the Quest Board: ' + quest.icon + ' ' + quest.title +
              ' — ' + quest.goal.toLowerCase() + ' for ' + quest.coins + '🪙. Resets Monday!');
          }
          db.botStats.weeklyQuestPosts = (db.botStats.weeklyQuestPosts || 0) + 1;
          store.save();
        }
      }
    }
  } catch (e) { console.error('weekly quest bot failed', e); }
  return quest;
}

/* ---------------- Autopilot (v1.9.0) — the den runs itself ----------------
 * Every job is lazy (boot + bootstrap reads), marker-guarded, and
 * toggle-aware with the house rule: toggle off still advances the
 * marker silently. A bot hiccup never breaks a page load. */
function diceDenChannel() {
  return db.channels.find((c) => c.name === 'The Dice Den') || lobbyChannel();
}
function clipsChannel() {
  return db.channels.find((c) => c.name === 'Clips & Videos') || null;
}
function hallOfFameChannel() {
  return db.channels.find((c) => c.name === 'Hall of Fame') || lobbyChannel();
}
const DAILY_TRIVIA_REWARD = 20;
const CLIP_OF_WEEK_PRIZE = 50;

/** Daily Trivia: one auto-posted question a day in The Dice Den. */
function ensureDailyTrivia() {
  const ap = db.autopilot;
  const today = dayKey();
  if (ap.dailyTrivia.date === today) return;
  const idx = autopilot.pickDailyTrivia(ap.dailyTrivia, today, trivia.QUESTIONS.length);
  if (automodSettings().dailyTriviaBot) {
    const ch = diceDenChannel();
    if (ch && botSay(ch, '🧠 DAILY TRIVIA — first correct answer in this chat wins ' +
      DAILY_TRIVIA_REWARD + '🪙!\n❓ ' + trivia.QUESTIONS[idx].q)) {
      db.botStats.triviaPosts = (db.botStats.triviaPosts || 0) + 1;
    }
  }
  store.save();
}
/** Chat hook: first correct Daily Trivia answer in the Dice Den wins. */
function dailyTriviaCheck(channel, user, text) {
  try {
    const ap = db.autopilot;
    if (!ap || ap.dailyTrivia.date !== dayKey() || ap.dailyTrivia.answeredBy) return;
    const ch = diceDenChannel();
    if (!ch || channel.id !== ch.id) return;
    const q = trivia.QUESTIONS[ap.dailyTrivia.qIndex];
    if (!q || !trivia.isCorrect(q, text)) return;
    ap.dailyTrivia.answeredBy = user.id;
    ap.dailyTrivia.answeredAt = Date.now();
    game.awardCoins(store, user, DAILY_TRIVIA_REWARD, 'trivia:daily');
    user.stats.triviaWins = (user.stats.triviaWins || 0) + 1;
    game.checkBadges(user);
    botSay(ch, '🎉 ' + user.displayName + ' nailed the Daily Trivia: "' + q.answers[0] +
      '" (+' + DAILY_TRIVIA_REWARD + '🪙) — a fresh question drops tomorrow!');
    store.save();
  } catch (e) { console.error('daily trivia check failed', e); }
}
/** Howl of the Day: a rotating tip/fact in The Lobby, no repeats per cycle. */
function ensureHowlOfDay() {
  const ap = db.autopilot;
  const today = dayKey();
  if (ap.howl.date === today) return;
  const picked = autopilot.pickHowl(ap.howl, today);
  if (automodSettings().howlBot) {
    const lobby = lobbyChannel();
    if (lobby && botSay(lobby, '🐺 HOWL OF THE DAY — ' + picked.text)) {
      db.botStats.howlPosts = (db.botStats.howlPosts || 0) + 1;
    }
  }
  store.save();
}
/** Pack Spotlight: one member auto-spotlighted each week, rotating. */
function ensureSpotlight() {
  const ap = db.autopilot;
  const wk = weekKey();
  if (ap.spotlightWeek === wk) return;
  const member = autopilot.spotlightForWeek(db.users, Date.now());
  /* No pack yet (fresh install): don't burn the week's marker — the
   * spotlight lands as soon as the first member exists. */
  if (!member && automodSettings().spotlightBot) return;
  ap.spotlightWeek = wk;
  if (automodSettings().spotlightBot) {
    const lobby = lobbyChannel();
    if (member && lobby) {
      const pet = petBadge(member);
      const nick = member.nickname && member.nicknameEquipped ? ' "' + member.nickname + '"' : '';
      botSay(lobby, '🌟 PACK SPOTLIGHT — this week the moon shines on @' + member.username +
        ' (' + member.displayName + nick + ')! ' +
        (pet ? 'Running with ' + pet.emoji + ' ' + pet.name + ' (Lv ' + pet.level + '). ' : '') +
        'Show them some love, pack — kudos are free and refresh weekly. 🐺');
      db.botStats.spotlightPosts = (db.botStats.spotlightPosts || 0) + 1;
      notifyUser(member.id, 'spotlight', '🌟 You are this week\'s Pack Spotlight in The Lobby!', null, null);
    }
  }
  store.save();
}
/** Weekly Recap: Monday by-the-numbers post for the week that ended. */
function ensureWeeklyRecap() {
  const ap = db.autopilot;
  const wk = weekKey();
  if (ap.recapWeek === wk) return;
  ap.recapWeek = wk;
  if (automodSettings().recapBot) {
    const lobby = lobbyChannel();
    if (lobby && botSay(lobby, autopilot.formatRecap(autopilot.buildRecap(db, Date.now())))) {
      db.botStats.recapPosts = (db.botStats.recapPosts || 0) + 1;
    }
  }
  store.save();
}
/** Join anniversaries: monthly howls on each member's join day. */
function ensureAnniversaries() {
  const ap = db.autopilot;
  const today = dayKey();
  const due = autopilot.anniversariesDue(db.users, Date.now())
    .filter(({ user }) => ap.anniversaries[user.id] !== today);
  if (!due.length) return;
  for (const { user } of due) ap.anniversaries[user.id] = today;
  if (automodSettings().anniversaryBot) {
    const lobby = lobbyChannel();
    if (lobby) {
      for (const { user, months } of due) {
        botSay(lobby, '🎂 PACK ANNIVERSARY — @' + user.username + ' has run with the pack for ' +
          autopilot.anniversaryLabel(months) + ' today! Howl it up for them. 🐺🌕');
        db.botStats.anniversaryPosts = (db.botStats.anniversaryPosts || 0) + 1;
      }
    }
  }
  store.save();
}
/** Clip of the Week: last week's most-voted clip crowns itself Monday. */
function ensureClipOfWeek() {
  const ap = db.autopilot;
  const wk = weekKey();
  if (ap.clipWeek === wk) return;
  ap.clipWeek = wk;
  const clips = clipsChannel();
  const winner = clips ? autopilot.clipWinner(db.posts, clips.id, Date.now()) : null;
  if (winner && automodSettings().clipWeekBot) {
    const post = winner.post;
    post.crowned = true;
    const author = findUser(post.authorId);
    ap.clipOfWeek = { postId: post.id, weekKey: winner.weekKey, votes: winner.votes, crownedAt: Date.now() };
    if (author && author.role !== 'bot') {
      game.awardCoins(store, author, CLIP_OF_WEEK_PRIZE, 'clip:of-the-week');
      author.stats.clipsCrowned = (author.stats.clipsCrowned || 0) + 1;
      game.checkBadges(author);
      notifyUser(author.id, 'clip', '📸 Your clip was crowned Clip of the Week! +' +
        CLIP_OF_WEEK_PRIZE + '🪙', null, post.id);
    }
    const name = author ? '@' + author.username : 'a departed wolf';
    const hof = hallOfFameChannel();
    if (hof) {
      botPost(hof, '📸 CLIP OF THE WEEK (' + winner.weekKey + ') — crowned automatically by pack vote!\n\n' +
        '👑 ' + name + ' takes it with ' + winner.votes + ' vote' + (winner.votes === 1 ? '' : 's') +
        ' and +' + CLIP_OF_WEEK_PRIZE + '🪙.\n\n' +
        'Drop your clips in 🎬 Clips & Videos and vote with the 📸 button — next crown drops Monday. 🐺');
    }
    const lobby = lobbyChannel();
    if (lobby) {
      botSay(lobby, '📸 Clip of the Week crowned: ' + name + ' (' + winner.votes +
        ' votes, +' + CLIP_OF_WEEK_PRIZE + '🪙)! See it in 🏆 Hall of Fame.');
    }
    db.botStats.clipCrowns = (db.botStats.clipCrowns || 0) + 1;
  }
  store.save();
}
/** Blood Moon Night: announce when the real full moon rises. */
function ensureBloodMoon() {
  const ap = db.autopilot;
  const today = dayKey();
  if (!autopilot.isBloodMoon() || ap.bloodMoonDay === today) return;
  ap.bloodMoonDay = today;
  if (automodSettings().bloodMoonBot) {
    const lobby = lobbyChannel();
    if (lobby && botSay(lobby, '🩸🌕 BLOOD MOON NIGHT — the real full moon is up over the forest! ' +
      'Tonight the Howl Wheel jackpot odds are DOUBLED (2% → 4%). Spin in the 🕹️ Arcade before she sets, pack!')) {
      db.botStats.bloodMoonPosts = (db.botStats.bloodMoonPosts || 0) + 1;
    }
  }
  store.save();
}

/* ---------------- Autopilot II (v1.12.0) ----------------
 * Quote of the Day, This Day in Gaming, Weather Howl, the welcome
 * quest chain and inactive-member nudges. Same house rules as v1.9.0:
 * lazy (boot + bootstrap), marker-guarded, toggle-off advances the
 * marker silently, failures stay local. */
function starwatchChannel() {
  return db.channels.find((c) => c.name === 'Starwatch') || lobbyChannel();
}
/** Quote of the Day: deterministic daily rotation in The Lobby. */
function ensureQuoteOfDay() {
  const ap = db.autopilot;
  const today = dayKey();
  if (ap.quoteDay === today) return;
  ap.quoteDay = today;
  if (automodSettings().quoteBot) {
    const lobby = lobbyChannel();
    if (lobby && botSay(lobby, autopilot2.formatQuote(autopilot2.quoteForDay()))) {
      db.botStats.quotePosts = (db.botStats.quotePosts || 0) + 1;
    }
  }
  store.save();
}
/** This Day in Gaming: exact-date history (or fact) in Patch Notes. */
function ensureGamingHistory() {
  const ap = db.autopilot;
  const today = dayKey();
  if (ap.historyDay === today) return;
  ap.historyDay = today;
  if (automodSettings().gamingHistoryBot) {
    const ch = db.channels.find((c) => c.name === 'Patch Notes') || lobbyChannel();
    if (ch && botSay(ch, autopilot2.formatGamingHistory(autopilot2.gamingHistoryForDay()))) {
      db.botStats.historyPosts = (db.botStats.historyPosts || 0) + 1;
    }
  }
  store.save();
}
/** Weather Howl: daily flavor forecast in Starwatch (not real weather). */
function ensureWeatherHowl() {
  const ap = db.autopilot;
  const today = dayKey();
  if (ap.weatherDay === today) return;
  ap.weatherDay = today;
  if (automodSettings().weatherBot) {
    const ch = starwatchChannel();
    if (ch && botSay(ch, autopilot2.formatWeather(autopilot2.weatherHowl()))) {
      db.botStats.weatherPosts = (db.botStats.weatherPosts || 0) + 1;
    }
  }
  store.save();
}
/**
 * Record real activity for the inactive-nudge clock. Returning after
 * a nudged spell earns the Back to the Den badge. Throttled writes:
 * lastActiveAt only moves when it is over an hour stale.
 */
function touchActivity(user) {
  try {
    if (!user || user.role === 'bot') return;
    const now = Date.now();
    const prev = typeof user.lastActiveAt === 'number' ? user.lastActiveAt : 0;
    if (user.inactiveNudge && user.inactiveNudge.spell &&
        user.inactiveNudge.spell === prev && prev &&
        now - prev >= autopilot2.INACTIVE_AFTER_MS) {
      user.stats.returnedAfterNudge = (user.stats.returnedAfterNudge || 0) + 1;
      game.checkBadges(user);
    }
    if (now - prev > 3600 * 1000) {
      user.lastActiveAt = now;
      store.saveSoon();
    }
  } catch (e) { console.error('touch activity failed', e); }
}
/**
 * Inactive members (14+ days) get one private bell per spell, capped
 * at one per 30 days. Bell only — no email, nothing public, and the
 * spell marker advances even with the toggle off (house rule).
 */
function ensureInactiveNudges() {
  const enabled = !!automodSettings().inactiveNudgeBot;
  let changed = false;
  for (const u of db.users) {
    const before = JSON.stringify(u.inactiveNudge || null);
    if (autopilot2.inactiveNudgeDue(u, Date.now(), enabled)) {
      notifyUser(u.id, 'nudge', autopilot2.NUDGE_TEXT, null, null);
      db.botStats.inactiveNudges = (db.botStats.inactiveNudges || 0) + 1;
      changed = true;
    } else if (JSON.stringify(u.inactiveNudge || null) !== before) {
      changed = true; // spell consumed silently (toggle off / capped)
    }
  }
  if (changed) store.save();
}
/**
 * Welcome quest chain progress hook. Pays each step once (modest,
 * one-time), bells the member, and grants badges. Returns
 * { coins, badges } for handlers that toast, else null. A chain bug
 * must never break posting/chatting/etc.
 */
function bumpWelcomeChain(user, metric) {
  try {
    if (!user || user.role === 'bot' || !automodSettings().welcomeQuests) return null;
    const out = autopilot2.applyWelcomeMetric(user, metric);
    if (!out) return null;
    const total = out.coins + out.bonus;
    if (total > 0) game.awardCoins(store, user, total, 'welcome-chain:' + out.step.id);
    user.stats.welcomeSteps = (user.stats.welcomeSteps || 0) + 1;
    if (out.completed) {
      user.stats.welcomeChains = (user.stats.welcomeChains || 0) + 1;
      db.botStats.welcomeChainsCompleted = (db.botStats.welcomeChainsCompleted || 0) + 1;
    }
    const badges = game.checkBadges(user);
    notifyUser(user.id, 'welcome-quest',
      out.completed
        ? '🧭 Welcome quests complete — First Trail done! +' + total + '🪙 (incl. ' +
          out.bonus + '🪙 completion bonus). You run with the pack now. 🐺'
        : '🧭 Welcome quest done: ' + out.step.icon + ' ' + out.step.label + ' +' + out.coins + '🪙',
      null, null);
    store.saveSoon();
    return { coins: total, badges, completed: out.completed };
  } catch (e) { console.error('welcome chain failed', e); return null; }
}
/** Run every autopilot job (each marker-guarded; failures stay local). */
function ensureAutopilot() {
  for (const job of [ensureDailyTrivia, ensureHowlOfDay, ensureSpotlight,
    ensureWeeklyRecap, ensureAnniversaries, ensureClipOfWeek, ensureBloodMoon,
    ensureQuoteOfDay, ensureGamingHistory, ensureWeatherHowl, ensureInactiveNudges]) {
    try { job(); } catch (e) { console.error('autopilot job failed', e); }
  }
}
/** Public Clip of the Week payload (null until the first crowning). */
function clipOfWeekState(viewer) {
  const ap = db.autopilot;
  if (!ap || !ap.clipOfWeek) return null;
  const post = findPost(ap.clipOfWeek.postId);
  if (!post) return null;
  return {
    weekKey: ap.clipOfWeek.weekKey, votes: ap.clipOfWeek.votes,
    crownedAt: ap.clipOfWeek.crownedAt, post: serializePost(post, viewer),
  };
}

/* ---------------- Games & Economy (v1.11.0) ----------------
 * Lottery, slots, scratch cards, pet racing, Boss Battle, Treasure
 * Hunt, Auction House — math in lib/games.js, orchestration here.
 * Every job is lazy (boot + bootstrap + games reads), marker-guarded,
 * and toggle-aware with the house rule: a bot-announcement toggle being
 * off still settles money/items and advances markers silently, so
 * re-enabling never dumps a stale backlog. */
function ensureGamesState() {
  if (!db.games || typeof db.games !== 'object') db.games = {};
  const g = db.games;
  if (!g.lottery || typeof g.lottery !== 'object') g.lottery = gamesLib.newLotteryRound();
  if (!g.lottery.tickets || typeof g.lottery.tickets !== 'object') g.lottery.tickets = {};
  if (g.lastLottery === undefined) g.lastLottery = null;
  if (!g.boss || typeof g.boss !== 'object') g.boss = gamesLib.newBossState();
  if (!g.boss.damage || typeof g.boss.damage !== 'object') g.boss.damage = {};
  if (!g.treasure || typeof g.treasure !== 'object') g.treasure = gamesLib.newTreasureState();
  if (!Array.isArray(g.auctions)) g.auctions = [];
  if (!Array.isArray(g.races)) g.races = [];
  return g;
}
/** Settle a lottery round whose draw time has passed (idempotent). */
function settleLotteryRound(round) {
  if (!round || round.drawn) return;
  round.drawn = true; // mark first: a hiccup below can never double-pay
  round.drawnAt = Date.now();
  round.pot = gamesLib.lotteryPot(round);
  const winnerId = gamesLib.drawLotteryWinner(round);
  round.winnerId = winnerId;
  const g = ensureGamesState();
  g.lastLottery = {
    weekKey: round.weekKey, winnerId, pot: round.pot,
    tickets: gamesLib.lotteryTicketCount(round), drawnAt: round.drawnAt,
  };
  const winner = winnerId ? findUser(winnerId) : null;
  if (winner && !winner.banned && winner.role !== 'bot') {
    game.awardCoins(store, winner, round.pot, 'lottery:prize');
    winner.stats.lotteryWins = (winner.stats.lotteryWins || 0) + 1;
    game.checkBadges(winner);
    notifyUser(winner.id, 'lottery',
      '🎟️ You won the Weekly Pack Lottery: +' + round.pot + '🪙! The moon favors you, wolf.', null, null);
  }
  if (automodSettings().lotteryBot) {
    const lobby = lobbyChannel();
    if (lobby) {
      if (winner) {
        botSay(lobby, '🎟️ WEEKLY PACK LOTTERY — the draw is in! @' + winner.username +
          ' takes the pot: ' + round.pot + '🪙 (' + g.lastLottery.tickets +
          ' tickets sold). Fresh tickets are on sale in the 🕹️ Arcade — next draw Sunday! 🐺🌕');
      } else if (g.lastLottery.tickets === 0) {
        botSay(lobby, '🎟️ WEEKLY PACK LOTTERY — no tickets sold this week, so the pot sleeps. ' +
          'Grab a 10🪙 ticket in the 🕹️ Arcade and make next Sunday interesting! 🐺');
      }
      db.botStats.lotteryPosts = (db.botStats.lotteryPosts || 0) + 1;
    }
  }
  store.save();
}
function ensureLottery() {
  const g = ensureGamesState();
  const now = Date.now();
  const wk = weekKey(now);
  if (g.lottery.weekKey !== wk) {
    settleLotteryRound(g.lottery); // last week settles even if nobody visited Sunday
    g.lottery = gamesLib.newLotteryRound(now);
    store.save();
  } else if (!g.lottery.drawn && now >= g.lottery.drawAt) {
    settleLotteryRound(g.lottery);
  }
}
/** Pay boss rewards + announce. Runs once, on the killing blow. */
function settleBossDefeat(state) {
  if (state.rewardsPaid) return {};
  state.rewardsPaid = true; // mark first: never double-pay
  const rewards = gamesLib.bossRewards(state);
  const def = gamesLib.BOSSES.find((b) => b.id === state.bossId) || gamesLib.bossForWeek(state.weekKey);
  const lines = [];
  const badgesByUser = {};
  for (const [userId, coins] of Object.entries(rewards)) {
    const u = findUser(userId);
    if (!u || u.banned || u.role === 'bot') continue;
    game.awardCoins(store, u, coins, 'boss:reward');
    u.stats.bossesSlain = (u.stats.bossesSlain || 0) + 1;
    badgesByUser[userId] = game.checkBadges(u);
    notifyUser(u.id, 'boss',
      '🐉 The pack slew ' + def.name + '! Your share: +' + coins + '🪙.', null, null);
    lines.push('@' + u.username + ' +' + coins + '🪙');
  }
  if (automodSettings().bossBot) {
    const lobby = lobbyChannel();
    if (lobby) {
      botSay(lobby, '🐉 BOSS SLAIN — ' + def.icon + ' ' + def.name + ' has fallen to the pack! ' +
        'Rewards by damage dealt: ' + (lines.join(' · ') || 'glory only') +
        '. A new boss stalks the forest Monday. 🐺🌕');
      db.botStats.bossPosts = (db.botStats.bossPosts || 0) + 1;
    }
  }
  state.announcedEnd = true;
  store.save();
  return badgesByUser;
}
function ensureBoss() {
  const g = ensureGamesState();
  const wk = weekKey();
  if (g.boss.weekKey !== wk) {
    const old = g.boss;
    /* Last week's boss escaped undefeated — announce once (marker on
     * the old state), then spawn this week's. A defeated boss already
     * announced on the killing blow. */
    if (!old.defeated && !old.announcedEnd && automodSettings().bossBot) {
      const def = gamesLib.BOSSES.find((b) => b.id === old.bossId);
      const lobby = lobbyChannel();
      if (def && lobby) {
        botSay(lobby, '🌫️ ' + def.icon + ' ' + def.name + ' slipped away into the forest at ' +
          Math.max(0, old.hp) + ' HP — no rewards this time, pack. Hit the next one harder! 🐺');
        db.botStats.bossPosts = (db.botStats.bossPosts || 0) + 1;
      }
    }
    g.boss = gamesLib.newBossState();
    store.save();
  }
  const state = g.boss;
  if (!state.announcedSpawn) {
    state.announcedSpawn = true; // marker advances even with the toggle off
    if (automodSettings().bossBot) {
      const def = gamesLib.BOSSES.find((b) => b.id === state.bossId) || gamesLib.bossForWeek(state.weekKey);
      const lobby = lobbyChannel();
      if (lobby) {
        botSay(lobby, '🐉 BOSS BATTLE — ' + def.icon + ' ' + def.name + ' has invaded the den (' +
          state.maxHp + ' HP)! ' + def.flavor +
          ' Posts, chat, duels and quest claims all deal damage — slay it together before Monday and split ' +
          gamesLib.BOSS_REWARD_POOL + '🪙. Track it in the 🕹️ Arcade! 🐺');
        db.botStats.bossPosts = (db.botStats.bossPosts || 0) + 1;
      }
    }
    store.save();
  }
}
/**
 * Boss damage hook for normal den activity. Wrapped so a boss bug can
 * never break posting/chatting/dueling/claiming.
 */
function bumpBossDamage(user, source) {
  try {
    if (!user || user.banned || user.role === 'bot') return [];
    ensureBoss();
    const state = ensureGamesState().boss;
    const amount = gamesLib.BOSS_DAMAGE[source] || 0;
    const out = gamesLib.applyBossDamage(state, user.id, amount);
    let fresh = [];
    if (out.dealt > 0) {
      user.stats.bossDamage = (user.stats.bossDamage || 0) + out.dealt;
      fresh = game.checkBadges(user);
      store.saveSoon();
    }
    if (out.defeatedNow) {
      /* The killing blow may have earned Boss Slayer inside settle —
       * surface it to the caller for the toast. */
      const byUser = settleBossDefeat(state);
      for (const b of (byUser[user.id] || [])) {
        if (!fresh.some((x) => x.id === b.id)) fresh.push(b);
      }
    }
    return fresh;
  } catch (e) { console.error('boss damage failed', e); return []; }
}
function ensureTreasure() {
  const g = ensureGamesState();
  const today = dayKey();
  if (g.treasure.date !== today) {
    g.treasure = gamesLib.newTreasureState();
    store.save();
  }
  const t = g.treasure;
  if (!t.announced) {
    t.announced = true; // marker advances even with the toggle off
    if (automodSettings().treasureBot) {
      const spot = gamesLib.treasureSpot(t.spotId);
      const lobby = lobbyChannel();
      if (spot && lobby) {
        botSay(lobby, '🧰 DAILY TREASURE HUNT — a coin chest (' + t.prize + '🪙) is hidden ' +
          spot.hint + ' today. First wolf to find and click it claims the coins! 🐺🔍');
        db.botStats.treasurePosts = (db.botStats.treasurePosts || 0) + 1;
      }
    }
    store.save();
  }
}
/** Settle every expired auction (idempotent via status). */
function settleAuctions() {
  const g = ensureGamesState();
  const now = Date.now();
  let changed = false;
  for (const a of g.auctions) {
    if (a.status !== 'active' || a.endsAt > now) continue;
    a.status = 'settled';
    a.settledAt = now;
    changed = true;
    const seller = findUser(a.sellerId);
    const item = shopLib.itemById(a.itemId);
    if (a.highBidderId && a.highBid > 0) {
      const winner = findUser(a.highBidderId);
      const payout = gamesLib.auctionSellerPayout(a.highBid);
      if (winner && winner.role !== 'bot') {
        const ws = shopLib.ensureShopState(winner);
        if (!ws.owned.includes(a.itemId)) ws.owned.push(a.itemId);
        winner.stats.auctionsWon = (winner.stats.auctionsWon || 0) + 1;
        game.checkBadges(winner);
        notifyUser(winner.id, 'auction',
          '🔨 You won the auction for ' + (item ? item.icon + ' ' + item.name : a.itemId) +
          ' at ' + a.highBid + '🪙 — it is in your stash now!', null, null);
      }
      if (seller && seller.role !== 'bot') {
        game.awardCoins(store, seller, payout, 'auction:sale:' + a.itemId);
        seller.stats.auctionsSold = (seller.stats.auctionsSold || 0) + 1;
        game.checkBadges(seller);
        notifyUser(seller.id, 'auction',
          '🔨 Your ' + (item ? item.name : a.itemId) + ' sold for ' + a.highBid +
          '🪙 (' + payout + '🪙 after the 5% house fee).', null, null);
      }
      if (a.highBid >= gamesLib.AUCTION_NOTABLE && automodSettings().auctionBot) {
        const lobby = lobbyChannel();
        if (lobby && winner) {
          botSay(lobby, '🔨 AUCTION HOUSE — ' + (item ? item.icon + ' ' + item.name : a.itemId) +
            ' hammered down to @' + winner.username + ' for ' + a.highBid + '🪙! 🐺');
          db.botStats.auctionPosts = (db.botStats.auctionPosts || 0) + 1;
        }
      }
    } else if (seller && seller.role !== 'bot') {
      /* No bids: the escrowed item goes home. */
      const ss = shopLib.ensureShopState(seller);
      if (!ss.owned.includes(a.itemId)) ss.owned.push(a.itemId);
      notifyUser(seller.id, 'auction',
        '🔨 Your ' + (item ? item.name : a.itemId) + ' auction ended with no bids — it is back in your stash.', null, null);
    }
  }
  if (changed) store.save();
}
/** Run every games job (each marker-guarded; failures stay local). */
function ensureGames() {
  for (const job of [ensureLottery, ensureBoss, ensureTreasure, settleAuctions]) {
    try { job(); } catch (e) { console.error('games job failed', e); }
  }
}
function serializeAuction(a, viewer) {
  const item = shopLib.itemById(a.itemId);
  return {
    id: a.id, itemId: a.itemId,
    item: item ? { id: item.id, icon: item.icon, name: item.name, desc: item.desc, price: item.price, slot: item.slot || null } : null,
    seller: publicUser(findUser(a.sellerId), viewer),
    startingBid: a.startingBid, highBid: a.highBid || 0,
    highBidder: a.highBidderId ? publicUser(findUser(a.highBidderId), viewer) : null,
    minNextBid: gamesLib.auctionMinNextBid(a),
    bids: a.bids || 0, createdAt: a.createdAt, endsAt: a.endsAt,
    status: a.status,
    mine: !!(viewer && viewer.id === a.sellerId),
    leading: !!(viewer && viewer.id === a.highBidderId),
  };
}
/** The whole Arcade games payload (public parts + my state). */
function serializeGames(viewer) {
  ensureGames();
  const g = ensureGamesState();
  const round = g.lottery;
  const bossDef = gamesLib.BOSSES.find((b) => b.id === g.boss.bossId) || gamesLib.bossForWeek(g.boss.weekKey);
  const topDamage = Object.entries(g.boss.damage || {})
    .map(([userId, r]) => ({ user: publicUser(findUser(userId), viewer), damage: r.total }))
    .filter((r) => r.user && r.damage > 0)
    .sort((a, b) => b.damage - a.damage).slice(0, 5);
  const spot = gamesLib.treasureSpot(g.treasure.spotId);
  const today = dayKey();
  const myDay = (field) => (viewer && viewer[field] && viewer[field].date === today ? viewer[field] : null);
  const slotsDay = myDay('slotsDay');
  const raceDay = myDay('raceDay');
  const scratchDay = myDay('scratchDay');
  const scratchCount = viewer ? (shopLib.ensureShopState(viewer).inventory[gamesLib.SCRATCH_ITEM_ID] || 0) : 0;
  return {
    coins: viewer ? viewer.coins : null,
    lottery: {
      weekKey: round.weekKey, drawAt: round.drawAt, drawn: !!round.drawn,
      ticketPrice: gamesLib.LOTTERY_TICKET_PRICE, maxTickets: gamesLib.LOTTERY_MAX_TICKETS,
      seed: gamesLib.LOTTERY_SEED, pot: gamesLib.lotteryPot(round),
      ticketsSold: gamesLib.lotteryTicketCount(round),
      myTickets: viewer ? (round.tickets[viewer.id] || 0) : 0,
      last: g.lastLottery ? {
        weekKey: g.lastLottery.weekKey, pot: g.lastLottery.pot,
        tickets: g.lastLottery.tickets, drawnAt: g.lastLottery.drawnAt,
        winner: g.lastLottery.winnerId ? publicUser(findUser(g.lastLottery.winnerId), viewer) : null,
      } : null,
    },
    slots: {
      symbols: gamesLib.SLOT_SYMBOLS,
      minStake: gamesLib.SLOT_MIN_STAKE, maxStake: gamesLib.SLOT_MAX_STAKE,
      dailySpins: gamesLib.SLOT_DAILY_SPINS, dailyWager: gamesLib.SLOT_DAILY_WAGER,
      pairMult: gamesLib.SLOT_PAIR_MULT, maxPayout: gamesLib.SLOT_MAX_PAYOUT,
      mySpinsToday: slotsDay ? slotsDay.count : 0,
      myWageredToday: slotsDay ? slotsDay.wagered : 0,
    },
    scratch: {
      dailyCap: gamesLib.SCRATCH_DAILY_CAP,
      prizes: gamesLib.SCRATCH_PRIZES,
      freeAvailable: viewer ? !(scratchDay && scratchDay.freeUsed) : false,
      usedToday: scratchDay ? scratchDay.used : 0,
      cardsInStash: scratchCount,
    },
    race: {
      field: gamesLib.raceField(db.users),
      minStake: gamesLib.RACE_MIN_STAKE, maxStake: gamesLib.RACE_MAX_STAKE,
      dailyBets: gamesLib.RACE_DAILY_BETS, dailyWager: gamesLib.RACE_DAILY_WAGER,
      cooldownMs: viewer && viewer.lastRaceAt
        ? Math.max(0, gamesLib.RACE_COOLDOWN_MS - (Date.now() - viewer.lastRaceAt)) : 0,
      myBetsToday: raceDay ? raceDay.count : 0,
      myWageredToday: raceDay ? raceDay.wagered : 0,
      lastRace: g.races.length ? g.races[g.races.length - 1] : null,
    },
    boss: {
      weekKey: g.boss.weekKey, icon: bossDef.icon, name: bossDef.name, flavor: bossDef.flavor,
      hp: g.boss.hp, maxHp: g.boss.maxHp, defeated: !!g.boss.defeated,
      rewardPool: gamesLib.BOSS_REWARD_POOL,
      dailyDamageCap: gamesLib.BOSS_DAILY_DAMAGE_CAP,
      damageTable: gamesLib.BOSS_DAMAGE,
      topDamage,
      myDamage: viewer && g.boss.damage[viewer.id] ? g.boss.damage[viewer.id].total : 0,
      myDamageToday: viewer && g.boss.damage[viewer.id] && g.boss.damage[viewer.id].dayKey === today
        ? g.boss.damage[viewer.id].today : 0,
    },
    treasure: {
      date: g.treasure.date, prize: g.treasure.prize,
      hint: spot ? spot.hint : '',
      spot: viewer && spot && !g.treasure.claimedBy
        ? { id: spot.id, kind: spot.kind, target: spot.target } : null,
      claimed: !!g.treasure.claimedBy,
      claimedBy: g.treasure.claimedBy ? publicUser(findUser(g.treasure.claimedBy), viewer) : null,
      map: winter.treasureMap(spot),
    },
  };
}

/** Persist a bot POST in a feed channel (📰 Patch Notes is a post feed, not
 * a chat). Mirrors the post-create handler's stored shape exactly. Posts are
 * served via REST feeds — the create handler emits no socket event — so
 * persisting is the whole job. Returns the post. */
function botPost(channel, text) {
  const bot = getBotUser();
  if (!bot || !channel) return null;
  const post = {
    id: uid('post_'), channelId: channel.id, authorId: bot.id,
    text, image: null, youtubeId: null, createdAt: Date.now(), reactions: {}, gifts: [],
  };
  db.posts.push(post);
  store.saveSoon();
  return post;
}
function patchNotesChannel() {
  return db.channels.find((c) => c.name === 'Patch Notes') || null;
}
/* Auto Patch Notes: on boot, the bot posts every release in lib/releases.js
 * that hasn't been posted yet (oldest first) into 📰 Patch Notes, then
 * records the newest version in db.meta.lastReleasePosted so plain restarts
 * stay silent. When the releasesBot toggle is off we still advance the
 * marker — WITHOUT posting — so re-enabling it later doesn't dump a backlog
 * of stale notes. Fully wrapped: a patch-post failure must never break boot. */
(function postReleaseNotes() {
  try {
    if (!db.meta || typeof db.meta !== 'object') db.meta = { lastReleasePosted: null };
    const all = releasesLib.RELEASES || [];
    if (!all.length) return;
    const newest = all[0].version;
    if (db.meta.lastReleasePosted === newest) return;
    const idx = all.findIndex((r) => r.version === db.meta.lastReleasePosted);
    const pending = idx === -1 ? all.slice() : all.slice(0, idx);
    if (automodSettings().releasesBot) {
      const channel = patchNotesChannel();
      if (channel && getBotUser()) {
        for (const rel of pending.slice().reverse()) { // oldest first
          botPost(channel, '📰 Vantahowl ' + rel.version + ' — ' + rel.date + '\n\n' +
            rel.notes.map((n) => '• ' + n).join('\n'));
        }
      }
    }
    db.meta.lastReleasePosted = newest;
    store.save();
  } catch (e) { console.error('patch notes bot failed', e); }
})();

/* ---------------- Pack Guardian (built-in AI Mod) ----------------
 * lib/automod.js scores content; these helpers enforce it. Flag mode:
 * content goes through and a mod-queue item + staff notification are
 * created. Strict mode: block-level scores are rejected up front and
 * counted in db.automod.blockedCount; mid scores still flag. */
function automodSettings() {
  return Object.assign({ ...automod.DEFAULT_SETTINGS }, db.automod || {});
}
function trimModQueue() {
  if (!Array.isArray(db.modQueue)) db.modQueue = [];
/* Donnie's call (2026-12-02): "let people cuss, that's not an issue."
   One-time migration on existing data: turn OFF the profanity mask and the
   Guardian's profanity signal. He can re-enable either in the Console. */
if (!db.settings.cussAllowedV1) {
  db.settings.profanityMask = false;
  db.automod.profanity = false;
  db.settings.cussAllowedV1 = true;
  store.save();
}
  if (db.modQueue.length <= 200) return;
  let excess = db.modQueue.length - 200;
  db.modQueue = db.modQueue.filter((it) => {
    if (excess > 0 && it.status !== 'pending') { excess--; return false; }
    return true;
  });
  if (db.modQueue.length > 200) db.modQueue.splice(0, db.modQueue.length - 200);
}
function notifyMods(text, fromId, refId) {
  for (const u of db.users) {
    if (u.role === 'founder' || u.role === 'moderator') notifyUser(u.id, 'mod', text, fromId, refId);
  }
}
/** Run the Guardian over a text. Returns the analysis (score/action/reasons). */
function guardianCheck(text, opts) {
  const s = automodSettings();
  if (!s.enabled) return { score: 0, action: 'ok', reasons: [] };
  return automod.analyze(text, s, opts || {});
}
/** Strict-mode gate for HTTP handlers: true (and response sent) = blocked. */
function guardianBlockedHttp(req, res, result) {
  const s = automodSettings();
  if (result.action !== 'block' || s.mode !== 'strict') return false;
  db.automod.blockedCount = (db.automod.blockedCount || 0) + 1;
  store.save();
  securityLog('automod_block', req.user.username + ' blocked (' + result.score + '): ' + result.reasons.join('; '));
  res.status(400).json({ error: '🛡️ Pack Guardian blocked that — ' + (result.reasons[0] || 'it looks like spam or abuse.') });
  return true;
}
/** Flag-mode follow-through: queue item + staff notification for a created item. */
function guardianFlag(kind, refId, author, text, result) {
  const s = automodSettings();
  if (!s.enabled || result.score < s.flagThreshold) return null;
  const item = {
    id: uid('mod_'), kind, refId: refId || null, authorId: author.id,
    summary: cleanText(String(text || ''), 160), score: result.score,
    reasons: result.reasons, status: 'pending', createdAt: Date.now(),
    resolvedBy: null, resolvedAt: null,
  };
  db.modQueue.push(item);
  trimModQueue();
  store.saveSoon();
  notifyMods(
    '🛡️ Pack Guardian flagged a ' + kind + ' by ' + author.displayName +
    ' (risk ' + result.score + '): ' + (result.reasons[0] || 'suspicious content'),
    author.id, item.id);
  return item;
}
/** Extra analyze() opts fed by the server: a brand-new account (< 1 hour)
 * posting a non-trusted link earns the new-account caution signal. */
function guardianOptsFor(user, text, extra) {
  const opts = Object.assign({}, extra || {});
  if (user && user.createdAt && Date.now() - user.createdAt < 60 * 60 * 1000 &&
      automod.hasUntrustedLink(text)) {
    opts.newAccountLink = true;
  }
  return opts;
}

/* Duplicate-spam tracking (posts + chat): per-user recent normalized
 * texts, in-memory only, pruned to a 10-minute window. Duplicates FLAG
 * only — they never hard-block, even in strict mode, because a repeated
 * message is annoying, not dangerous; a mod decides in the queue. */
const dupTracker = new Map(); // userId -> [{ norm, channelId, at }]
const DUP_WINDOW_MS = 10 * 60 * 1000;
function noteDuplicate(userId, text, channelId) {
  const norm = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!norm) return [];
  const now = Date.now();
  const recent = (dupTracker.get(userId) || []).filter((e) => now - e.at < DUP_WINDOW_MS);
  recent.push({ norm, channelId: channelId || null, at: now });
  dupTracker.set(userId, recent.slice(-30));
  const same = recent.filter((e) => e.norm === norm);
  const reasons = [];
  if (same.length >= 3) reasons.push('Duplicate spam');
  if (new Set(same.map((e) => e.channelId)).size >= 2) reasons.push('Cross-channel spam');
  return reasons;
}
/** guardianFlag with duplicate-spam reasons merged into a single item. */
function guardianFlagWithDup(kind, refId, author, text, result, dupReasons) {
  if (!dupReasons || !dupReasons.length) return guardianFlag(kind, refId, author, text, result);
  if (result && result.action !== 'ok') {
    result.reasons = Array.from(new Set([].concat(result.reasons || [], dupReasons)));
    return guardianFlag(kind, refId, author, text, result);
  }
  /* Flag-only synthetic result at the flag threshold — duplicates never
   * hard-block (see noteDuplicate). */
  const s = automodSettings();
  return guardianFlag(kind, refId, author, text, {
    score: s.flagThreshold, action: 'flag', reasons: dupReasons.slice(),
  });
}

/** Delete the content behind a native queue item (post/comment/chat). */
function deleteQueuedContent(item) {
  if (item.kind === 'post') {
    db.posts = db.posts.filter((p) => p.id !== item.refId);
    db.comments = db.comments.filter((c) => c.postId !== item.refId);
    if (db.settings.spotlightPostId === item.refId) db.settings.spotlightPostId = null;
  } else if (item.kind === 'comment') {
    db.comments = db.comments.filter((c) => c.id !== item.refId);
  } else if (item.kind === 'shoutout') {
    db.community.kudosWall = db.community.kudosWall.filter((x) => x.id !== item.refId);
  } else if (item.kind === 'watch-queue') {
    db.community.watch.queue = db.community.watch.queue.filter((i) => i.id !== item.refId);
  } else if (item.kind === 'clan-chat') {
    for (const cid of Object.keys(db.community.clanMessages || {})) {
      db.community.clanMessages[cid] =
        db.community.clanMessages[cid].filter((m) => m.id !== item.refId);
    }
  } else if (item.kind === 'clan') {
    db.community.clans = db.community.clans.filter((c) => c.id !== item.refId);
    delete db.community.clanMessages[item.refId];
  } else if (item.kind === 'chat') {
    for (const cid of Object.keys(db.messages || {})) {
      const before = db.messages[cid].length;
      db.messages[cid] = db.messages[cid].filter((m) => m.id !== item.refId);
      if (db.messages[cid].length !== before) {
        io.to('chan:' + cid).emit('chat:deleted', { channelId: cid, messageId: item.refId });
      }
    }
  }
}

function serializePoll(poll, viewer) {
  const total = Object.keys(poll.votes || {}).length;
  return {
    id: poll.id, channelId: poll.channelId, question: poll.question, createdAt: poll.createdAt,
    author: maskedAuthor(poll.authorId, viewer, isAnonChannel(findChannel(poll.channelId))),
    totalVotes: total,
    myVote: viewer ? poll.votes[viewer.id] || null : null,
    options: poll.options.map((o) => {
      const count = Object.values(poll.votes || {}).filter((v) => v === o.id).length;
      return { id: o.id, text: o.text, count, pct: total ? Math.round((count / total) * 100) : 0 };
    }),
  };
}

/**
 * Pack Quests (daily missions) progress — see lib/quests.js. Every hook
 * goes through this wrapper so a quest bug can never break a core flow
 * (posting, chatting, reacting…): failures are logged and swallowed.
 */
function bumpPackQuest(user, metric, n) {
  try {
    packQuests.bump(store, user, metric, n || 1);
  } catch (e) {
    console.error('pack quest progress failed', e);
  }
  /* The same activity may also feed this week's Quest Board quest —
   * metric names line up (posts/chats/reactions/kudos/petCare). */
  bumpWeeklyQuest(user, metric, n);
}

/**
 * Weekly Quest progress — see lib/weekly-quest.js. Same swallow-and-log
 * contract as bumpPackQuest: a quest bug never breaks a core flow.
 */
function bumpWeeklyQuest(user, metric, n) {
  try {
    weeklyQuest.bump(store, user, metric, n || 1);
  } catch (e) {
    console.error('weekly quest progress failed', e);
  }
}

/** Activity reward bundle: coins (capped), points, quest progress, badges. */
function reward(storeRef, user, opts) {
  const { coins = 0, points = 0, reason, metric } = opts;
  let granted = 0;
  if (coins) granted = game.awardCoins(storeRef, user, coins, 'earn:' + reason);
  if (points) game.addPoints(user, points);
  if (metric) game.bumpQuest(storeRef, user, metric, 1);
  game.noteActivityHour(user);
  const badges = game.checkBadges(user);
  return { granted, badges };
}

/* ---------------- "HOUNDY IS LIVE" (Kick) ----------------
 * Honest by design: the banner shows when the Founder flips the manual
 * toggle, or when Kick's public channel API (no credentials) actually
 * reports a livestream. A failed check never fakes a live status. */
const KICK_CHANNEL = (process.env.KICK_CHANNEL || 'bludhound420').toLowerCase();
const kickCache = { isLive: false, ok: false, checkedAt: 0 };
async function checkKickLive() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch('https://kick.com/api/v2/channels/' + encodeURIComponent(KICK_CHANNEL), {
      headers: { 'User-Agent': 'Vantahowl/1.1 (community site)', Accept: 'application/json' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('kick api status ' + res.status);
    const j = await res.json();
    kickCache.isLive = !!(j && j.livestream);
    kickCache.ok = true;
  } catch (e) {
    kickCache.ok = false; // unknown — never claim live from a failed check
  }
  kickCache.checkedAt = Date.now();
}
if (KICK_CHANNEL) {
  const t = setTimeout(checkKickLive, 3000); if (t.unref) t.unref();
  const iv = setInterval(checkKickLive, 60 * 1000); if (iv.unref) iv.unref();
}
function liveState() {
  const manual = !!db.settings.liveManual;
  const auto = kickCache.ok && kickCache.isLive;
  return {
    show: manual || auto,
    source: manual ? 'manual' : (auto ? 'auto' : null),
    autoOk: kickCache.ok,
    channel: KICK_CHANNEL,
    url: 'https://kick.com/' + KICK_CHANNEL,
    title: db.settings.liveTitle || '',
    checkedAt: kickCache.checkedAt || null,
  };
}

/* ---------------- feature-pack serializers ---------------- */
function dmUnreadCount(user) {
  if (!user) return 0;
  return db.dms.filter((d) => d.toId === user.id && !d.read).length;
}
function dmBlockedEitherWay(aId, bId) {
  return db.blocks.some((b) =>
    (b.userId === aId && b.blockedId === bId) || (b.userId === bId && b.blockedId === aId));
}
function serializeEvent(e, viewer) {
  return {
    id: e.id, title: e.title, kind: e.kind, at: e.at, description: e.description,
    createdAt: e.createdAt, going: e.rsvps.length,
    mine: viewer ? e.rsvps.includes(viewer.id) : false,
    rsvps: e.rsvps.map((id) => publicUser(findUser(id), viewer)).filter(Boolean),
  };
}
function upcomingEvents(viewer, limit) {
  const now = Date.now() - 60 * 1000; // keep just-started events visible briefly
  return db.events
    .filter((e) => Date.parse(e.at) >= now)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, limit || 10)
    .map((e) => serializeEvent(e, viewer));
}
function packMvp(viewer) {
  const wk = weekKey();
  const top = db.users
    .filter((u) => !u.banned && u.role !== 'founder' && u.role !== 'bot' && u.weekly && u.weekly.key === wk && u.weekly.points > 0)
    .sort((a, b) => b.weekly.points - a.weekly.points)[0];
  return top ? { user: publicUser(top, viewer), weeklyPoints: top.weekly.points, weekKey: wk } : null;
}
function serializeJukebox(viewer) {
  const items = db.jukebox
    .map((j) => ({
      id: j.id, youtubeId: j.youtubeId, title: j.title, createdAt: j.createdAt,
      votes: Object.keys(j.votes || {}).length,
      mine: viewer ? !!(j.votes && j.votes[viewer.id]) : false,
      addedBy: publicUser(findUser(j.addedById), viewer),
    }))
    .sort((a, b) => b.votes - a.votes || a.createdAt - b.createdAt);
  return { nowPlaying: items[0] || null, queue: items };
}
function serializeBattle(b, viewer) {
  const counts = {};
  for (const pid of Object.values(b.votes || {})) counts[pid] = (counts[pid] || 0) + 1;
  const side = (postId) => {
    const post = findPost(postId);
    return { post: post ? serializePost(post, viewer) : null, postId, votes: counts[postId] || 0 };
  };
  return {
    id: b.id, round: b.round, status: b.status, prize: b.prize,
    createdAt: b.createdAt, closedAt: b.closedAt || null,
    winnerPostId: b.winnerPostId || null,
    myVote: viewer ? (b.votes && b.votes[viewer.id]) || null : null,
    a: side(b.postAId), b: side(b.postBId),
  };
}
function serializeSuggestion(s, viewer) {
  return {
    id: s.id, text: s.text, status: s.status, createdAt: s.createdAt,
    votes: Object.keys(s.votes || {}).length,
    mine: viewer ? !!(s.votes && s.votes[viewer.id]) : false,
    author: publicUser(findUser(s.authorId), viewer),
  };
}

/* ---------------- app ---------------- */
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false } });

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob:; " +
    "frame-src https://www.youtube.com https://www.youtube-nocookie.com; connect-src 'self' ws: wss:; " +
    "object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use(cookieParser());
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', index: false }));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

/* ---------------- auth ---------------- */
function issueSession(res, user) {
  const token = jwt.sign({ uid: user.id }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: 'lax', secure: IS_PROD, path: '/', maxAge: 7 * 24 * 3600 * 1000,
  });
  const csrf = crypto.randomBytes(24).toString('hex');
  res.cookie(CSRF_COOKIE, csrf, {
    httpOnly: false, sameSite: 'lax', secure: IS_PROD, path: '/', maxAge: 7 * 24 * 3600 * 1000,
  });
  return csrf;
}

function userFromToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const u = findUser(payload.uid);
    return u || null;
  } catch (e) { return null; }
}

function optionalAuth(req, res, next) {
  req.user = userFromToken(req.cookies[SESSION_COOKIE]);
  next();
}
function requireAuth(req, res, next) {
  const u = userFromToken(req.cookies[SESSION_COOKIE]);
  if (!u) return res.status(401).json({ error: 'Sign in first.' });
  if (u.banned) return res.status(403).json({ error: 'This account is banned.' });
  req.user = u;
  next();
}
function requireFounder(req, res, next) {
  if (!req.user || req.user.role !== 'founder') return res.status(403).json({ error: 'Founder only.' });
  next();
}
function requireMod(req, res, next) {
  if (!req.user || (req.user.role !== 'founder' && req.user.role !== 'moderator')) {
    return res.status(403).json({ error: 'Moderators only.' });
  }
  next();
}

/* CSRF: state-changing API calls (except signup/login) need the double-submit token. */
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path === '/signup' || req.path === '/login') return next();
  const cookieToken = req.cookies[CSRF_COOKIE];
  const headerToken = req.get('x-csrf-token');
  if (!cookieToken || !headerToken || cookieToken !== headerToken) {
    return res.status(403).json({ error: 'Bad CSRF token.' });
  }
  next();
});

/* Express 4 does not catch async handler rejections — wrap the async
 * routes so a throw (e.g. bcrypt on a corrupt hash) becomes a clean 500
 * through the error handler instead of a hung request / crashed process. */
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get('/api/health', (req, res) => res.json({ ok: true, name: db.settings.siteName }));

app.get('/api/motto', (req, res) => res.json(ensureMotto()));

app.get('/api/bootstrap', optionalAuth, (req, res) => {
  /* Daily Login Streak: just loading the den is today's check-in —
   * no button, no manual step. Milestone bonuses pay automatically. */
  let streak = null;
  if (req.user && !req.user.banned) {
    touchActivity(req.user);
    bumpPackQuest(req.user, 'visit');
    streak = game.touchStreak(store, req.user);
    game.checkBadges(req.user);
    store.saveSoon();
  }
  /* Autopilot: trivia, howl, spotlight, recap, anniversaries, clip
   * crowning and Blood Moon all check their markers on load. */
  ensureAutopilot();
  ensureGames(); // lottery draw / boss spawn / treasure hint / auction settlement
  ensureWeeklyPoll(); // Weekly Pack Poll roll + bot announcement
  ensureWinter(); // Winter Howl: talent show, hype, lucky hour, founder message
  const s = db.settings;
  res.json({
    settings: {
      siteName: s.siteName, announcement: s.announcement, gameNight: s.gameNight,
      songOfDay: s.songOfDay, signupsOpen: s.signupsOpen,
    },
    user: req.user && !req.user.banned ? publicUser(req.user, req.user) : null,
    csrfToken: req.cookies[CSRF_COOKIE] || null,
    channels: db.channels.filter((c) => canSeeChannel(c, req.user)).sort((a, b) => a.order - b.order),
    gifts: game.GIFTS, badges: game.BADGES.map(({ id, icon, name, desc }) => ({ id, icon, name, desc })),
    reactions: REACTIONS, vibes: VIBES,
    themes: themesLib.serialize(req.user && !req.user.banned ? req.user : null),
    emotes: db.emotes.filter((e) => e.status === 'approved').map((e) => ({ name: e.name, image: e.image })),
    wheel: game.WHEEL_SEGMENTS.map((s) => s.amount),
    live: liveState(),
    motto: ensureMotto(),
    /* The pinned Weekly Quest (also the lazy trigger that lets the bot
     * announce a fresh week the first time anyone loads the den). */
    weeklyQuest: (ensureWeeklyQuest(),
      weeklyQuest.serialize(store, req.user && !req.user.banned ? req.user : null)),
    /* v1.9.0 Autopilot payloads */
    moon: autopilot.moonState(),
    clipOfWeek: clipOfWeekState(req.user && !req.user.banned ? req.user : null),
    streak: streak ? {
      count: streak.streak, bonus: streak.bonus, milestone: streak.milestone,
      best: req.user.streak.best,
      nextMilestone: (game.STREAK_MILESTONES.find((m) => m.days > streak.streak) || null),
    } : null,
    dailyTrivia: {
      date: db.autopilot.dailyTrivia.date,
      answered: !!db.autopilot.dailyTrivia.answeredBy,
      reward: DAILY_TRIVIA_REWARD,
    },
    /* v1.11.0: where today's treasure chest sits (signed-in only —
     * anonymous visitors get the hint in The Lobby, not the map). */
    treasure: (() => {
      const t = ensureGamesState().treasure;
      const spot = gamesLib.treasureSpot(t.spotId);
      return {
        date: t.date, prize: t.prize, claimed: !!t.claimedBy,
        spot: req.user && !req.user.banned && spot && !t.claimedBy
          ? { id: spot.id, kind: spot.kind, target: spot.target } : null,
      };
    })(),
    /* v1.12.0 Autopilot II: today's bot posts (for clients that want
     * them without reading chat), the auto-countdown board (absolute
     * instants, rendered viewer-local), and my welcome chain. */
    daily: {
      quote: autopilot2.quoteForDay(),
      gamingHistory: autopilot2.gamingHistoryForDay(),
      weather: autopilot2.weatherHowl(),
    },
    countdowns: autopilot2.countdowns(Date.now(), {
      lotteryDrawAt: ensureGamesState().lottery.drawAt,
    }),
    welcomeChain: req.user && !req.user.banned
      ? autopilot2.serializeWelcomeChain(req.user) : null,
    /* v1.13.0 Community: this week's poll for the sidebar card. */
    weeklyPoll: weeklyPollState(req.user && !req.user.banned ? req.user : null),
    /* v1.14.0 Winter Howl sidebar payload */
    winter: winterState(req.user && !req.user.banned ? req.user : null),
    dmUnread: req.user && !req.user.banned ? dmUnreadCount(req.user) : 0,
    /* Presence: distinct members with a live socket (the bot never
     * connects, so it is never counted). */
    onlineCount: onlineCounts.size,
  });
});

app.post('/api/signup', asyncRoute(async (req, res) => {
  const username = cleanText(req.body.username, 20);
  const displayName = cleanText(req.body.displayName, 30) || username;
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const dob = typeof req.body.dob === 'string' ? req.body.dob : '';
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({ error: 'Username must be 3–20 letters, numbers or underscores.' });
  }
  if (password.length < 10) return res.status(400).json({ error: 'Password must be at least 10 characters.' });
  const age = ageFromDob(dob);
  if (age === null) return res.status(400).json({ error: 'Enter a valid date of birth.' });
  if (age < 13) return res.status(400).json({ error: 'You must be at least 13 to join Vantahowl.' });
  /* Optional "I am" + nickname style picks. Both steer which nickname
   * pool the welcome name is drawn from; gender stays private. */
  let gender = null;
  if (req.body.gender !== undefined && req.body.gender !== null && req.body.gender !== '') {
    if (!GENDERS.includes(req.body.gender)) {
      return res.status(400).json({ error: 'Please pick one of the listed options for "I am", or leave it as prefer not to say.' });
    }
    gender = req.body.gender;
  }
  let nicknameStyle = 'auto';
  if (req.body.nicknameStyle !== undefined && req.body.nicknameStyle !== null && req.body.nicknameStyle !== '') {
    if (!NICKNAME_STYLES.includes(req.body.nicknameStyle)) {
      return res.status(400).json({ error: 'Nickname style must be one of the listed options.' });
    }
    nicknameStyle = req.body.nicknameStyle;
  }
  if (findUserByName(username)) return res.status(409).json({ error: 'That username is taken.' });
  const isFounder = username.toLowerCase() === FOUNDER_USERNAME;
  if (!db.settings.signupsOpen && !isFounder) {
    return res.status(403).json({ error: 'Signups are closed right now.' });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const user = game.ensureUserShape({
    id: uid('user_'), username, displayName, passwordHash, dob,
    role: isFounder ? 'founder' : 'member', banned: false, createdAt: Date.now(),
    coins: 0, points: 0, badges: [], statusLine: '', accent: '#E1062C',
    vibe: null, lastSpinDate: null, sprintBest: null, loginFails: 0, lockedUntil: 0,
    gender, nicknameStyle,
  });
  user.nickname = generateForStyle(resolveNicknamePool(user), takenNicknames(null));
  user.nicknameEquipped = false;
  user.lastActiveAt = Date.now();
  /* Welcome quest chain: fresh joins auto-enroll. Existing members
   * are never spammed with it — they can opt in from Pack Quests. */
  if (automodSettings().welcomeQuests) user.welcomeChain = autopilot2.newWelcomeChain();
  db.users.push(user);
  game.awardCoins(store, user, 25, 'welcome');
  const streak = game.touchStreak(store, user);
  game.checkBadges(user);
  store.save();
  securityLog('signup', username + (isFounder ? ' (FOUNDER)' : ''));
  /* The Vantahowl Bot greets the new member (DM + Lobby shout). Guarded:
   * a bot hiccup must never fail a signup. */
  try { botWelcome(user); } catch (e) { console.error('bot welcome failed', e); }
  const csrf = issueSession(res, user);
  res.status(201).json({ user: publicUser(user, user), csrfToken: csrf, streak });
}));

/* Welcome quest chain opt-in for members who joined before v1.12.0.
 * Steps they have already done in their pack life count immediately
 * (paid once, same modest total); fresh joins are auto-enrolled at
 * signup and just get their current state back. */
app.post('/api/welcome-chain/claim', requireAuth, (req, res) => {
  if (!automodSettings().welcomeQuests) {
    return res.status(403).json({ error: 'Welcome quests are switched off right now.' });
  }
  let paid = 0;
  const badges = [];
  if (!autopilot2.ensureWelcomeChain(req.user)) {
    req.user.welcomeChain = autopilot2.newWelcomeChain();
    for (const metric of autopilot2.welcomeMetricsAlreadyDone(req.user)) {
      const out = bumpWelcomeChain(req.user, metric);
      if (out) { paid += out.coins; badges.push(...out.badges); }
    }
    store.save();
  }
  res.json({
    ok: true, paid, newBadges: badges, coins: req.user.coins,
    welcomeChain: autopilot2.serializeWelcomeChain(req.user),
  });
});

app.post('/api/login', asyncRoute(async (req, res) => {
  const username = cleanText(req.body.username, 20);
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const user = findUserByName(username);
  if (!user) {
    securityLog('login_fail', 'unknown user ' + username);
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  if (user.role === 'bot') {
    /* The bot account is a system identity — it can never log in, no
     * matter what password is tried. Same generic error as a bad login. */
    securityLog('login_fail', 'bot account login attempt ' + username);
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  if (user.lockedUntil && user.lockedUntil > Date.now()) {
    return res.status(423).json({ error: 'Account locked after too many failed tries. Wait 15 minutes.' });
  }
  if (user.banned) return res.status(403).json({ error: 'This account is banned.' });
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    user.loginFails = (user.loginFails || 0) + 1;
    securityLog('login_fail', username + ' (' + user.loginFails + ')');
    if (user.loginFails >= 5) {
      user.lockedUntil = Date.now() + 15 * 60 * 1000;
      user.loginFails = 0;
      securityLog('lockout', username + ' locked for 15 minutes');
      store.save();
      return res.status(423).json({ error: 'Too many failed tries — account locked for 15 minutes.' });
    }
    store.save();
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  user.loginFails = 0;
  user.lockedUntil = 0;
  if (!user.nickname) assignNickname(user); // lazy backfill for pre-feature accounts
  const streak = game.touchStreak(store, user);
  store.save();
  securityLog('login', username);
  const csrf = issueSession(res, user);
  res.json({ user: publicUser(user, user), csrfToken: csrf, streak });
}));

app.post('/api/logout', (req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.clearCookie(CSRF_COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({
    user: publicUser(req.user, req.user),
    csrfToken: req.cookies[CSRF_COOKIE] || null,
    dmUnread: dmUnreadCount(req.user),
    notifUnread: unreadNotifCount(req.user),
    live: liveState(),
  });
});

/* ---------------- notifications ---------------- */
app.get('/api/notifications', requireAuth, (req, res) => {
  const list = (db.notifications || [])
    .filter((n) => n.userId === req.user.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50)
    .map((n) => serializeNotification(n, req.user));
  res.json({ notifications: list, unreadCount: unreadNotifCount(req.user) });
});

app.post('/api/notifications/read', requireAuth, (req, res) => {
  /* With { id } in the body, marks just that one notification (deep-link
   * clicks); without it, marks everything read (the bell's old behavior). */
  const onlyId = req.body && typeof req.body.id === 'string' ? req.body.id : null;
  let changed = false;
  for (const n of db.notifications || []) {
    if (n.userId !== req.user.id || n.read) continue;
    if (onlyId && n.id !== onlyId) continue;
    n.read = true; changed = true;
  }
  if (changed) store.save();
  res.json({ ok: true, unreadCount: unreadNotifCount(req.user) });
});

/* ---------------- bookmarks ---------------- */
app.get('/api/me/bookmarks', requireAuth, (req, res) => {
  game.ensureUserShape(req.user);
  const posts = req.user.bookmarks.slice().reverse() // newest saved first
    .map((id) => findPost(id))
    .filter((p) => p && !isHiddenAuthor(p.authorId, req.user))
    .map((p) => serializePost(p, req.user));
  res.json({ posts });
});

app.patch('/api/me', requireAuth, (req, res) => {
  const u = req.user;
  game.ensureUserShape(u);
  if (typeof req.body.displayName === 'string') u.displayName = cleanText(req.body.displayName, 30) || u.displayName;
  if (typeof req.body.statusLine === 'string') u.statusLine = cleanText(req.body.statusLine, 80);
  if (typeof req.body.nowPlaying === 'string') u.nowPlaying = cleanText(req.body.nowPlaying, 60);
  if (typeof req.body.bio === 'string') u.bio = cleanText(req.body.bio, 500);
  if (typeof req.body.pronouns === 'string') u.pronouns = cleanText(req.body.pronouns, 30);
  if (typeof req.body.location === 'string') u.location = cleanText(req.body.location, 60);
  if (typeof req.body.favoriteGame === 'string') u.favoriteGame = cleanText(req.body.favoriteGame, 80);
  if (typeof req.body.nicknameEquipped === 'boolean') u.nicknameEquipped = req.body.nicknameEquipped;
  if ('nicknameStyle' in req.body) {
    if (typeof req.body.nicknameStyle === 'string' && NICKNAME_STYLES.includes(req.body.nicknameStyle)) {
      u.nicknameStyle = req.body.nicknameStyle;
    } else return res.status(400).json({ error: 'Nickname style must be auto, pretty, epic or classic.' });
  }
  if ('gender' in req.body) {
    /* Private field: steers the 'auto' nickname pool only. null/'' clears it. */
    if (req.body.gender === null || req.body.gender === '') u.gender = null;
    else if (typeof req.body.gender === 'string' && GENDERS.includes(req.body.gender)) u.gender = req.body.gender;
    else return res.status(400).json({ error: 'Gender must be female, male, other, or cleared.' });
  }
  if (typeof req.body.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.accent)) u.accent = req.body.accent;
  if ('platform' in req.body) {
    if (typeof req.body.platform === 'string' && game.PLATFORMS.includes(req.body.platform)) {
      u.platform = req.body.platform;
    } else return res.status(400).json({ error: 'Platform must be one of the listed options.' });
  }
  if ('links' in req.body) {
    if (!req.body.links || typeof req.body.links !== 'object' || Array.isArray(req.body.links)) {
      return res.status(400).json({ error: 'Links must be an object.' });
    }
    for (const key of game.LINK_KEYS) {
      if (!(key in req.body.links)) continue;
      const raw = req.body.links[key];
      if (typeof raw !== 'string') return res.status(400).json({ error: 'Social links must be text URLs.' });
      const value = raw.trim();
      if (value === '') { u.links[key] = ''; continue; }
      if (value.length > 200 || !/^https:\/\//.test(value)) {
        return res.status(400).json({ error: 'Social links must be https:// URLs of 200 characters or less.' });
      }
      u.links[key] = value;
    }
  }
  if ('gamertags' in req.body) {
    if (!req.body.gamertags || typeof req.body.gamertags !== 'object' || Array.isArray(req.body.gamertags)) {
      return res.status(400).json({ error: 'Gaming IDs must be an object.' });
    }
    for (const key of game.GAMERTAG_KEYS) {
      if (!(key in req.body.gamertags)) continue;
      const raw = req.body.gamertags[key];
      if (typeof raw !== 'string') return res.status(400).json({ error: 'Gaming IDs must be text.' });
      const value = raw.trim();
      if (value === '') { u.gamertags[key] = ''; continue; }
      // Handles/friend codes only: letters, numbers, spaces and . _ - # — no HTML, no URLs.
      if (value.length > 40 || !/^[A-Za-z0-9 ._\-#]+$/.test(value)) {
        return res.status(400).json({ error: 'Gaming IDs can only use letters, numbers, spaces and . _ - # (40 characters or less).' });
      }
      u.gamertags[key] = value;
    }
  }
  if ('banner' in req.body) {
    if (req.body.banner === '' || req.body.banner === null) u.banner = '';
    else if (typeof req.body.banner === 'string' && /^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.body.banner)) {
      u.banner = req.body.banner;
    } else return res.status(400).json({ error: 'Banner must be an uploaded image.' });
  }
  if ('avatar' in req.body) {
    if (req.body.avatar === '' || req.body.avatar === null) u.avatar = '';
    else if (typeof req.body.avatar === 'string' && /^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.body.avatar)) {
      u.avatar = req.body.avatar;
    } else return res.status(400).json({ error: 'Avatar must be an uploaded image.' });
  }
  if ('theme' in req.body) {
    const themed = themesLib.applyTheme(u, req.body.theme);
    if (themed.error) return res.status(400).json({ error: themed.error });
  }
  const newBadges = game.checkBadges(u);
  store.save();
  res.json({ user: publicUser(u, u), newBadges });
});

/* ---------------- Themes (v1.10.0) ----------------
 * Seasonal auto themes + the member theme picker catalog. Picks are
 * saved through PATCH /api/me { theme }; this endpoint serves the
 * presets, the named seasonal themes and the caller's own picks. */
app.get('/api/themes', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json(themesLib.serialize(viewer));
});

/* Reroll my pack nickname. Body may carry { style } — an explicit style
 * ('auto'|'pretty'|'epic'|'classic') that both drives this draw and is
 * stored as the member's choice so it sticks. Without it, the member's
 * stored style/gender resolution decides the pool. The equipped state
 * is preserved — rerolling never strips a worn nickname off. The
 * current name is kept in the taken set, so a reroll always lands on a
 * genuinely new name. */
app.post('/api/me/nickname/reroll', requireAuth, (req, res) => {
  const u = req.user;
  game.ensureUserShape(u);
  const b = req.body || {};
  if (b.style !== undefined && b.style !== null && b.style !== '') {
    if (typeof b.style !== 'string' || !NICKNAME_STYLES.includes(b.style)) {
      return res.status(400).json({ error: 'Nickname style must be auto, pretty, epic or classic.' });
    }
    u.nicknameStyle = b.style;
  }
  if (typeof b.nickname === 'string' && b.nickname.trim()) {
    // Exact custom name, member's own choice — same rules as the founder gift.
    const name = b.nickname.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{1,23}$/.test(name)) {
      return res.status(400).json({ error: 'Nickname must be 2–24 letters/numbers, starting with a letter.' });
    }
    const clash = db.users.some((x) => x.id !== u.id && x.nickname && x.nickname.toLowerCase() === name.toLowerCase());
    if (clash) return res.status(400).json({ error: 'That nickname is already taken.' });
    u.nickname = name;
    u.nicknameEquipped = true;
    store.save();
    return res.json({ user: publicUser(u, u), nickname: u.nickname });
  }
  u.nickname = generateForStyle(resolveNicknamePool(u), takenNicknames(null));
  store.save();
  res.json({ user: publicUser(u, u), nickname: u.nickname });
});

/* ---------------- uploads ---------------- */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Image must be 5 MB or smaller.' : 'Upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No image file sent.' });
    const kind = sniffImage(req.file.buffer);
    if (!kind) return res.status(400).json({ error: 'That file is not a JPEG, PNG, GIF or WebP image.' });
    const name = crypto.randomBytes(16).toString('hex') + kind.ext;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), req.file.buffer);
    res.status(201).json({ url: '/uploads/' + name });
  });
});

/* ---------------- channels & posts ---------------- */
app.get('/api/channels', optionalAuth, (req, res) => {
  res.json({
    channels: db.channels.filter((c) => canSeeChannel(c, req.user)).sort((a, b) => a.order - b.order),
  });
});

app.get('/api/channels/:id/feed', optionalAuth, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel || !canSeeChannel(channel, req.user)) return res.status(404).json({ error: 'Channel not found.' });
  const viewer = req.user && !req.user.banned ? req.user : null;
  let posts = db.posts
    .filter((p) => p.channelId === channel.id && !isHiddenAuthor(p.authorId, viewer))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt - a.createdAt)
    .slice(0, 100)
    .map((p) => serializePost(p, viewer));
  // Founder Spotlight pins atop The Lobby.
  let spotlight = null;
  if (channel.name === 'The Lobby' && db.settings.spotlightPostId) {
    const sp = findPost(db.settings.spotlightPostId);
    if (sp && !isHiddenAuthor(sp.authorId, viewer)) {
      spotlight = serializePost(sp, viewer);
      posts = posts.filter((p) => p.id !== sp.id);
    }
  }
  const polls = db.polls
    .filter((p) => p.channelId === channel.id && !isHiddenAuthor(p.authorId, viewer))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((p) => serializePoll(p, viewer));
  const songOfDay = channel.name === 'Music' ? db.settings.songOfDay : null;
  const jukebox = channel.name === 'Music' ? serializeJukebox(viewer) : null;
  const events = channel.name === 'The Lobby' ? upcomingEvents(viewer, 5) : null;
  const mvp = channel.name === 'The Lobby' ? packMvp(viewer) : null;
  res.json({ channel, posts, polls, spotlight, songOfDay, jukebox, events, mvp });
});

app.post('/api/channels/:id/posts', requireAuth, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel || !canSeeChannel(channel, req.user)) return res.status(404).json({ error: 'Channel not found.' });
  const anonymous = isAnonChannel(channel);
  let text = cleanText(req.body.text, anonymous ? 1000 : 2000);
  if (anonymous) {
    /* Confession Den: text only (pics/videos can identify you) and a
     * rate limit so anonymity can't become a spam hose. The Guardian
     * scan below still runs; profanity stays allowed pack-wide. */
    if (!text) return res.status(400).json({ error: 'Write your confession — text only in the Confession Den.' });
    const now = Date.now();
    const mine = db.posts.filter((x) => x.channelId === channel.id && x.authorId === req.user.id);
    if (mine.filter((x) => now - x.createdAt < 3600 * 1000).length >= 2 ||
        mine.filter((x) => now - x.createdAt < 24 * 3600 * 1000).length >= 5) {
      return res.status(429).json({ error: '🎭 The Confession Den rate limit: 2 confessions an hour, 5 a day. Breathe, wolf.' });
    }
  }
  const guardian = guardianCheck(text, guardianOptsFor(req.user, text)); // check the RAW text, before masking
  if (guardianBlockedHttp(req, res, guardian)) return;
  if (db.settings.profanityMask) text = maskProfanity(text);
  const yt = anonymous ? null : youtubeId(req.body.youtube || '');
  let image = null;
  if (!anonymous && typeof req.body.image === 'string' && /^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.body.image)) {
    image = req.body.image;
  }
  if (!text && !yt && !image) return res.status(400).json({ error: 'Write something, or attach a pic or video.' });
  const post = {
    id: uid('post_'), channelId: channel.id, authorId: req.user.id,
    text, image, youtubeId: yt, createdAt: Date.now(), reactions: {}, gifts: [],
  };
  db.posts.push(post);
  req.user.stats.posts += 1;
  if (image) req.user.stats.imagePosts += 1;
  grantPetXp(req.user, petsLib.POST_XP);
  const { badges } = reward(store, req.user, { coins: 5, points: 10, reason: 'post', metric: 'posts' });
  const welcomeOut = bumpWelcomeChain(req.user, 'posts');
  if (welcomeOut) badges.push(...welcomeOut.badges.filter((b) => !badges.some((x) => x.id === b.id)));
  bumpPackQuest(req.user, 'posts');
  bumpBossDamage(req.user, 'post');
  bumpWinterActivity(req.user, 'post');
  store.save();
  const dupReasons = noteDuplicate(req.user.id, text, post.channelId);
  guardianFlagWithDup('post', post.id, req.user, post.text, guardian, dupReasons);
  if (!anonymous) notifyMentions(post.text, req.user, post.id, 'a post in ' + channel.name); // mentions would de-anonymize
  const out = serializePost(post, req.user);
  out.newBadges = badges;
  res.status(201).json({ post: out });
});

app.delete('/api/posts/:id', requireAuth, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const mine = post.authorId === req.user.id;
  if (!mine && req.user.role !== 'founder' && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Not your post.' });
  }
  db.posts = db.posts.filter((p) => p.id !== post.id);
  db.comments = db.comments.filter((c) => c.postId !== post.id);
  if (db.settings.spotlightPostId === post.id) db.settings.spotlightPostId = null;
  store.save();
  res.json({ ok: true });
});

app.post('/api/posts/:id/comments', requireAuth, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  let text = cleanText(req.body.text, 600);
  if (!text) return res.status(400).json({ error: 'Comment is empty.' });
  const guardian = guardianCheck(text, guardianOptsFor(req.user, text)); // check the RAW text, before masking
  if (guardianBlockedHttp(req, res, guardian)) return;
  if (db.settings.profanityMask) text = maskProfanity(text);
  const comment = { id: uid('com_'), postId: post.id, authorId: req.user.id, text, createdAt: Date.now() };
  db.comments.push(comment);
  req.user.stats.comments += 1;
  const { badges } = reward(store, req.user, { coins: 2, points: 4, reason: 'comment', metric: 'comments' });
  bumpWeeklyQuest(req.user, 'comments');
  bumpBossDamage(req.user, 'comment');
  bumpWinterActivity(req.user, 'comment');
  store.save();
  guardianFlag('comment', comment.id, req.user, comment.text, guardian);
  const anonymous = isAnonChannel(findChannel(post.channelId));
  /* Bell for the post's author — comments finally notify (known gap).
   * In the Confession Den the bell stays anonymous too. */
  if (post.authorId !== req.user.id) {
    notifyUser(post.authorId, 'comment',
      (anonymous ? '🎭 An anonymous wolf' : req.user.displayName) +
        ' commented on your post: "' + comment.text.slice(0, 80) + '"',
      anonymous ? null : req.user.id, post.id);
  }
  if (!anonymous) notifyMentions(comment.text, req.user, post.id, 'a comment');
  res.status(201).json({
    comment: { id: comment.id, text: comment.text, createdAt: comment.createdAt, author: maskedAuthor(req.user.id, req.user, anonymous), mine: true },
    newBadges: badges,
  });
});

app.delete('/api/comments/:id', requireAuth, (req, res) => {
  const comment = db.comments.find((c) => c.id === req.params.id);
  if (!comment) return res.status(404).json({ error: 'Comment not found.' });
  if (comment.authorId !== req.user.id && req.user.role !== 'founder' && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Not your comment.' });
  }
  db.comments = db.comments.filter((c) => c.id !== comment.id);
  store.save();
  res.json({ ok: true });
});

/* Pin a post to the top of its channel — Founder / moderator only. */
app.post('/api/posts/:id/pin', requireAuth, requireMod, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  post.pinned = !post.pinned;
  store.save();
  res.json({ ok: true, pinned: post.pinned, post: serializePost(post, req.user) });
});

/* Bookmark (save) a post to your own list — toggles. */
app.post('/api/posts/:id/bookmark', requireAuth, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  game.ensureUserShape(req.user);
  const i = req.user.bookmarks.indexOf(post.id);
  let bookmarked;
  if (i >= 0) { req.user.bookmarks.splice(i, 1); bookmarked = false; }
  else { req.user.bookmarks.push(post.id); bookmarked = true; }
  store.save();
  res.json({ ok: true, bookmarked });
});

app.post('/api/posts/:id/react', requireAuth, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  const emoji = req.body.emoji;
  if (!REACTIONS.includes(emoji)) return res.status(400).json({ error: 'Unknown reaction.' });
  if (!post.reactions[emoji]) post.reactions[emoji] = [];
  const list = post.reactions[emoji];
  const idx = list.indexOf(req.user.id);
  let newBadges = [];
  if (idx >= 0) list.splice(idx, 1);
  else {
    list.push(req.user.id);
    bumpPackQuest(req.user, 'reactions'); // only fresh reactions count
    req.user.stats.reactionsGiven = (req.user.stats.reactionsGiven || 0) + 1;
    const welcomeOut = bumpWelcomeChain(req.user, 'reactions');
    newBadges = game.checkBadges(req.user);
    if (welcomeOut) newBadges.push(...welcomeOut.badges.filter((b) => !newBadges.some((x) => x.id === b.id)));
  }
  store.saveSoon();
  res.json({ reactions: serializePost(post, req.user).reactions, newBadges });
});

/* ---------------- Pack Companions (virtual pets) ----------------
 * Adoptable companions from lib/pets.js. The "Pack Pets" channel is a
 * different thing (real pet photos) and is untouched by this section. */
app.get('/api/pets/catalog', optionalAuth, (req, res) => {
  const mine = req.user && !req.user.banned && req.user.pet
    ? petsLib.summarize(req.user.pet) : null;
  if (mine) mine.aura = shopLib.publicPetAura(req.user);
  /* The catalog is the ADOPTABLE list: retired species are filtered out,
   * but `mine` above still summarizes an owned retired companion. */
  res.json({ pets: petsLib.adoptablePets(), mine });
});

app.post('/api/pets/adopt', requireAuth, (req, res) => {
  const def = petsLib.petById(req.body && req.body.typeId);
  if (!def) return res.status(400).json({ error: 'Unknown companion — pick one from the catalog.' });
  if (def.retired) {
    return res.status(400).json({ error: 'That companion has retired from the adoption pool — pack members who already have one keep theirs.' });
  }
  if (req.user.pet) {
    return res.status(400).json({ error: 'You already have a companion — release your current pet first.' });
  }
  const name = cleanText(req.body.name, 20) || def.name;
  const now = Date.now();
  req.user.pet = {
    typeId: def.id, name, xp: 0, adoptedAt: now,
    lastFeed: 0, lastPlay: 0, lastPet: 0, chatXpDate: '', chatXpToday: 0,
  };
  const welcomeOut = bumpWelcomeChain(req.user, 'adopt');
  const newBadges = game.checkBadges(req.user);
  if (welcomeOut) newBadges.push(...welcomeOut.badges.filter((b) => !newBadges.some((x) => x.id === b.id)));
  store.save();
  res.status(201).json({ pet: petsLib.summarize(req.user.pet), newBadges });
});

app.post('/api/pets/release', requireAuth, (req, res) => {
  if (!req.user.pet) return res.status(400).json({ error: 'You have no companion to release.' });
  req.user.pet = null;
  store.save();
  res.json({ ok: true });
});

app.post('/api/pets/interact', requireAuth, (req, res) => {
  const action = req.body && req.body.action;
  const def = petsLib.INTERACTIONS[action];
  if (!def) return res.status(400).json({ error: 'Unknown action — feed, play or pet.' });
  if (!req.user.pet) return res.status(400).json({ error: 'Adopt a companion first.' });
  const left = petsLib.cooldownLeft(req.user.pet, action);
  if (left > 0) {
    const retryAfter = Math.ceil(left / 60000);
    return res.status(429).json({
      error: 'Your companion needs a breather — try again in ' + retryAfter + ' min.',
      retryAfter,
    });
  }
  req.user.pet[def.field] = Date.now();
  req.user.pet.xp = (req.user.pet.xp || 0) + def.xp;
  bumpPackQuest(req.user, 'petCare');
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({ pet: petsLib.summarize(req.user.pet), gained: def.xp, newBadges });
});

app.get('/api/pets/leaderboard', requireAuth, (req, res) => {
  const top = db.users
    .filter((u) => !u.banned && u.role !== 'bot' && u.pet && petsLib.petById(u.pet.typeId))
    .sort((a, b) => (b.pet.xp || 0) - (a.pet.xp || 0))
    .slice(0, 10)
    .map((u) => {
      const def = petsLib.petById(u.pet.typeId);
      return {
        username: u.username, displayName: u.displayName,
        petName: u.pet.name || def.name, emoji: def.emoji,
        level: petsLib.levelFromXp(u.pet.xp || 0), xp: u.pet.xp || 0,
        aura: shopLib.publicPetAura(u),
      };
    });
  res.json({ top });
});

/* ---------------- Companion Duels ----------------
 * Arena-style: the challenger stakes a small wager against another
 * member's companion and the match resolves instantly on the server
 * (lib/duels.js owns the math). The defender never loses coins; both
 * companions earn a little XP. Cooldown + daily cap stop farming. */
function duelOpponentView(u, viewer) {
  const pet = petsLib.summarize(u.pet);
  if (!pet) return null;
  pet.aura = shopLib.publicPetAura(u);
  return {
    user: publicUser(u, viewer),
    pet,
    power: duelsLib.powerOf(u.pet),
    winChance: viewer && viewer.pet
      ? Math.round(duelsLib.winChance(viewer.pet, u.pet) * 100) : null,
  };
}
app.get('/api/duels', requireAuth, (req, res) => {
  const opponents = db.users
    .filter((u) => !u.banned && u.role !== 'bot' && u.id !== req.user.id &&
      u.pet && petsLib.petById(u.pet.typeId))
    .map((u) => duelOpponentView(u, req.user))
    .filter(Boolean)
    .sort((a, b) => b.power - a.power);
  const history = (Array.isArray(db.duels) ? db.duels : [])
    .filter((d) => d.challengerId === req.user.id || d.defenderId === req.user.id)
    .slice(-10).reverse()
    .map((d) => ({
      id: d.id, at: d.at, wager: d.wager, win: d.win, payout: d.payout,
      mine: d.challengerId === req.user.id,
      opponent: publicUser(findUser(d.challengerId === req.user.id ? d.defenderId : d.challengerId), req.user),
    }));
  res.json({
    opponents,
    history,
    myPet: req.user.pet ? petsLib.summarize(req.user.pet) : null,
    myPower: req.user.pet ? duelsLib.powerOf(req.user.pet) : null,
    coins: req.user.coins,
    cooldownMs: duelsLib.cooldownLeft(req.user),
    duelsLeftToday: duelsLib.duelsLeftToday(req.user),
    minWager: duelsLib.MIN_WAGER, maxWager: duelsLib.MAX_WAGER,
    record: {
      played: req.user.stats.duelsPlayed || 0,
      won: req.user.stats.duelsWon || 0,
    },
  });
});

app.post('/api/duels/challenge', requireAuth, (req, res) => {
  const me = req.user;
  if (!me.pet || !petsLib.petById(me.pet.typeId)) {
    return res.status(400).json({ error: 'Adopt a Pack Companion first — your duelist awaits in 🐾 Pets.' });
  }
  const defender = findUser(req.body && req.body.opponentId);
  if (!defender || defender.banned || defender.role === 'bot' ||
      !defender.pet || !petsLib.petById(defender.pet.typeId)) {
    return res.status(400).json({ error: 'That packmate has no companion to duel.' });
  }
  if (defender.id === me.id) return res.status(400).json({ error: 'Your companion refuses to fight itself.' });
  const wager = req.body && req.body.wager;
  if (!Number.isInteger(wager) || wager < duelsLib.MIN_WAGER || wager > duelsLib.MAX_WAGER) {
    return res.status(400).json({
      error: 'Wager must be a whole number of coins between ' +
        duelsLib.MIN_WAGER + ' and ' + duelsLib.MAX_WAGER + '.',
    });
  }
  if (me.coins < wager) return res.status(400).json({ error: 'Not enough Howl Coins for that wager.' });
  const cd = duelsLib.cooldownLeft(me);
  if (cd > 0) {
    return res.status(429).json({
      error: 'Your companion is catching its breath — next duel in ' +
        Math.ceil(cd / 60000) + ' min.',
      cooldownMs: cd,
    });
  }
  if (duelsLib.duelsLeftToday(me) <= 0) {
    return res.status(429).json({ error: 'Daily duel cap reached — the arena reopens tomorrow.' });
  }
  /* Stake first, then resolve: the ledger tells the whole story. */
  game.awardCoins(store, me, -wager, 'duel:wager');
  const outcome = duelsLib.resolveDuel(me.pet, defender.pet);
  const payout = outcome.win ? duelsLib.payoutFor(wager) : 0;
  if (payout > 0) game.awardCoins(store, me, payout, 'duel:prize');
  me.pet.xp = (me.pet.xp || 0) + (outcome.win ? duelsLib.WIN_XP : duelsLib.LOSS_XP);
  defender.pet.xp = (defender.pet.xp || 0) + duelsLib.DEFENDER_XP;
  me.stats.duelsPlayed = (me.stats.duelsPlayed || 0) + 1;
  if (outcome.win) me.stats.duelsWon = (me.stats.duelsWon || 0) + 1;
  bumpWeeklyQuest(me, 'duelsPlayed');
  const bossBadges = bumpBossDamage(me, 'duel');
  if (outcome.win) bumpWeeklyQuest(me, 'duelsWon');
  const st = duelsLib.ensureDuelState(me);
  st.lastAt = Date.now();
  st.today += 1;
  if (!Array.isArray(db.duels)) db.duels = [];
  const record = {
    id: uid('duel_'), challengerId: me.id, defenderId: defender.id,
    wager, win: outcome.win, payout,
    chance: Math.round(outcome.chance * 100), at: Date.now(),
  };
  db.duels.push(record);
  if (db.duels.length > 200) db.duels.splice(0, db.duels.length - 200);
  const newBadges = [...bossBadges, ...game.checkBadges(me)
    .filter((b) => !bossBadges.some((x) => x.id === b.id))];
  game.checkBadges(defender); // defender XP may cross a pet-level badge
  store.save();
  try {
    const myPetName = me.pet.name || petsLib.petById(me.pet.typeId).name;
    const theirPetName = defender.pet.name || petsLib.petById(defender.pet.typeId).name;
    notifyUser(defender.id, 'duel',
      '⚔️ ' + me.displayName + "'s " + myPetName + ' dueled your ' + theirPetName +
      ' — ' + (outcome.win ? myPetName + ' took the match.' : theirPetName + ' defended the den!') +
      ' Your companion earned +' + duelsLib.DEFENDER_XP + ' XP.',
      me.id, null);
  } catch (e) { console.error('duel notify failed', e); }
  res.json({
    ok: true,
    win: outcome.win,
    chance: record.chance,
    wager, payout,
    coins: me.coins,
    myPet: Object.assign(petsLib.summarize(me.pet), { aura: shopLib.publicPetAura(me) }),
    opponent: duelOpponentView(defender, me),
    cooldownMs: duelsLib.cooldownLeft(me),
    duelsLeftToday: duelsLib.duelsLeftToday(me),
    newBadges,
  });
});

/* ---------------- polls ---------------- */
app.post('/api/channels/:id/polls', requireAuth, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel || !canSeeChannel(channel, req.user)) return res.status(404).json({ error: 'Channel not found.' });
  if (isAnonChannel(channel)) return res.status(400).json({ error: 'No polls in the Confession Den — confessions only. 🎭' });
  let question = cleanText(req.body.question, 200);
  if (db.settings.profanityMask) question = maskProfanity(question);
  const options = Array.isArray(req.body.options)
    ? req.body.options.map((o) => cleanText(o, 60)).filter(Boolean).slice(0, 4)
    : [];
  if (!question) return res.status(400).json({ error: 'Ask a question.' });
  if (options.length < 2) return res.status(400).json({ error: 'Give at least 2 options.' });
  const poll = {
    id: uid('poll_'), channelId: channel.id, authorId: req.user.id, question,
    options: options.map((t) => ({ id: uid('opt_'), text: t })),
    votes: {}, createdAt: Date.now(), closed: false,
  };
  db.polls.push(poll);
  reward(store, req.user, { coins: 3, points: 5, reason: 'poll' });
  store.save();
  res.status(201).json({ poll: serializePoll(poll, req.user) });
});

app.post('/api/polls/:id/vote', requireAuth, (req, res) => {
  const poll = db.polls.find((p) => p.id === req.params.id);
  if (!poll) return res.status(404).json({ error: 'Poll not found.' });
  const option = poll.options.find((o) => o.id === req.body.optionId);
  if (!option) return res.status(400).json({ error: 'Unknown option.' });
  const firstVote = !req.user.stats.pollsVoted.includes(poll.id);
  poll.votes[req.user.id] = option.id;
  if (firstVote) {
    req.user.stats.pollsVoted.push(poll.id);
    reward(store, req.user, { coins: 2, points: 3, reason: 'vote', metric: 'pollVotes' });
  }
  store.save();
  res.json({ poll: serializePoll(poll, req.user) });
});

/* ---------------- chat history (REST) ---------------- */
app.get('/api/channels/:id/messages', optionalAuth, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel || !canSeeChannel(channel, req.user)) return res.status(404).json({ error: 'Channel not found.' });
  const viewer = req.user && !req.user.banned ? req.user : null;
  const anonymous = isAnonChannel(channel);
  const list = (db.messages[channel.id] || [])
    .filter((m) => !isHiddenAuthor(m.authorId, viewer))
    .slice(-100)
    .map((m) => ({
      id: m.id, text: m.text, createdAt: m.createdAt,
      author: m.authorId === 'system' ? authorFor(m.authorId, viewer)
        : maskedAuthor(m.authorId, viewer, anonymous),
    }));
  res.json({ messages: list });
});

/* ---------------- gifts ---------------- */
app.post('/api/gifts', requireAuth, (req, res) => {
  const gift = game.GIFTS.find((g) => g.emoji === req.body.gift);
  if (!gift) return res.status(400).json({ error: 'Unknown gift.' });
  const sender = req.user;
  let recipient = null;
  let post = null;
  if (req.body.postId) {
    post = findPost(req.body.postId);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    if (isAnonChannel(findChannel(post.channelId))) {
      return res.status(400).json({ error: 'No gifts on confessions — anonymity first. 🎭' });
    }
    recipient = findUser(post.authorId);
  } else if (req.body.toUserId) {
    recipient = findUser(req.body.toUserId);
  }
  if (!recipient) return res.status(400).json({ error: 'Pick a post or a member to gift.' });
  if (recipient.id === sender.id) return res.status(400).json({ error: 'You cannot gift yourself.' });
  if (recipient.banned) return res.status(400).json({ error: 'That member is unavailable.' });
  if (sender.coins < gift.price) return res.status(400).json({ error: 'Not enough Howl Coins.' });
  game.awardCoins(store, sender, -gift.price, 'gift:send:' + gift.name);
  game.awardCoins(store, recipient, gift.price, 'gift:receive:' + gift.name);
  sender.stats.giftsSent += 1;
  recipient.stats.giftsReceived += 1;
  const record = { id: uid('gift_'), fromId: sender.id, emoji: gift.emoji, name: gift.name, price: gift.price, at: Date.now() };
  if (post) post.gifts.push(record);
  game.addPoints(sender, 5);
  game.bumpQuest(store, sender, 'giftsSent', 1);
  const badges = game.checkBadges(sender);
  game.checkBadges(recipient);
  store.save();
  notifyUser(recipient.id, 'gift',
    sender.displayName + ' sent you a gift: ' + gift.emoji + ' ' + gift.name + (post ? ' on your post' : ''),
    sender.id, post ? post.id : null);
  res.status(201).json({
    ok: true, gift: record, myCoins: sender.coins, newBadges: badges,
    post: post ? serializePost(post, sender) : null,
  });
});

/* ---------------- vibe check-in ---------------- */
app.post('/api/vibe', requireAuth, (req, res) => {
  const mood = req.body.mood;
  if (!VIBES.includes(mood)) return res.status(400).json({ error: 'Pick a vibe.' });
  const today = dayKey();
  if (req.user.vibe && req.user.vibe.date === today) {
    return res.status(400).json({ error: 'Already checked in today.' });
  }
  req.user.vibe = { date: today, mood };
  if (!req.user.stats.checkinDays.includes(today)) req.user.stats.checkinDays.push(today);
  const streak = game.touchStreak(store, req.user);
  const { badges } = reward(store, req.user, { coins: 3, points: 3, reason: 'vibe', metric: 'checkins' });
  store.save();
  res.json({ ok: true, vibe: req.user.vibe, coins: req.user.coins, newBadges: badges, streak });
});

/* ---------------- quests ---------------- */
app.get('/api/quests', requireAuth, (req, res) => {
  const quests = game.activeQuests().map((q) => {
    const rec = game.questRecord(store, req.user, q.id);
    return { ...q, progress: rec.progress, claimed: rec.claimed, complete: rec.progress >= q.target };
  });
  store.saveSoon();
  res.json({ weekKey: weekKey(), quests });
});

app.post('/api/quests/claim', requireAuth, (req, res) => {
  const quest = game.activeQuests().find((q) => q.id === req.body.questId);
  if (!quest) return res.status(400).json({ error: 'That quest is not active this week.' });
  const rec = game.questRecord(store, req.user, quest.id);
  if (rec.claimed) return res.status(400).json({ error: 'Already claimed.' });
  if (rec.progress < quest.target) return res.status(400).json({ error: 'Quest not finished yet.' });
  rec.claimed = true;
  game.awardCoins(store, req.user, quest.reward, 'quest:' + quest.id);
  game.addPoints(req.user, 5);
  store.save();
  res.json({ ok: true, reward: quest.reward, coins: req.user.coins });
});

/* ---------------- Pack Quests (daily missions) ----------------
 * Separate from the weekly quests above: /api/quests was already taken
 * by those, so the daily missions live under /api/pack-quests. Progress
 * is bumped by the real activity handlers via bumpPackQuest(); see
 * lib/quests.js for definitions and state. */
app.get('/api/pack-quests', requireAuth, (req, res) => {
  const out = packQuests.serialize(store, req.user);
  store.saveSoon(); // serialize lazily creates today's records
  res.json(out);
});

app.post('/api/pack-quests/claim', requireAuth, (req, res) => {
  const questId = req.body && req.body.questId;

  /* The weekly Pack Grinder pays out on claimed daily missions. */
  if (questId === packQuests.WEEKLY_QUEST.id) {
    const wq = packQuests.WEEKLY_QUEST;
    const rec = packQuests.weeklyRecord(store, req.user);
    if (rec.claimed) return res.status(400).json({ error: 'Already claimed.' });
    if (rec.dailyClaims < wq.target) return res.status(400).json({ error: 'Quest not finished yet.' });
    rec.claimed = true;
    game.awardCoins(store, req.user, wq.coins, 'packquest:' + wq.id);
    game.addPoints(req.user, wq.points);
    req.user.stats.questClaims = (req.user.stats.questClaims || 0) + 1;
    const bossBadges = bumpBossDamage(req.user, 'questClaim');
    const newBadges = [...bossBadges, ...game.checkBadges(req.user)
      .filter((b) => !bossBadges.some((x) => x.id === b.id))];
    store.save();
    return res.json({ ok: true, reward: wq.coins, coins: req.user.coins, points: req.user.points, newBadges });
  }

  const quest = packQuests.dailyQuestById(questId);
  if (!quest) return res.status(400).json({ error: 'Unknown quest.' });
  const rec = packQuests.dailyRecord(store, req.user, quest.id);
  if (rec.claimed) return res.status(400).json({ error: 'Already claimed.' });
  if (rec.progress < quest.target) return res.status(400).json({ error: 'Quest not finished yet.' });
  rec.claimed = true;
  game.awardCoins(store, req.user, quest.coins, 'packquest:' + quest.id);
  game.addPoints(req.user, quest.points);
  packQuests.noteDailyClaim(store, req.user);
  bumpWeeklyQuest(req.user, 'dailyClaims');
  req.user.stats.questClaims = (req.user.stats.questClaims || 0) + 1;
  const bossBadges = bumpBossDamage(req.user, 'questClaim');
  const newBadges = [...bossBadges, ...game.checkBadges(req.user)
    .filter((b) => !bossBadges.some((x) => x.id === b.id))];
  store.save();
  res.json({ ok: true, reward: quest.coins, coins: req.user.coins, points: req.user.points, newBadges });
});

/* ---------------- The Weekly Quest (Quest Board) ----------------
 * One automatic quest a week, pinned by the bot — see
 * lib/weekly-quest.js. The quest itself is public (it sits on a public
 * board), so GET is optionalAuth; claiming needs a signed-in wolf and
 * pays exactly once per member per week. */
app.get('/api/weekly-quest', optionalAuth, (req, res) => {
  ensureWeeklyQuest(); // lazy: first read of a new week pins the quest
  const viewer = req.user && !req.user.banned ? req.user : null;
  const out = weeklyQuest.serialize(store, viewer);
  if (viewer) store.saveSoon(); // serialize lazily creates this week's record
  res.json(out);
});

app.post('/api/weekly-quest/claim', requireAuth, (req, res) => {
  ensureWeeklyQuest();
  const quest = weeklyQuest.questForWeek();
  const rec = weeklyQuest.record(store, req.user);
  if (rec.claimed) return res.status(400).json({ error: 'Already claimed — a fresh quest pins itself here Monday.' });
  if (rec.progress < quest.target) {
    return res.status(400).json({ error: 'Quest not finished yet — ' + rec.progress + '/' + quest.target + ' so far.' });
  }
  rec.claimed = true;
  rec.claimedAt = Date.now();
  game.awardCoins(store, req.user, quest.coins, 'weeklyquest:' + quest.id);
  game.addPoints(req.user, quest.points);
  req.user.stats.weeklyQuestClaims = (req.user.stats.weeklyQuestClaims || 0) + 1;
  const bossBadges = bumpBossDamage(req.user, 'questClaim');
  const newBadges = [...bossBadges, ...game.checkBadges(req.user)
    .filter((b) => !bossBadges.some((x) => x.id === b.id))];
  store.save();
  res.json({
    ok: true, reward: quest.coins, points: quest.points,
    coins: req.user.coins, newBadges,
    weeklyQuest: weeklyQuest.serialize(store, req.user),
  });
});

/* ---------------- The Pack Shop (v1.8.0) ----------------
 * Howl Coin sink: cosmetics + companion care + social noise. All logic
 * (catalog, pricing, ownership, effects) lives in lib/shop.js; these
 * handlers own auth, gift resolution, notifications and announcements.
 * Prices and balances are never trusted from the client. */
app.get('/api/shop', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json(shopLib.serialize(viewer));
});

app.post('/api/shop/buy', requireAuth, (req, res) => {
  const buyer = req.user;
  let recipient = null;
  const toUsername = req.body && typeof req.body.toUsername === 'string'
    ? req.body.toUsername.trim() : '';
  if (toUsername) {
    recipient = findUserByName(toUsername);
    if (!recipient) return res.status(404).json({ error: 'No pack member named @' + toUsername + '.' });
    if (recipient.id === buyer.id) return res.status(400).json({ error: 'That is you — just buy it for yourself, no gift wrap needed.' });
    if (recipient.banned || recipient.role === 'bot') {
      return res.status(400).json({ error: 'That member cannot receive shop gifts.' });
    }
  }
  /* An item escrowed in the Auction House can't be re-bought/gifted to
   * its seller mid-auction (that would duplicate it on return). */
  const buyTarget = recipient || buyer;
  const escrowed = ensureGamesState().auctions.some((a) =>
    a.status === 'active' && a.sellerId === buyTarget.id && a.itemId === (req.body && req.body.itemId));
  if (escrowed) {
    return res.status(400).json({ error: 'That item is escrowed in the Auction House right now — wait for the hammer. 🔨' });
  }
  const result = shopLib.buy(store, buyer, req.body && req.body.itemId, recipient, game.awardCoins);
  if (result.error) return res.status(400).json({ error: result.error });
  const newBadges = game.checkBadges(buyer);
  store.save();
  if (recipient) {
    notifyUser(recipient.id, 'gift',
      buyer.displayName + ' gifted you ' + result.item.icon + ' ' + result.item.name + ' from the Pack Shop!',
      buyer.id, null);
  }
  res.status(201).json({
    ok: true, item: result.item, gifted: result.gifted,
    to: recipient ? recipient.displayName : null,
    coins: buyer.coins, newBadges, shop: shopLib.serialize(buyer),
  });
});

app.post('/api/shop/equip', requireAuth, (req, res) => {
  const result = shopLib.equip(req.user, req.body && req.body.itemId, req.body && req.body.slot);
  if (result.error) return res.status(400).json({ error: result.error });
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({ ok: true, equipped: result.equipped, user: publicUser(req.user, req.user), newBadges, shop: shopLib.serialize(req.user) });
});

app.post('/api/shop/use', requireAuth, (req, res) => {
  /* Scratch cards resolve through the games prize draw (free card
   * first, then the stash) — same path as the Arcade card. */
  if (req.body && req.body.itemId === gamesLib.SCRATCH_ITEM_ID) {
    const out = doScratch(req.user);
    if (out.error) return res.status(400).json({ error: out.error });
    store.save();
    return res.json({
      ok: true, item: shopLib.itemById(gamesLib.SCRATCH_ITEM_ID),
      message: out.amount > 0
        ? '🎫 ' + out.symbols.join(' ') + ' — scratch win: +' + out.amount + '🪙!'
        : '🎫 ' + out.symbols.join(' ') + ' — no match this time. The moon keeps her coins.',
      effect: 'scratch-card', scratch: out, coins: req.user.coins,
      newBadges: out.newBadges, shop: shopLib.serialize(req.user),
    });
  }
  const result = shopLib.useItem(req.user, req.body && req.body.itemId, { name: req.body && req.body.name });
  if (result.error) return res.status(400).json({ error: result.error });
  /* Social effects announce in The Lobby via the bot (never guardian-checked,
   * never rewarded — the item price was the cost of the noise). */
  if (result.effect === 'howl-blast') {
    if (!db.howl || typeof db.howl !== 'object') db.howl = { total: 0, daily: { date: '', count: 0 } };
    db.howl.total += 1;
    if (db.howl.daily.date !== dayKey()) db.howl.daily = { date: dayKey(), count: 0 };
    db.howl.daily.count += 1;
    if (req.user.howls) req.user.howls.total += 1;
    botSay(lobbyChannel(), '🐺💥 ' + req.user.displayName + ' unleashes a HOWL BLAST! AWOOOOO 🌕');
  } else if (result.effect === 'moon-cookie') {
    botSay(lobbyChannel(), '🌕 ' + req.user.displayName + ' eats a Moon Cookie. The pack approves. 🍪');
  }
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({
    ok: true, item: result.item, message: result.message, effect: result.effect || null,
    pet: req.user.pet ? petsLib.summarize(req.user.pet) : null,
    newBadges, shop: shopLib.serialize(req.user),
  });
});

app.post('/api/shop/title', requireAuth, (req, res) => {
  const raw = req.body && typeof req.body.title === 'string' ? req.body.title : '';
  if (raw.trim()) {
    /* Titles ride beside every name the member shows — no links, and the
     * Guardian's block-level scam/abuse signals reject outright (profanity
     * policing stays off per the Founder's call). */
    if (/https?:\/\/|www\./i.test(raw)) {
      return res.status(400).json({ error: 'Titles are plain text — no links.' });
    }
    const verdict = guardianCheck(raw, {});
    if (verdict.action === 'block') {
      return res.status(400).json({ error: '🛡️ Pack Guardian blocked that title — ' + (verdict.reasons[0] || 'it looks like spam or abuse.') });
    }
  }
  const result = shopLib.setTitle(req.user, raw);
  if (result.error) return res.status(400).json({ error: result.error });
  store.save();
  res.json({ ok: true, title: result.title, user: publicUser(req.user, req.user), shop: shopLib.serialize(req.user) });
});

/* ---------------- The Tavern Hearth ----------------
 * One shared fireplace in The Tavern, tended by the whole pack. State +
 * decay + cooldowns live in lib/tavern.js; decay is lazy (folded in on
 * read), so these handlers are the only place the fire ever changes. */
app.get('/api/tavern', requireAuth, (req, res) => {
  try {
    const out = tavernLib.serialize(store, req.user);
    store.saveSoon(); // serialize applies (and persists) any pending decay
    res.json(out);
  } catch (e) {
    console.error('tavern hearth read failed', e);
    res.status(500).json({ error: 'The hearth is smoky right now — try again in a moment.' });
  }
});

app.post('/api/tavern/log', requireAuth, (req, res) => {
  try {
    const out = tavernLib.tossLog(store, req.user);
    if (out.ok) bumpWeeklyQuest(req.user, 'tavernLogs');
    if (!out.ok) {
      return res.status(400).json({
        error: 'You just tossed a log — let the fire settle a bit.',
        cooldownSec: out.cooldownSec,
      });
    }
    store.save();
    /* Announce it in Tavern chat so the room sees the fire grow. */
    try {
      const tavernCh = db.channels.find((c) => c.name === 'The Tavern');
      if (tavernCh) {
        postSystemMessage(tavernCh.id,
          '🪵 ' + req.user.displayName + ' tossed a log on the hearth — the fire is now ' +
          tavernLib.stageFor(out.hearth.level) + ' (' + out.hearth.level + '%)');
      }
    } catch (e) { console.error('tavern hearth chat announce failed', e); }
    res.json({ ok: true, ...tavernLib.serialize(store, req.user) });
  } catch (e) {
    console.error('tavern log toss failed', e);
    res.status(500).json({ error: 'That log rolled off the fire — try again.' });
  }
});

/* ---------------- arcade ---------------- */
/* The Howl Wheel: one free spin per member per server day. The draw is
 * server-authoritative; the segment index lets the client wheel land
 * its pointer on the exact prize drawn. Blood Moon Nights double the
 * jackpot odds automatically. */
app.post('/api/arcade/spin', requireAuth, (req, res) => {
  const today = dayKey();
  if (req.user.lastSpinDate === today) return res.status(400).json({ error: 'Already spun today — come back tomorrow.' });
  req.user.lastSpinDate = today;
  bumpWeeklyQuest(req.user, 'wheelSpins');
  const welcomeOut = bumpWelcomeChain(req.user, 'wheelSpins');
  const bloodMoon = autopilot.isBloodMoon();
  const { amount, segment } = game.drawSpin(bloodMoon);
  if (amount > 0) game.awardCoins(store, req.user, amount, 'arcade:spin');
  if (amount >= game.WHEEL_JACKPOT) req.user.stats.wheelJackpots = (req.user.stats.wheelJackpots || 0) + 1;
  if (bloodMoon) req.user.stats.bloodMoonSpins = (req.user.stats.bloodMoonSpins || 0) + 1;
  game.addPoints(req.user, 1);
  const newBadges = game.checkBadges(req.user);
  if (welcomeOut) newBadges.push(...welcomeOut.badges.filter((b) => !newBadges.some((x) => x.id === b.id)));
  store.save();
  res.json({ ok: true, amount, segment, coins: req.user.coins, newBadges, bloodMoon });
});

/* ---------------- coinflip (chat + arcade share this) ----------------
 * Stake 5–50 coins, win returns 1.9× the stake (a small house edge
 * keeps the shop prices meaningful). Caps: 10 staked flips a day and
 * 200 coins wagered a day, so nobody can farm or torch a balance. */
const COINFLIP_MIN_STAKE = 5;
const COINFLIP_MAX_STAKE = 50;
const COINFLIP_DAILY_FLIPS = 10;
const COINFLIP_DAILY_WAGER = 200;
function doCoinflip(user, call, stake) {
  game.ensureUserShape(user);
  if (stake > 0) {
    if (!call) return { error: 'Call heads or tails when you stake coins.' };
    if (!Number.isInteger(stake) || stake < COINFLIP_MIN_STAKE || stake > COINFLIP_MAX_STAKE) {
      return { error: 'Stake must be ' + COINFLIP_MIN_STAKE + '–' + COINFLIP_MAX_STAKE + ' Howl Coins.' };
    }
    if (user.coins < stake) return { error: 'Not enough Howl Coins — you have ' + user.coins + '🪙.' };
    const today = dayKey();
    if (!user.coinflipDay || user.coinflipDay.date !== today) {
      user.coinflipDay = { date: today, count: 0, wagered: 0 };
    }
    if (user.coinflipDay.count >= COINFLIP_DAILY_FLIPS) {
      return { error: 'That is ' + COINFLIP_DAILY_FLIPS + ' staked flips today — the moon coin rests until tomorrow.' };
    }
    if (user.coinflipDay.wagered + stake > COINFLIP_DAILY_WAGER) {
      return { error: 'Daily wager cap is ' + COINFLIP_DAILY_WAGER + '🪙 — you have wagered ' + user.coinflipDay.wagered + '🪙 today.' };
    }
    user.coinflipDay.count += 1;
    user.coinflipDay.wagered += stake;
    game.awardCoins(store, user, -stake, 'coinflip:stake');
    user.stats.coinflips = (user.stats.coinflips || 0) + 1;
    user.stats.coinflipWagered = (user.stats.coinflipWagered || 0) + stake;
  }
  const result = diceLib.flipCoin();
  const won = call ? result === call : null;
  let payout = 0;
  if (stake > 0 && won) {
    payout = Math.floor(stake * 1.9);
    game.awardCoins(store, user, payout, 'coinflip:payout');
    user.stats.coinflipWins = (user.stats.coinflipWins || 0) + 1;
  }
  const newBadges = game.checkBadges(user);
  return { result, call, stake, won, payout, coins: user.coins, newBadges };
}
app.post('/api/arcade/coinflip', requireAuth, (req, res) => {
  const call = ['heads', 'tails'].includes(req.body.call) ? req.body.call : null;
  const stake = Number.isInteger(req.body.stake) ? req.body.stake : 0;
  if (stake > 0 && !call) return res.status(400).json({ error: 'Call heads or tails when you stake coins.' });
  const out = doCoinflip(req.user, call, stake);
  if (out.error) return res.status(400).json({ error: out.error });
  store.save();
  res.json({ ok: true, ...out });
});

app.post('/api/arcade/sprint', requireAuth, (req, res) => {
  const ms = req.body.ms;
  if (!Number.isInteger(ms) || ms < 120 || ms > 120000) {
    return res.status(400).json({ error: 'Implausible sprint time.' });
  }
  let best = false;
  if (!req.user.sprintBest || ms < req.user.sprintBest) {
    req.user.sprintBest = ms;
    best = true;
  }
  game.addPoints(req.user, 1);
  store.save();
  res.json({ ok: true, ms, personalBest: req.user.sprintBest, isBest: best });
});

app.get('/api/arcade/leaderboard', optionalAuth, (req, res) => {
  const fastest = db.users
    .filter((u) => !u.banned && u.sprintBest)
    .sort((a, b) => a.sprintBest - b.sprintBest)
    .slice(0, 10)
    .map((u) => ({ user: publicUser(u, req.user), ms: u.sprintBest }));
  res.json({ fastest });
});

/* ---------------- Games & Economy (v1.11.0) ----------------
 * Arcade games + Auction House. All outcomes server-resolved, all coin
 * movement through the ledger, daily caps on every gambling surface. */
app.get('/api/games', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json(serializeGames(viewer));
});

app.post('/api/games/lottery/buy', requireAuth, (req, res) => {
  ensureLottery();
  const round = ensureGamesState().lottery;
  if (round.drawn || Date.now() >= round.drawAt) {
    return res.status(400).json({ error: 'Ticket sales are closed — the draw is in. Fresh tickets Monday!' });
  }
  const count = req.body && req.body.count;
  if (!Number.isInteger(count) || count < 1 || count > gamesLib.LOTTERY_MAX_TICKETS) {
    return res.status(400).json({ error: 'Buy 1–' + gamesLib.LOTTERY_MAX_TICKETS + ' tickets at a time.' });
  }
  const mine = round.tickets[req.user.id] || 0;
  if (mine + count > gamesLib.LOTTERY_MAX_TICKETS) {
    return res.status(400).json({
      error: 'Lottery cap is ' + gamesLib.LOTTERY_MAX_TICKETS + ' tickets per wolf per week — you hold ' + mine + '.',
    });
  }
  const cost = count * gamesLib.LOTTERY_TICKET_PRICE;
  if (req.user.coins < cost) {
    return res.status(400).json({ error: 'Not enough Howl Coins — ' + count + ' ticket(s) cost ' + cost + '🪙 and you have ' + req.user.coins + '🪙.' });
  }
  game.awardCoins(store, req.user, -cost, 'lottery:tickets');
  round.tickets[req.user.id] = mine + count;
  req.user.stats.lotteryTickets = (req.user.stats.lotteryTickets || 0) + count;
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.status(201).json({
    ok: true, myTickets: round.tickets[req.user.id], pot: gamesLib.lotteryPot(round),
    coins: req.user.coins, newBadges, games: serializeGames(req.user),
  });
});

app.post('/api/games/slots/spin', requireAuth, (req, res) => {
  const stake = req.body && req.body.stake;
  if (!Number.isInteger(stake) || stake < gamesLib.SLOT_MIN_STAKE || stake > gamesLib.SLOT_MAX_STAKE) {
    return res.status(400).json({
      error: 'Stake must be a whole number between ' + gamesLib.SLOT_MIN_STAKE + ' and ' + gamesLib.SLOT_MAX_STAKE + ' coins.',
    });
  }
  if (req.user.coins < stake) return res.status(400).json({ error: 'Not enough Howl Coins — you have ' + req.user.coins + '🪙.' });
  const today = dayKey();
  if (!req.user.slotsDay || req.user.slotsDay.date !== today) {
    req.user.slotsDay = { date: today, count: 0, wagered: 0 };
  }
  if (req.user.slotsDay.count >= gamesLib.SLOT_DAILY_SPINS) {
    return res.status(429).json({ error: 'That is ' + gamesLib.SLOT_DAILY_SPINS + ' spins today — the machine rests until tomorrow. 🎰' });
  }
  if (req.user.slotsDay.wagered + stake > gamesLib.SLOT_DAILY_WAGER) {
    return res.status(429).json({
      error: 'Daily slots wager cap is ' + gamesLib.SLOT_DAILY_WAGER + '🪙 — you have wagered ' + req.user.slotsDay.wagered + '🪙 today.',
    });
  }
  req.user.slotsDay.count += 1;
  req.user.slotsDay.wagered += stake;
  game.awardCoins(store, req.user, -stake, 'slots:stake');
  const out = gamesLib.resolveSlots(stake);
  if (out.payout > 0) game.awardCoins(store, req.user, out.payout, 'slots:payout');
  req.user.stats.slotsSpins = (req.user.stats.slotsSpins || 0) + 1;
  if (out.kind === 'triple' || out.kind === 'jackpot') {
    req.user.stats.slotsTriples = (req.user.stats.slotsTriples || 0) + 1;
  }
  if (out.kind === 'jackpot') req.user.stats.slotsJackpots = (req.user.stats.slotsJackpots || 0) + 1;
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({
    ok: true, reels: out.reels,
    reelIcons: out.reels.map((id) => gamesLib.slotSymbol(id).icon),
    kind: out.kind, multiplier: out.multiplier, stake, payout: out.payout,
    coins: req.user.coins, newBadges,
    spinsLeftToday: gamesLib.SLOT_DAILY_SPINS - req.user.slotsDay.count,
  });
});

/** Scratch one card: free daily first, then a shop card from the stash. */
function doScratch(user) {
  const today = dayKey();
  if (!user.scratchDay || user.scratchDay.date !== today) {
    user.scratchDay = { date: today, used: 0, freeUsed: false };
  }
  if (user.scratchDay.used >= gamesLib.SCRATCH_DAILY_CAP) {
    return { error: 'That is ' + gamesLib.SCRATCH_DAILY_CAP + ' scratches today — the moon deals fresh cards tomorrow. 🎫' };
  }
  const shop = shopLib.ensureShopState(user);
  let source = null;
  if (!user.scratchDay.freeUsed) {
    user.scratchDay.freeUsed = true;
    source = 'free';
  } else if ((shop.inventory[gamesLib.SCRATCH_ITEM_ID] || 0) > 0) {
    shop.inventory[gamesLib.SCRATCH_ITEM_ID] -= 1;
    if (shop.inventory[gamesLib.SCRATCH_ITEM_ID] <= 0) delete shop.inventory[gamesLib.SCRATCH_ITEM_ID];
    source = 'stash';
  } else {
    return { error: 'No scratch cards left — your free card is used. Extra Moon Scratch Cards are 10🪙 in the Pack Shop. 🎫' };
  }
  user.scratchDay.used += 1;
  const out = gamesLib.drawScratch();
  if (out.amount > 0) game.awardCoins(store, user, out.amount, 'scratch:prize');
  user.stats.scratches = (user.stats.scratches || 0) + 1;
  if (out.amount > 0) user.stats.scratchWins = (user.stats.scratchWins || 0) + 1;
  if (out.amount >= 75) user.stats.scratchBigWins = (user.stats.scratchBigWins || 0) + 1;
  const newBadges = game.checkBadges(user);
  return { ok: true, amount: out.amount, symbols: out.symbols, source, coins: user.coins, newBadges };
}
app.post('/api/games/scratch', requireAuth, (req, res) => {
  const out = doScratch(req.user);
  if (out.error) return res.status(400).json({ error: out.error });
  store.save();
  res.json({ ...out, games: serializeGames(req.user) });
});

app.post('/api/games/race/run', requireAuth, (req, res) => {
  const me = req.user;
  const stake = req.body && Number.isInteger(req.body.stake) ? req.body.stake : 0;
  const betOnId = req.body && typeof req.body.betOnId === 'string' ? req.body.betOnId : null;
  if (stake !== 0 && (stake < gamesLib.RACE_MIN_STAKE || stake > gamesLib.RACE_MAX_STAKE)) {
    return res.status(400).json({
      error: 'Bet must be 0 (just race) or ' + gamesLib.RACE_MIN_STAKE + '–' + gamesLib.RACE_MAX_STAKE + ' coins.',
    });
  }
  const field = gamesLib.raceField(db.users);
  if (!field.some((r) => r.ownerId === me.id) && stake === 0) {
    return res.status(400).json({ error: 'Adopt a Pack Companion in 🐾 Pets to enter a racer — or place a bet on a racer.' });
  }
  let betRacer = null;
  if (stake > 0) {
    betRacer = field.find((r) => r.id === betOnId) || null;
    if (!betRacer) return res.status(400).json({ error: 'Pick a racer from the field to bet on.' });
    if (me.coins < stake) return res.status(400).json({ error: 'Not enough Howl Coins — you have ' + me.coins + '🪙.' });
  }
  const cdLeft = me.lastRaceAt ? gamesLib.RACE_COOLDOWN_MS - (Date.now() - me.lastRaceAt) : 0;
  if (cdLeft > 0) {
    return res.status(429).json({
      error: 'The track is being raked — next race in ' + Math.ceil(cdLeft / 60000) + ' min.',
      cooldownMs: cdLeft,
    });
  }
  const today = dayKey();
  if (!me.raceDay || me.raceDay.date !== today) me.raceDay = { date: today, count: 0, wagered: 0 };
  if (stake > 0) {
    if (me.raceDay.count >= gamesLib.RACE_DAILY_BETS) {
      return res.status(429).json({ error: 'That is ' + gamesLib.RACE_DAILY_BETS + ' staked races today — the bookie rests until tomorrow.' });
    }
    if (me.raceDay.wagered + stake > gamesLib.RACE_DAILY_WAGER) {
      return res.status(429).json({
        error: 'Daily race wager cap is ' + gamesLib.RACE_DAILY_WAGER + '🪙 — you have wagered ' + me.raceDay.wagered + '🪙 today.',
      });
    }
    me.raceDay.count += 1;
    me.raceDay.wagered += stake;
    game.awardCoins(store, me, -stake, 'race:stake');
  }
  me.lastRaceAt = Date.now();
  const results = gamesLib.runRace(field);
  const winner = results[0];
  let payout = 0;
  const betWon = !!(betRacer && winner.id === betRacer.id);
  if (betWon) {
    payout = Math.floor(stake * betRacer.multiplier);
    game.awardCoins(store, me, payout, 'race:payout');
    me.stats.raceBetsWon = (me.stats.raceBetsWon || 0) + 1;
  }
  me.stats.racesRun = (me.stats.racesRun || 0) + 1;
  /* Companion XP: winner's pet shines, every entered pet gets a trot. */
  for (const r of results) {
    if (!r.ownerId) continue;
    const owner = findUser(r.ownerId);
    if (!owner || !owner.pet) continue;
    owner.pet.xp = (owner.pet.xp || 0) + (r.place === 1 ? 8 : 2);
    if (r.place === 1) {
      owner.stats.racesWon = (owner.stats.racesWon || 0) + 1;
      game.checkBadges(owner);
      if (owner.id !== me.id) {
        notifyUser(owner.id, 'race',
          '🏁 Your companion ' + r.petName + ' won a pet race in the Arcade! +8 XP.', me.id, null);
      }
    }
  }
  const newBadges = game.checkBadges(me);
  const g = ensureGamesState();
  const record = {
    id: uid('race_'), at: Date.now(), startedBy: me.id,
    results: results.map((r) => ({
      id: r.id, ownerId: r.ownerId, ownerName: r.ownerName, petName: r.petName,
      emoji: r.emoji, level: r.level, rarity: r.rarity, place: r.place, score: r.score,
    })),
    winnerId: winner.id,
  };
  g.races.push(record);
  if (g.races.length > 20) g.races.splice(0, g.races.length - 20);
  store.save();
  res.json({
    ok: true, results: record.results, winnerId: winner.id,
    stake, betOnId, betWon, payout, coins: me.coins, newBadges,
    games: serializeGames(me),
  });
});

app.post('/api/games/treasure/claim', requireAuth, (req, res) => {
  ensureTreasure();
  const t = ensureGamesState().treasure;
  if (t.claimedBy) {
    const winner = findUser(t.claimedBy);
    return res.status(400).json({
      error: 'Too late — ' + (winner ? winner.displayName : 'another wolf') +
        ' already claimed today\'s chest. A fresh one hides tomorrow! 🧰',
    });
  }
  const spotId = req.body && req.body.spotId;
  if (spotId !== t.spotId) {
    return res.status(400).json({ error: 'No chest here — follow the bot\'s hint in The Lobby. 🔍' });
  }
  t.claimedBy = req.user.id; // mark first: one winner, ever, per day
  t.claimedAt = Date.now();
  game.awardCoins(store, req.user, t.prize, 'treasure:prize');
  req.user.stats.treasuresFound = (req.user.stats.treasuresFound || 0) + 1;
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({
    ok: true, prize: t.prize, coins: req.user.coins, newBadges,
    games: serializeGames(req.user),
  });
});

/* ---------------- Auction House (v1.11.0) ---------------- */
app.get('/api/auctions', optionalAuth, (req, res) => {
  settleAuctions();
  const viewer = req.user && !req.user.banned ? req.user : null;
  const g = ensureGamesState();
  const active = g.auctions.filter((a) => a.status === 'active')
    .sort((a, b) => a.endsAt - b.endsAt)
    .map((a) => serializeAuction(a, viewer));
  const recent = g.auctions.filter((a) => a.status !== 'active')
    .slice(-10).reverse()
    .map((a) => serializeAuction(a, viewer));
  let myListable = [];
  if (viewer) {
    const shop = shopLib.ensureShopState(viewer);
    myListable = shop.owned
      .map((id) => shopLib.itemById(id))
      .filter(Boolean)
      .map((it) => ({ id: it.id, icon: it.icon, name: it.name, price: it.price }));
  }
  res.json({
    auctions: active, recent, myListable,
    durations: gamesLib.AUCTION_DURATIONS,
    minStart: gamesLib.AUCTION_MIN_START, maxStart: gamesLib.AUCTION_MAX_START,
    maxBid: gamesLib.AUCTION_MAX_BID, feeRate: gamesLib.AUCTION_FEE_RATE,
    coins: viewer ? viewer.coins : null,
  });
});

app.post('/api/auctions', requireAuth, (req, res) => {
  settleAuctions();
  const seller = req.user;
  const item = shopLib.itemById(req.body && req.body.itemId);
  if (!item || item.kind !== 'unlock') {
    return res.status(400).json({ error: 'Only owned shop unlocks (glows, frames, banners, auras, custom title) can be auctioned.' });
  }
  const shop = shopLib.ensureShopState(seller);
  if (!shop.owned.includes(item.id)) {
    return res.status(400).json({ error: 'You do not own ' + item.name + ' — nothing to auction.' });
  }
  const startingBid = req.body && req.body.startingBid;
  if (!Number.isInteger(startingBid) ||
      startingBid < gamesLib.AUCTION_MIN_START || startingBid > gamesLib.AUCTION_MAX_START) {
    return res.status(400).json({
      error: 'Starting bid must be a whole number between ' + gamesLib.AUCTION_MIN_START +
        ' and ' + gamesLib.AUCTION_MAX_START + ' coins.',
    });
  }
  const hours = req.body && req.body.hours;
  if (!gamesLib.AUCTION_DURATIONS.some((d) => d.hours === hours)) {
    return res.status(400).json({ error: 'Pick a duration: 6 hours, 24 hours or 3 days.' });
  }
  /* Escrow the item: out of owned, unequipped, title cleared. It comes
   * back only if the auction ends unsold or is cancelled bid-free. */
  shop.owned = shop.owned.filter((id) => id !== item.id);
  for (const slot of shopLib.SLOTS) {
    if (shop.equipped[slot] === item.id) shop.equipped[slot] = null;
  }
  if (item.id === 'custom-title') shop.title = '';
  const auction = {
    id: uid('auc_'), itemId: item.id, sellerId: seller.id,
    startingBid, highBid: 0, highBidderId: null, bids: 0,
    createdAt: Date.now(), endsAt: Date.now() + hours * 3600 * 1000,
    status: 'active', announced: false,
  };
  ensureGamesState().auctions.push(auction);
  if (startingBid >= gamesLib.AUCTION_NOTABLE && automodSettings().auctionBot) {
    auction.announced = true;
    const lobby = lobbyChannel();
    if (lobby) {
      botSay(lobby, '🔨 AUCTION HOUSE — @' + seller.username + ' listed ' + item.icon + ' ' +
        item.name + ' starting at ' + startingBid + '🪙! Bid in the 🔨 Auction House before the hammer falls. 🐺');
      db.botStats.auctionPosts = (db.botStats.auctionPosts || 0) + 1;
    }
  }
  store.save();
  res.status(201).json({ ok: true, auction: serializeAuction(auction, seller) });
});

app.post('/api/auctions/:id/bid', requireAuth, (req, res) => {
  settleAuctions();
  const g = ensureGamesState();
  const auction = g.auctions.find((a) => a.id === req.params.id);
  if (!auction || auction.status !== 'active') {
    return res.status(404).json({ error: 'That auction is not running anymore.' });
  }
  if (auction.sellerId === req.user.id) {
    return res.status(400).json({ error: 'No bidding on your own auction, sneaky wolf. 🐺' });
  }
  if (auction.highBidderId === req.user.id) {
    return res.status(400).json({ error: 'You already hold the high bid.' });
  }
  const shop = shopLib.ensureShopState(req.user);
  if (shop.owned.includes(auction.itemId)) {
    const item = shopLib.itemById(auction.itemId);
    return res.status(400).json({ error: 'You already own ' + (item ? item.name : 'that item') + '.' });
  }
  const amount = req.body && req.body.amount;
  const minNext = gamesLib.auctionMinNextBid(auction);
  if (!Number.isInteger(amount) || amount < minNext || amount > gamesLib.AUCTION_MAX_BID) {
    return res.status(400).json({
      error: 'Bid must be a whole number of at least ' + minNext + '🪙 (max ' + gamesLib.AUCTION_MAX_BID + '🪙).',
    });
  }
  if (req.user.coins < amount) {
    return res.status(400).json({ error: 'Not enough Howl Coins — bids escrow immediately and you have ' + req.user.coins + '🪙.' });
  }
  /* Refund the outbid wolf, escrow the new bid. */
  if (auction.highBidderId && auction.highBid > 0) {
    const prev = findUser(auction.highBidderId);
    if (prev && prev.role !== 'bot') {
      game.awardCoins(store, prev, auction.highBid, 'auction:refund:' + auction.itemId);
      const item = shopLib.itemById(auction.itemId);
      notifyUser(prev.id, 'auction',
        '🔨 You were outbid on ' + (item ? item.icon + ' ' + item.name : auction.itemId) +
        ' — your ' + auction.highBid + '🪙 escrow is refunded.', req.user.id, null);
    }
  }
  game.awardCoins(store, req.user, -amount, 'auction:escrow:' + auction.itemId);
  auction.highBid = amount;
  auction.highBidderId = req.user.id;
  auction.bids = (auction.bids || 0) + 1;
  /* Anti-snipe: a late bid extends the hammer by 5 minutes. */
  if (auction.endsAt - Date.now() < gamesLib.AUCTION_ANTI_SNIPE_MS) {
    auction.endsAt = Date.now() + gamesLib.AUCTION_ANTI_SNIPE_MS;
  }
  const seller = findUser(auction.sellerId);
  if (seller) {
    const item = shopLib.itemById(auction.itemId);
    notifyUser(seller.id, 'auction',
      '🔨 New bid on your ' + (item ? item.name : auction.itemId) + ': ' + amount + '🪙 from ' +
      req.user.displayName + '.', req.user.id, null);
  }
  store.save();
  res.json({ ok: true, auction: serializeAuction(auction, req.user), coins: req.user.coins });
});

app.post('/api/auctions/:id/cancel', requireAuth, (req, res) => {
  settleAuctions();
  const g = ensureGamesState();
  const auction = g.auctions.find((a) => a.id === req.params.id);
  if (!auction || auction.status !== 'active') {
    return res.status(404).json({ error: 'That auction is not running anymore.' });
  }
  if (auction.sellerId !== req.user.id) {
    return res.status(403).json({ error: 'Only the seller can cancel this auction.' });
  }
  if (auction.highBidderId) {
    return res.status(400).json({ error: 'Bids are in — this auction runs to the hammer now. 🔨' });
  }
  auction.status = 'cancelled';
  auction.settledAt = Date.now();
  const shop = shopLib.ensureShopState(req.user);
  if (!shop.owned.includes(auction.itemId)) shop.owned.push(auction.itemId);
  store.save();
  res.json({ ok: true, auction: serializeAuction(auction, req.user) });
});

/* ---------------- pack leaderboard & members ---------------- */
app.get('/api/leaderboard', optionalAuth, (req, res) => {
  const wk = weekKey();
  const top = db.users
    .filter((u) => !u.banned && u.role !== 'bot')
    .map((u) => ({ user: publicUser(u, req.user), weeklyPoints: u.weekly && u.weekly.key === wk ? u.weekly.points : 0, points: u.points }))
    .sort((a, b) => b.weeklyPoints - a.weeklyPoints || b.points - a.points)
    .slice(0, 20);
  res.json({ weekKey: wk, top });
});

/* Pack Leaderboards (v1.9.0): every board in one call — weekly points,
 * coin hoards, quest claims, duel wins, login streaks, trivia wins.
 * All derived live from member records; nothing to maintain by hand. */
app.get('/api/leaderboards', optionalAuth, (req, res) => {
  const wk = weekKey();
  const viewer = req.user && !req.user.banned ? req.user : null;
  const pack = db.users.filter((u) => !u.banned && u.role !== 'bot');
  const board = (valueFn, limit) => pack
    .map((u) => ({ user: publicUser(u, viewer), value: valueFn(u) }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit || 10);
  res.json({
    weekKey: wk,
    boards: {
      weeklyPoints: board((u) => (u.weekly && u.weekly.key === wk ? u.weekly.points : 0)),
      coins: board((u) => u.coins || 0),
      questClaims: board((u) => (u.stats.questClaims || 0) + (u.stats.weeklyQuestClaims || 0)),
      duelWins: board((u) => u.stats.duelsWon || 0),
      streaks: board((u) => (u.streak ? u.streak.best : 0)),
      triviaWins: board((u) => u.stats.triviaWins || 0),
    },
    clipOfWeek: clipOfWeekState(viewer),
    moon: autopilot.moonState(),
  });
});

/* Clip of the Week voting: toggle a vote on a Clips & Videos post.
 * The winner crowns itself on Monday — see ensureClipOfWeek. */
app.post('/api/clips/:id/vote', requireAuth, (req, res) => {
  const post = findPost(req.params.id);
  const clips = clipsChannel();
  if (!post || !clips || post.channelId !== clips.id) {
    return res.status(404).json({ error: 'Clip not found.' });
  }
  if (!Array.isArray(post.clipVotes)) post.clipVotes = [];
  const i = post.clipVotes.indexOf(req.user.id);
  if (i >= 0) post.clipVotes.splice(i, 1);
  else post.clipVotes.push(req.user.id);
  store.save();
  res.json({ ok: true, clipVotes: post.clipVotes.length, clipVoted: i < 0 });
});

app.get('/api/members', optionalAuth, (req, res) => {
  const members = db.users
    .filter((u) => !u.banned && u.role !== 'bot')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((u) => ({ ...publicUser(u, req.user), online: onlineCounts.has(u.id) }));
  /* The bot never connects, so it is never in the online count. */
  res.json({ members, onlineCount: onlineCounts.size });
});

/* Global search: members, posts and channels in one call. */
app.get('/api/search', optionalAuth, (req, res) => {
  const q = cleanText(req.query.q, 60).toLowerCase();
  if (q.length < 2) return res.status(400).json({ error: 'Search needs at least 2 characters.' });
  const viewer = req.user && !req.user.banned ? req.user : null;
  const posts = db.posts
    .filter((p) => !isHiddenAuthor(p.authorId, viewer) && (p.text || '').toLowerCase().includes(q))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 10)
    .map((p) => {
      const s = serializePost(p, viewer);
      const ch = findChannel(p.channelId);
      s.channelName = ch ? ch.name : '';
      return s;
    });
  const members = db.users
    .filter((u) => !u.banned && u.role !== 'bot' && (u.username.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q)))
    .slice(0, 8)
    .map((u) => publicUser(u, viewer));
  const channels = db.channels
    .filter((c) => canSeeChannel(c, viewer) && c.name.toLowerCase().includes(q))
    .sort((a, b) => a.order - b.order);
  res.json({ posts, members, channels });
});

app.get('/api/users/:id', optionalAuth, (req, res) => {
  const u = findUser(req.params.id);
  if (!u || u.banned) return res.status(404).json({ error: 'Member not found.' });
  const profile = publicUser(u, req.user);
  profile.stats = {
    posts: u.stats.posts, comments: u.stats.comments, chats: u.stats.chats, giftsSent: u.stats.giftsSent,
    kudosReceived: u.stats.kudosReceived || 0, kudosGiven: u.stats.kudosGiven || 0,
  };
  profile.badges = u.badges;
  profile.streak = u.streak ? u.streak.count : 0;
  profile.howls = u.howls ? u.howls.total : 0;
  res.json({ user: profile });
});

/* ---------------- kudos ---------------- */
app.post('/api/users/:id/kudos', requireAuth, (req, res) => {
  const target = findUser(req.params.id);
  if (!target || target.banned) return res.status(404).json({ error: 'Member not found.' });
  if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot give yourself kudos.' });
  if (dmBlockedEitherWay(req.user.id, target.id)) {
    return res.status(403).json({ error: 'Kudos are blocked between you two.' });
  }
  const wk = weekKey();
  if (req.user.kudosWeek.key !== wk) req.user.kudosWeek = { key: wk, count: 0 };
  if (req.user.kudosWeek.count >= game.KUDOS_WEEKLY_LIMIT) {
    return res.status(400).json({ error: 'You are out of kudos this week (3 per week).' });
  }
  req.user.kudosWeek.count += 1;
  req.user.stats.kudosGiven += 1;
  bumpPackQuest(req.user, 'kudos');
  target.stats.kudosReceived += 1;
  const myBadges = game.checkBadges(req.user);
  const theirBadges = game.checkBadges(target);
  store.save();
  notifyUser(target.id, 'kudos', req.user.displayName + ' gave you kudos 🌟', req.user.id, null);
  res.status(201).json({
    ok: true, targetKudos: target.stats.kudosReceived,
    kudosLeft: game.kudosLeft(req.user), newBadges: myBadges, targetNewBadges: theirBadges,
  });
});

/* ---------------- Looking for Squad ---------------- */
app.get('/api/lfg', optionalAuth, (req, res) => {
  const now = Date.now();
  const viewer = req.user && !req.user.banned ? req.user : null;
  const list = db.lfg
    .filter((l) => l.expiresAt > now && !isHiddenAuthor(l.authorId, viewer))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((l) => ({ ...l, author: publicUser(findUser(l.authorId), viewer) }));
  res.json({ lfg: list });
});

app.post('/api/lfg', requireAuth, (req, res) => {
  const gameName = cleanText(req.body.game, 60);
  let text = cleanText(req.body.text, 300);
  if (!gameName || !text) return res.status(400).json({ error: 'Name the game and what you need.' });
  if (db.settings.profanityMask) text = maskProfanity(text);
  const now = Date.now();
  const entry = {
    id: uid('lfg_'), authorId: req.user.id, game: gameName, text,
    createdAt: now, expiresAt: now + 24 * 3600 * 1000, filled: false,
  };
  db.lfg.push(entry);
  req.user.stats.lfgPosts += 1;
  const { badges } = reward(store, req.user, { coins: 3, points: 5, reason: 'lfg' });
  store.save();
  res.status(201).json({ lfg: { ...entry, author: publicUser(req.user, req.user) }, newBadges: badges });
});

app.post('/api/lfg/:id/filled', requireAuth, (req, res) => {
  const entry = db.lfg.find((l) => l.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Post not found.' });
  if (entry.authorId !== req.user.id && req.user.role !== 'founder') {
    return res.status(403).json({ error: 'Not your squad post.' });
  }
  entry.filled = true;
  store.save();
  res.json({ ok: true });
});

/* ---------------- reports & blocks ---------------- */
app.post('/api/reports', requireAuth, (req, res) => {
  const targetType = req.body.targetType;
  if (!['post', 'comment', 'user', 'message'].includes(targetType)) {
    return res.status(400).json({ error: 'Unknown report target.' });
  }
  const report = {
    id: uid('rep_'), reporterId: req.user.id, targetType,
    targetId: cleanText(req.body.targetId, 60), reason: cleanText(req.body.reason, 300),
    status: 'open', createdAt: Date.now(),
  };
  if (!report.targetId) return res.status(400).json({ error: 'Missing target.' });
  db.reports.push(report);
  store.save();
  securityLog('report', req.user.username + ' reported ' + targetType + ' ' + report.targetId);
  res.status(201).json({ ok: true, report });
});

app.get('/api/blocks', requireAuth, (req, res) => {
  const list = db.blocks.filter((b) => b.userId === req.user.id)
    .map((b) => ({ user: publicUser(findUser(b.blockedId), req.user) }));
  res.json({ blocks: list });
});

app.post('/api/blocks', requireAuth, (req, res) => {
  const target = findUser(req.body.userId);
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot block yourself.' });
  if (!db.blocks.some((b) => b.userId === req.user.id && b.blockedId === target.id)) {
    db.blocks.push({ userId: req.user.id, blockedId: target.id });
    store.save();
  }
  res.json({ ok: true });
});

app.delete('/api/blocks/:userId', requireAuth, (req, res) => {
  db.blocks = db.blocks.filter((b) => !(b.userId === req.user.id && b.blockedId === req.params.userId));
  store.save();
  res.json({ ok: true });
});

/* ---------------- direct messages ---------------- */
app.get('/api/dms', requireAuth, (req, res) => {
  const me = req.user;
  const byPartner = new Map();
  for (const d of db.dms) {
    if (d.fromId !== me.id && d.toId !== me.id) continue;
    const partnerId = d.fromId === me.id ? d.toId : d.fromId;
    if (!byPartner.has(partnerId)) byPartner.set(partnerId, { last: null, unread: 0 });
    const entry = byPartner.get(partnerId);
    if (!entry.last || d.createdAt > entry.last.createdAt) entry.last = d;
    if (d.toId === me.id && !d.read) entry.unread += 1;
  }
  const conversations = [...byPartner.entries()]
    .map(([partnerId, e]) => ({
      user: publicUser(findUser(partnerId), me),
      last: e.last ? { text: e.last.text, createdAt: e.last.createdAt, mine: e.last.fromId === me.id } : null,
      unread: e.unread,
    }))
    .filter((c) => c.user)
    .sort((a, b) => (b.last ? b.last.createdAt : 0) - (a.last ? a.last.createdAt : 0));
  res.json({ conversations, unread: dmUnreadCount(me) });
});

app.get('/api/dms/:userId', requireAuth, (req, res) => {
  const partner = findUser(req.params.userId);
  if (!partner || partner.banned) return res.status(404).json({ error: 'Member not found.' });
  let changed = false;
  const messages = db.dms
    .filter((d) => (d.fromId === req.user.id && d.toId === partner.id) || (d.fromId === partner.id && d.toId === req.user.id))
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((d) => {
      if (d.toId === req.user.id && !d.read) { d.read = true; changed = true; }
      return { id: d.id, text: d.text, createdAt: d.createdAt, mine: d.fromId === req.user.id };
    });
  if (changed) store.save();
  res.json({ user: publicUser(partner, req.user), messages });
});

app.post('/api/dms/:userId', requireAuth, (req, res) => {
  const partner = findUser(req.params.userId);
  if (!partner || partner.banned) return res.status(404).json({ error: 'Member not found.' });
  if (partner.id === req.user.id) return res.status(400).json({ error: 'You cannot DM yourself.' });
  if (dmBlockedEitherWay(req.user.id, partner.id)) {
    return res.status(403).json({ error: 'Messaging is blocked between you two.' });
  }
  let text = cleanText(req.body.text, 1000);
  if (!text) return res.status(400).json({ error: 'Message is empty.' });
  if (db.settings.profanityMask) text = maskProfanity(text);
  const dm = { id: uid('dm_'), fromId: req.user.id, toId: partner.id, text, createdAt: Date.now(), read: false };
  db.dms.push(dm);
  if (db.dms.length > 10000) db.dms.splice(0, db.dms.length - 10000);
  store.save();
  io.to('user:' + partner.id).emit('dm:new', {
    from: publicUser(req.user, partner),
    message: { id: dm.id, text: dm.text, createdAt: dm.createdAt, mine: false },
  });
  notifyUser(partner.id, 'dm', req.user.displayName + ' sent you a message: "' + text.slice(0, 80) + '"', req.user.id, req.user.id);
  res.status(201).json({ message: { id: dm.id, text: dm.text, createdAt: dm.createdAt, mine: true } });
});

/* ---------------- the Pack Howl ---------------- */
app.get('/api/howl', optionalAuth, (req, res) => {
  const today = dayKey();
  res.json({
    total: db.howl.total,
    today: db.howl.daily.date === today ? db.howl.daily.count : 0,
    mine: req.user && !req.user.banned
      ? { total: req.user.howls.total, streak: req.user.howls.streak }
      : null,
  });
});

/* ---------------- clip battles ---------------- */
app.get('/api/battles', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const battles = db.battles.slice().sort((a, b) => b.createdAt - a.createdAt).map((b) => serializeBattle(b, viewer));
  res.json({ battles });
});

app.post('/api/battles', requireAuth, requireFounder, (req, res) => {
  const a = findPost(req.body.postAId);
  const b = findPost(req.body.postBId);
  if (!a || !b) return res.status(404).json({ error: 'Both clips must exist.' });
  if (a.id === b.id) return res.status(400).json({ error: 'A clip cannot battle itself.' });
  const clipsChannel = db.channels.find((c) => c.name === 'Clips & Videos');
  if (!clipsChannel || a.channelId !== clipsChannel.id || b.channelId !== clipsChannel.id) {
    return res.status(400).json({ error: 'Battles use clips from Clips & Videos.' });
  }
  if (db.battles.some((x) => x.status === 'open')) {
    return res.status(400).json({ error: 'A battle is already open — close it first.' });
  }
  let prize = Number.isInteger(req.body.prize) ? req.body.prize : 25;
  prize = Math.max(0, Math.min(500, prize));
  const battle = {
    id: uid('btl_'), round: db.battles.length + 1, postAId: a.id, postBId: b.id,
    votes: {}, status: 'open', winnerPostId: null, prize,
    createdBy: req.user.id, createdAt: Date.now(), closedAt: null,
  };
  db.battles.push(battle);
  store.save();
  securityLog('battle_create', 'round ' + battle.round);
  res.status(201).json({ battle: serializeBattle(battle, req.user) });
});

app.post('/api/battles/:id/vote', requireAuth, (req, res) => {
  const battle = db.battles.find((x) => x.id === req.params.id);
  if (!battle) return res.status(404).json({ error: 'Battle not found.' });
  if (battle.status !== 'open') return res.status(400).json({ error: 'This battle is closed.' });
  const pick = req.body.postId;
  if (pick !== battle.postAId && pick !== battle.postBId) {
    return res.status(400).json({ error: 'Vote for one of the two clips.' });
  }
  battle.votes[req.user.id] = pick;
  store.save();
  res.json({ battle: serializeBattle(battle, req.user) });
});

app.post('/api/battles/:id/close', requireAuth, requireFounder, (req, res) => {
  const battle = db.battles.find((x) => x.id === req.params.id);
  if (!battle) return res.status(404).json({ error: 'Battle not found.' });
  if (battle.status !== 'open') return res.status(400).json({ error: 'Already closed.' });
  const counts = { [battle.postAId]: 0, [battle.postBId]: 0 };
  for (const pid of Object.values(battle.votes)) counts[pid] = (counts[pid] || 0) + 1;
  let winner = null;
  if (req.body.winnerPostId) {
    if (req.body.winnerPostId !== battle.postAId && req.body.winnerPostId !== battle.postBId) {
      return res.status(400).json({ error: 'Winner must be one of the two clips.' });
    }
    winner = req.body.winnerPostId;
  } else if (counts[battle.postAId] > counts[battle.postBId]) winner = battle.postAId;
  else if (counts[battle.postBId] > counts[battle.postAId]) winner = battle.postBId;
  else return res.status(400).json({ error: 'It is a tie — pick the winner yourself.' });
  battle.status = 'closed';
  battle.winnerPostId = winner;
  battle.closedAt = Date.now();
  const winPost = findPost(winner);
  if (winPost) {
    winPost.crowned = true;
    const author = findUser(winPost.authorId);
    if (author && battle.prize > 0) game.awardCoins(store, author, battle.prize, 'battle:prize');
  }
  store.save();
  securityLog('battle_close', 'round ' + battle.round + ' winner ' + winner);
  res.json({ battle: serializeBattle(battle, req.user) });
});

/* ---------------- trivia nights ---------------- */
const TRIVIA_Q_MS = Math.max(500, parseInt(process.env.TRIVIA_QUESTION_MS || '20000', 10) || 20000);
const TRIVIA_GAP_MS = Math.max(100, parseInt(process.env.TRIVIA_GAP_MS || '4000', 10) || 4000);
const TRIVIA_PER_SESSION = 5;
const TRIVIA_REWARD = 10;
const triviaSessions = new Map(); // channelId -> session

function postSystemMessage(channelId, text) {
  const msg = { id: uid('msg_'), authorId: 'system', text, createdAt: Date.now(), system: true };
  if (!db.messages[channelId]) db.messages[channelId] = [];
  db.messages[channelId].push(msg);
  if (db.messages[channelId].length > 2000) db.messages[channelId].splice(0, db.messages[channelId].length - 2000);
  store.saveSoon();
  io.to('chan:' + channelId).emit('chat:message', {
    channelId,
    message: { id: msg.id, text: msg.text, createdAt: msg.createdAt, author: SYSTEM_AUTHOR },
  });
  return msg;
}

function triviaIsLive(session) { return triviaSessions.get(session.channelId) === session; }

function triviaAsk(session) {
  if (!triviaIsLive(session)) return;
  const q = session.questions[session.index];
  session.current = { q, answered: false };
  postSystemMessage(session.channelId,
    '❓ Trivia Q' + (session.index + 1) + '/' + session.questions.length + ': ' + q.q +
    ' (first correct answer wins ' + TRIVIA_REWARD + ' 🪙)');
  session.timer = setTimeout(() => {
    if (!triviaIsLive(session) || !session.current || session.current.answered) return;
    session.current.answered = true;
    postSystemMessage(session.channelId, "⏰ Time's up! The answer was: " + session.current.q.answers[0]);
    triviaNext(session);
  }, TRIVIA_Q_MS);
  if (session.timer.unref) session.timer.unref();
}

function triviaNext(session) {
  if (!triviaIsLive(session)) return;
  if (session.timer) { clearTimeout(session.timer); session.timer = null; }
  session.index += 1;
  if (session.index >= session.questions.length) return triviaEnd(session);
  session.timer = setTimeout(() => triviaAsk(session), TRIVIA_GAP_MS);
  if (session.timer.unref) session.timer.unref();
}

function triviaEnd(session) {
  if (session.timer) { clearTimeout(session.timer); session.timer = null; }
  triviaSessions.delete(session.channelId);
  const scores = [...session.scores.entries()]
    .map(([userId, pts]) => ({ user: findUser(userId), pts }))
    .filter((s) => s.user)
    .sort((a, b) => b.pts - a.pts);
  const line = scores.length
    ? scores.map((s, i) => (i + 1) + '. ' + s.user.displayName + ' — ' + s.pts).join('  ·  ')
    : 'No correct answers — the moon keeps her coins. 🌑';
  postSystemMessage(session.channelId, '🏆 Trivia final scores: ' + line);
}

function triviaCheckAnswer(channelId, user, text) {
  const session = triviaSessions.get(channelId);
  if (!session || !session.current || session.current.answered) return;
  if (!trivia.isCorrect(session.current.q, text)) return;
  session.current.answered = true;
  const granted = game.awardCoins(store, user, TRIVIA_REWARD, 'earn:trivia');
  game.addPoints(user, 5);
  session.scores.set(user.id, (session.scores.get(user.id) || 0) + 1);
  postSystemMessage(channelId,
    '🎉 ' + user.displayName + ' nailed it: "' + session.current.q.answers[0] + '" (+' + granted + ' 🪙)');
  store.saveSoon();
  triviaNext(session);
}

app.get('/api/trivia', optionalAuth, (req, res) => {
  res.json({
    sessions: [...triviaSessions.values()].map((s) => ({
      channelId: s.channelId, index: s.index, total: s.questions.length,
    })),
  });
});

app.post('/api/trivia/start', requireAuth, requireMod, (req, res) => {
  const channel = findChannel(req.body.channelId);
  if (!channel || !canSeeChannel(channel, req.user)) return res.status(404).json({ error: 'Channel not found.' });
  if (triviaSessions.has(channel.id)) return res.status(400).json({ error: 'Trivia is already running in that channel.' });
  const session = {
    channelId: channel.id, startedBy: req.user.id,
    questions: trivia.pickQuestions(TRIVIA_PER_SESSION),
    index: 0, current: null, scores: new Map(), timer: null,
  };
  triviaSessions.set(channel.id, session);
  postSystemMessage(channel.id, '🎲 TRIVIA NIGHT in ' + channel.name + '! ' + session.questions.length +
    ' questions, first correct answer in chat wins ' + TRIVIA_REWARD + ' 🪙 each. Get ready…');
  // First question lands after a beat so everyone's chat is watching.
  session.timer = setTimeout(() => triviaAsk(session), TRIVIA_GAP_MS);
  if (session.timer.unref) session.timer.unref();
  res.status(201).json({ ok: true, channelId: channel.id, questions: session.questions.length });
});

app.post('/api/trivia/stop', requireAuth, requireMod, (req, res) => {
  const session = triviaSessions.get(req.body.channelId);
  if (!session) return res.status(400).json({ error: 'No trivia running in that channel.' });
  postSystemMessage(session.channelId, '🎲 Trivia stopped by the host.');
  triviaEnd(session);
  res.json({ ok: true });
});

/* ---------------- pack jukebox (Music channel) ---------------- */
app.get('/api/jukebox', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json(serializeJukebox(viewer));
});

app.post('/api/jukebox', requireAuth, (req, res) => {
  const music = db.channels.find((c) => c.name === 'Music');
  if (!music || !canSeeChannel(music, req.user)) return res.status(404).json({ error: 'Music channel not found.' });
  const yt = youtubeId(req.body.youtube || '');
  if (!yt) return res.status(400).json({ error: 'Give a YouTube link.' });
  if (db.jukebox.some((j) => j.youtubeId === yt)) return res.status(400).json({ error: 'That song is already in the queue.' });
  const entry = {
    id: uid('jb_'), addedById: req.user.id, youtubeId: yt,
    title: cleanText(req.body.title, 120) || 'Untitled track',
    votes: {}, createdAt: Date.now(),
  };
  db.jukebox.push(entry);
  game.addPoints(req.user, 3);
  store.save();
  res.status(201).json(serializeJukebox(req.user));
});

app.post('/api/jukebox/:id/vote', requireAuth, (req, res) => {
  const entry = db.jukebox.find((j) => j.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Song not in the queue.' });
  if (entry.votes[req.user.id]) delete entry.votes[req.user.id];
  else entry.votes[req.user.id] = true;
  store.save();
  res.json(serializeJukebox(req.user));
});

app.delete('/api/jukebox/:id', requireAuth, (req, res) => {
  const entry = db.jukebox.find((j) => j.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Song not in the queue.' });
  if (entry.addedById !== req.user.id && req.user.role !== 'founder' && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Not your song to remove.' });
  }
  db.jukebox = db.jukebox.filter((j) => j.id !== entry.id);
  store.save();
  res.json(serializeJukebox(req.user));
});

app.post('/api/jukebox/next', requireAuth, (req, res) => {
  const state = serializeJukebox(req.user);
  if (!state.nowPlaying) return res.status(400).json({ error: 'The queue is empty.' });
  const top = db.jukebox.find((j) => j.id === state.nowPlaying.id);
  const isStaff = req.user.role === 'founder' || req.user.role === 'moderator';
  if (!isStaff && top.addedById !== req.user.id) {
    return res.status(403).json({ error: 'Only the DJ who queued it, a mod, or the Founder can skip.' });
  }
  db.jukebox = db.jukebox.filter((j) => j.id !== top.id);
  store.save();
  res.json(serializeJukebox(req.user));
});

/* ---------------- events calendar ---------------- */
app.get('/api/events', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json({ events: upcomingEvents(viewer, 25) });
});

app.post('/api/events', requireAuth, requireFounder, (req, res) => {
  const title = cleanText(req.body.title, 100);
  if (!title) return res.status(400).json({ error: 'Name the event.' });
  const at = Date.parse(req.body.at || '');
  if (Number.isNaN(at)) return res.status(400).json({ error: 'Event needs a valid date/time.' });
  const kind = ['Game Night', 'Movie Night', 'Trivia', 'Stream', 'Other'].includes(req.body.kind) ? req.body.kind : 'Other';
  const event = {
    id: uid('evt_'), title, kind, at: new Date(at).toISOString(),
    description: cleanText(req.body.description, 400),
    createdBy: req.user.id, rsvps: [], createdAt: Date.now(),
  };
  db.events.push(event);
  store.save();
  securityLog('event_create', title);
  res.status(201).json({ event: serializeEvent(event, req.user) });
});

app.post('/api/events/:id/rsvp', requireAuth, (req, res) => {
  const event = db.events.find((e) => e.id === req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  const i = event.rsvps.indexOf(req.user.id);
  if (i >= 0) event.rsvps.splice(i, 1); else event.rsvps.push(req.user.id);
  store.save();
  res.json({ event: serializeEvent(event, req.user) });
});

app.delete('/api/events/:id', requireAuth, requireFounder, (req, res) => {
  const event = db.events.find((e) => e.id === req.params.id);
  if (!event) return res.status(404).json({ error: 'Event not found.' });
  db.events = db.events.filter((e) => e.id !== event.id);
  store.save();
  res.json({ ok: true });
});

/* ---------------- custom pack emotes ---------------- */
const EMOTE_NAME_RE = /^[a-z0-9_]{2,24}$/;
app.get('/api/emotes', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json({
    approved: db.emotes.filter((e) => e.status === 'approved')
      .map((e) => ({ id: e.id, name: e.name, image: e.image })),
    mine: viewer ? db.emotes.filter((e) => e.submittedBy === viewer.id)
      .map((e) => ({ id: e.id, name: e.name, image: e.image, status: e.status })) : [],
  });
});

app.post('/api/emotes', requireAuth, (req, res) => {
  const name = cleanText(req.body.name, 24).toLowerCase().replace(/^:|:$/g, '');
  if (!EMOTE_NAME_RE.test(name)) {
    return res.status(400).json({ error: 'Emote name must be 2–24 lowercase letters, numbers or underscores.' });
  }
  if (db.emotes.some((e) => e.name === name)) return res.status(409).json({ error: 'That emote name is taken.' });
  if (typeof req.body.image !== 'string' || !/^\/uploads\/[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.body.image)) {
    return res.status(400).json({ error: 'Emote needs an uploaded image.' });
  }
  const emote = {
    id: uid('emo_'), name, image: req.body.image,
    submittedBy: req.user.id, status: 'pending', createdAt: Date.now(),
  };
  /* Pack Guardian name check: clean names can be auto-approved when the
   * Founder has enabled it; flagged names go to the queue with reasons. */
  const chk = guardianEmoteCheck(emote);
  emote.guardian = { verdict: chk.verdict, confidence: chk.confidence, reasons: chk.reasons };
  let autoApproved = false;
  if (automodSettings().autoApproveEmotes && chk.clean) {
    emote.status = 'approved';
    emote.autoApproved = true;
    autoApproved = true;
  }
  db.emotes.push(emote);
  store.save();
  if (autoApproved) {
    securityLog('emote_auto_approve', name + ' by Pack Guardian for ' + req.user.username);
    notifyUser(req.user.id, 'emote',
      '🛡️ Pack Guardian auto-approved your emote :' + name + ': — clean name, no waiting in the queue.',
      null, emote.id);
  } else if (!chk.clean) {
    notifyMods('🛡️ Pack Guardian flagged the emote :' + name + ': from ' + req.user.displayName +
      ' — ' + (chk.reasons[0] || 'name check failed'), req.user.id, emote.id);
  }
  res.status(201).json({ emote });
});

app.delete('/api/emotes/:id', requireAuth, (req, res) => {
  const emote = db.emotes.find((e) => e.id === req.params.id);
  if (!emote) return res.status(404).json({ error: 'Emote not found.' });
  if (emote.builtin) return res.status(403).json({ error: 'Built-in pack emotes can\'t be removed.' });
  if (emote.submittedBy !== req.user.id && req.user.role !== 'founder' && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Not your emote.' });
  }
  db.emotes = db.emotes.filter((e) => e.id !== emote.id);
  store.save();
  res.json({ ok: true });
});

/* ---------------- suggestion box ---------------- */
app.get('/api/suggestions', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const list = db.suggestions.slice()
    .sort((a, b) => Object.keys(b.votes || {}).length - Object.keys(a.votes || {}).length || b.createdAt - a.createdAt)
    .map((s) => serializeSuggestion(s, viewer));
  res.json({ suggestions: list });
});

app.post('/api/suggestions', requireAuth, (req, res) => {
  let text = cleanText(req.body.text, 300);
  if (!text) return res.status(400).json({ error: 'Write your suggestion.' });
  if (db.settings.profanityMask) text = maskProfanity(text);
  const s = {
    id: uid('sug_'), authorId: req.user.id, text, votes: {}, status: 'open', createdAt: Date.now(),
  };
  db.suggestions.push(s);
  store.save();
  res.status(201).json({ suggestion: serializeSuggestion(s, req.user) });
});

app.post('/api/suggestions/:id/vote', requireAuth, (req, res) => {
  const s = db.suggestions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Suggestion not found.' });
  if (s.votes[req.user.id]) delete s.votes[req.user.id];
  else s.votes[req.user.id] = true;
  store.save();
  res.json({ suggestion: serializeSuggestion(s, req.user) });
});

app.delete('/api/suggestions/:id', requireAuth, (req, res) => {
  const s = db.suggestions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Suggestion not found.' });
  if (s.authorId !== req.user.id && req.user.role !== 'founder') {
    return res.status(403).json({ error: 'Not your suggestion.' });
  }
  db.suggestions = db.suggestions.filter((x) => x.id !== s.id);
  store.save();
  res.json({ ok: true });
});

/* ---------------- Community (v1.13.0) ----------------
 * Weekly Pack Polls, Kudos Wall, Clan Houses, Watch Party queue and
 * the Founder's Den. Rules live in lib/community.js; storage in
 * db.community; the Confession Den is a real anonymous channel above. */

/** Roll the weekly poll when the week turns; bot announces once. */
function ensureWeeklyPoll() {
  const poll = community.pollForWeek();
  const st = db.community.poll;
  try {
    if (st.weekKey !== poll.weekKey) {
      st.weekKey = poll.weekKey;
      st.votes = {};
      st.rewarded = {};
      /* Marker advances even with the toggle off (house rule) — the
       * poll itself still runs; only the announcement is gated. */
      const announce = st.announcedWeek !== poll.weekKey;
      st.announcedWeek = poll.weekKey;
      if (announce && automodSettings().weeklyPollBot) {
        const lobby = lobbyChannel();
        if (lobby && botSay(lobby, '📊 WEEKLY PACK POLL — ' + poll.question + '\n' +
          poll.options.map((o) => '• ' + o.text).join('\n') +
          '\nVote in the sidebar card — first vote pays ' + poll.reward +
          '🪙, results are live, poll closes Sunday night! 🐺')) {
          db.botStats.pollPosts = (db.botStats.pollPosts || 0) + 1;
        }
      }
      store.save();
    }
  } catch (e) { console.error('weekly poll failed', e); }
  return poll;
}
function weeklyPollState(viewer) {
  const poll = ensureWeeklyPoll();
  return community.serializePoll(poll, db.community.poll.votes, viewer ? viewer.id : null);
}
app.get('/api/weekly-poll', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json({ poll: weeklyPollState(viewer) });
});
app.post('/api/weekly-poll/vote', requireAuth, (req, res) => {
  const poll = ensureWeeklyPoll();
  const st = db.community.poll;
  const option = poll.options.find((o) => o.id === (req.body && req.body.optionId));
  if (!option) return res.status(400).json({ error: 'Unknown option.' });
  if (st.votes[req.user.id]) {
    return res.status(409).json({ error: 'You already voted this week — one vote per wolf. 🐺', poll: weeklyPollState(req.user) });
  }
  st.votes[req.user.id] = option.id;
  let paid = 0;
  if (!st.rewarded[req.user.id]) {
    st.rewarded[req.user.id] = true; // mark first: never double-pay
    paid = game.awardCoins(store, req.user, poll.reward, 'poll:weekly');
    req.user.stats.weeklyPollVotes = (req.user.stats.weeklyPollVotes || 0) + 1;
  }
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({ ok: true, paid, coins: req.user.coins, newBadges, poll: weeklyPollState(req.user) });
});


/* ---------------- Winter Howl (v1.14.0) ----------------
 * New Year wall, treasure map, talent shows, hype meter, snowballs,
 * yearbook, Lucky Howl Hours, auto-approved Founder Message.
 * Math/pools in lib/winter.js; every bot job marker-guarded, every
 * toggle-off advances its marker silently (house rule). */
function ensureWinterState() {
  if (!db.winter || typeof db.winter !== 'object') db.winter = {};
  const w = db.winter;
  if (!Array.isArray(w.resolutions)) w.resolutions = [];
  if (!w.talent || typeof w.talent !== 'object') w.talent = { date: '', lastShow: null };
  if (!w.hype || typeof w.hype !== 'object') {
    w.hype = { startAt: 0, points: 0, contributors: {}, announced: [], rewarded: false, announcedEnd: false };
  }
  if (!w.hype.contributors || typeof w.hype.contributors !== 'object') w.hype.contributors = {};
  if (!Array.isArray(w.hype.announced)) w.hype.announced = [];
  if (!w.lucky || typeof w.lucky !== 'object') w.lucky = { date: '', announced: false, claimed: {} };
  if (!w.lucky.claimed || typeof w.lucky.claimed !== 'object') w.lucky.claimed = {};
  if (!w.founderMsg || typeof w.founderMsg !== 'object') w.founderMsg = { date: '', index: -1, used: [], postedDate: '' };
  if (!Array.isArray(w.founderMsg.used)) w.founderMsg.used = [];
  return w;
}
function ensureNewYear() {
  const w = ensureWinterState();
  const season = winter.resolutionSeason();
  if (season.phase === 'countdown' && w.newYearAnnounced !== season.wallYear) {
    w.newYearAnnounced = season.wallYear; // marker first, toggle or not
    if (automodSettings().newYearBot) {
      const lobby = lobbyChannel();
      if (lobby && botSay(lobby, '🎆 NEW YEAR COUNTDOWN — the pack resolution wall for ' +
        season.wallYear + ' is open in the 🎆 New Year view! Pin your resolution, ' +
        'count down with the pack, first pin pays ' + winter.RESOLUTION_REWARD + '🪙. 🐺🌕')) {
        db.botStats.newYearPosts = (db.botStats.newYearPosts || 0) + 1;
      }
    }
    store.save();
  }
  return season;
}
function ensureTalentShow() {
  const w = ensureWinterState();
  const today = dayKey();
  if (w.talent.date === today) return w.talent.lastShow;
  w.talent.date = today; // marker first: a hiccup can never re-run/pay twice
  const show = winter.runTalentShow(db.users, today);
  for (const e of show.entries) {
    const u = findUser(e.userId);
    if (!u || u.banned || u.role === 'bot') continue;
    u.stats.talentShows = (u.stats.talentShows || 0) + 1;
    if (e.place === 1) u.stats.talentWins = (u.stats.talentWins || 0) + 1;
    if (e.prize > 0) {
      game.awardCoins(store, u, e.prize, 'talent:prize');
      if (u.pet) u.pet.xp = (u.pet.xp || 0) + e.xp;
      notifyUser(u.id, 'talent', '🎤 Talent Show ' + show.category.icon + ' ' + show.category.name +
        ': ' + e.emoji + ' ' + e.petName + ' placed #' + e.place + ' — +' + e.prize + '🪙!', null, null);
    }
    game.checkBadges(u);
  }
  w.talent.lastShow = {
    date: show.date, category: show.category,
    entries: show.entries.slice(0, 10),
    totalEntries: show.entries.length, ranAt: Date.now(),
  };
  if (automodSettings().talentShowBot && show.entries.length) {
    const lobby = lobbyChannel();
    const podium = show.entries.slice(0, 3)
      .map((e) => '#' + e.place + ' ' + e.emoji + ' ' + e.petName + ' (@' + e.username + ')' +
        (e.prize ? ' +' + e.prize + '🪙' : '')).join(' · ');
    if (lobby && botSay(lobby, '🎤 COMPANION TALENT SHOW — ' + show.category.icon + ' ' +
      show.category.name + '! ' + show.category.flavor + '\n🏆 ' + podium +
      '\nEvery companion auto-enters daily — full results in the 🕹️ Arcade. 🐺')) {
      db.botStats.talentPosts = (db.botStats.talentPosts || 0) + 1;
    }
  }
  store.save();
  return w.talent.lastShow;
}
function hypeWindowStart(now) {
  const gn = autopilot2.nextGameNight(now);
  if (gn.onNow) return gn.at;
  const w = ensureWinterState();
  if (w.hype.startAt && now >= w.hype.startAt && now < w.hype.startAt + winter.HYPE_WINDOW_MS) {
    return w.hype.startAt;
  }
  return null;
}
function ensureHype() {
  const w = ensureWinterState();
  const now = Date.now();
  const gn = autopilot2.nextGameNight(now);
  if (gn.onNow && w.hype.startAt !== gn.at) {
    w.hype = { startAt: gn.at, points: 0, contributors: {}, announced: [], rewarded: false, announcedEnd: false };
    store.save();
  } else if (w.hype.startAt && now >= w.hype.startAt + winter.HYPE_WINDOW_MS && !w.hype.announcedEnd) {
    w.hype.announcedEnd = true; // marker first
    if (w.hype.points > 0 && automodSettings().hypeBot) {
      const lobby = lobbyChannel();
      if (lobby && botSay(lobby, '🔥 GAME NIGHT HYPE — final meter: ' + w.hype.points +
        ' hype from ' + Object.keys(w.hype.contributors).length + ' wolves! ' +
        (w.hype.points >= winter.HYPE_GOAL ? 'Goal smashed, pack. 👑' : 'Good howling, pack. 🐺') +
        ' Meter resets next Saturday 8 PM CT.')) {
        db.botStats.hypePosts = (db.botStats.hypePosts || 0) + 1;
      }
    }
    store.save();
  }
  return w.hype;
}
function ensureLucky() {
  const w = ensureWinterState();
  const today = dayKey();
  if (w.lucky.date !== today) {
    w.lucky = { date: today, announced: false, claimed: {} };
    store.save();
  }
  const st = winter.luckyState(today);
  if (!w.lucky.announced && (st.active || st.passed)) {
    w.lucky.announced = true; // marker advances even if toggle off / window missed
    if (st.active && automodSettings().luckyHowlBot) {
      const lobby = lobbyChannel();
      if (lobby && botSay(lobby, '🍀 LUCKY HOWL HOUR — surprise bonus window is OPEN for 60 minutes! ' +
        'Post or chat in the den and the first activity pays +' + winter.LUCKY_REWARD +
        '🪙, once per wolf. Howl fast! 🐺🌕')) {
        db.botStats.luckyPosts = (db.botStats.luckyPosts || 0) + 1;
      }
    }
    store.save();
  }
  return st;
}
function ensureFounderMessage() {
  const w = ensureWinterState();
  const today = dayKey();
  const picked = winter.pickFounderMessage(w.founderMsg, today);
  if (w.founderMsg.postedDate !== today) {
    w.founderMsg.postedDate = today; // marker first: never double-post
    if (automodSettings().founderMessageBot) {
      const lobby = lobbyChannel();
      if (lobby && botSay(lobby, '👑 FOUNDER MESSAGE OF THE DAY — auto-posted by Vantahowl Bot ' +
        'for BludHound420 (auto-approved, no tap needed):\n“' + picked.text + '”')) {
        db.botStats.founderMsgPosts = (db.botStats.founderMsgPosts || 0) + 1;
      }
    }
    store.save();
  }
  return { date: today, text: picked.text, autoApproved: true };
}
/** Activity hook: hype meter + Lucky Howl claim. Never breaks the caller. */
function bumpWinterActivity(user, source) {
  try {
    if (!user || user.banned || user.role === 'bot') return;
    const w = ensureWinterState();
    const now = Date.now();
    /* Lucky Howl: first activity in the window pays once. */
    const lucky = ensureLucky();
    if (lucky.active && !w.lucky.claimed[user.id]) {
      w.lucky.claimed[user.id] = true; // mark first: never double-pay
      game.awardCoins(store, user, winter.LUCKY_REWARD, 'lucky:howl');
      user.stats.luckyHowls = (user.stats.luckyHowls || 0) + 1;
      game.checkBadges(user);
      notifyUser(user.id, 'lucky', '🍀 Lucky Howl Hour caught! +' + winter.LUCKY_REWARD + '🪙.', null, null);
      store.saveSoon();
    }
    /* Hype meter: Game Night window only, per-wolf cap. */
    ensureHype();
    const start = hypeWindowStart(now);
    if (!start) return;
    if (w.hype.startAt !== start) {
      w.hype = { startAt: start, points: 0, contributors: {}, announced: [], rewarded: false, announcedEnd: false };
    }
    const mine = w.hype.contributors[user.id] || 0;
    const room = Math.max(0, winter.HYPE_USER_CAP - mine);
    const add = Math.min(winter.HYPE_POINTS[source] || 0, room);
    if (add <= 0) return;
    const before = w.hype.points;
    if (!mine) user.stats.hypeNights = (user.stats.hypeNights || 0) + 1;
    w.hype.contributors[user.id] = mine + add;
    w.hype.points += add;
    game.checkBadges(user);
    const crossed = winter.hypeMilestonesCrossed(before, w.hype.points, w.hype.announced);
    for (const m of crossed) {
      w.hype.announced.push(m);
      if (automodSettings().hypeBot) {
        const lobby = lobbyChannel();
        if (lobby && botSay(lobby, '🔥 HYPE METER ' + m + (m >= winter.HYPE_GOAL ? ' — GOAL SMASHED! 👑' : '') +
          ' The pack is at ' + w.hype.points + ' hype this Game Night. Keep howling! 🐺')) {
          db.botStats.hypePosts = (db.botStats.hypePosts || 0) + 1;
        }
      }
    }
    if (w.hype.points >= winter.HYPE_GOAL && !w.hype.rewarded) {
      w.hype.rewarded = true; // mark first: never double-pay
      for (const userId of Object.keys(w.hype.contributors)) {
        const u = findUser(userId);
        if (!u || u.banned || u.role === 'bot') continue;
        game.awardCoins(store, u, winter.HYPE_REWARD, 'hype:goal');
        notifyUser(u.id, 'hype', '🔥 Game Night hype goal smashed — +' + winter.HYPE_REWARD + '🪙 for feeding the meter!', null, null);
      }
    }
    store.saveSoon();
  } catch (e) { console.error('winter activity failed', e); }
}
function ensureWinter() {
  for (const job of [ensureNewYear, ensureTalentShow, ensureHype, ensureLucky, ensureFounderMessage]) {
    try { job(); } catch (e) { console.error('winter job failed', e); }
  }
}
function winterState(viewer) {
  ensureWinter();
  const w = ensureWinterState();
  const season = winter.resolutionSeason();
  const wall = w.resolutions
    .filter((r) => r.year === season.wallYear && !isHiddenAuthor(r.userId, viewer))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 60)
    .map((r) => ({
      id: r.id, text: r.text, year: r.year, createdAt: r.createdAt,
      author: publicUser(findUser(r.userId), viewer),
      mine: !!(viewer && viewer.id === r.userId),
    }));
  const gn = autopilot2.nextGameNight();
  const lucky = winter.luckyState(dayKey());
  return {
    newYear: {
      wallYear: season.wallYear, phase: season.phase,
      nextNewYearUtc: season.nextNewYearUtc, reward: winter.RESOLUTION_REWARD,
      resolutions: wall,
      myResolution: viewer
        ? (wall.find((r) => r.mine) || null) : null,
    },
    talent: w.talent.lastShow,
    hype: {
      points: w.hype.points, goal: winter.HYPE_GOAL,
      milestones: winter.HYPE_MILESTONES,
      contributors: Object.keys(w.hype.contributors).length,
      myPoints: viewer ? (w.hype.contributors[viewer.id] || 0) : 0,
      onNow: !!hypeWindowStart(Date.now()),
      nextAt: gn.at, rewarded: !!w.hype.rewarded, reward: winter.HYPE_REWARD,
    },
    lucky: {
      active: lucky.active, startAt: lucky.startAt, endAt: lucky.endAt,
      reward: winter.LUCKY_REWARD,
      claimedByMe: !!(viewer && w.lucky.claimed[viewer.id]),
      claimedCount: Object.keys(w.lucky.claimed).length,
    },
    founderMessage: ensureFounderMessage(),
    snowball: {
      inSeason: winter.isSnowballSeason(),
      dailyCap: winter.SNOWBALL_DAILY_CAP,
    },
  };
}
app.get('/api/winter', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json({ winter: winterState(viewer) });
});
app.post('/api/winter/resolution', requireAuth, (req, res) => {
  const w = ensureWinterState();
  const season = winter.resolutionSeason();
  let text = cleanText(req.body && req.body.text, winter.RESOLUTION_MAX);
  if (!text) return res.status(400).json({ error: 'Write your resolution first. 🎆' });
  const guardian = guardianCheck(text, guardianOptsFor(req.user, text));
  if (guardianBlockedHttp(req, res, guardian)) return;
  if (db.settings.profanityMask) text = maskProfanity(text);
  const existing = w.resolutions.find((r) => r.userId === req.user.id && r.year === season.wallYear);
  let paid = 0;
  if (existing) {
    existing.text = text;
    existing.createdAt = Date.now();
  } else {
    w.resolutions.push({
      id: uid('res_'), userId: req.user.id, year: season.wallYear,
      text, createdAt: Date.now(),
    });
    paid = game.awardCoins(store, req.user, winter.RESOLUTION_REWARD, 'resolution:pin');
    req.user.stats.resolutionsPosted = (req.user.stats.resolutionsPosted || 0) + 1;
  }
  const newBadges = game.checkBadges(req.user);
  store.save();
  res.json({ ok: true, paid, coins: req.user.coins, newBadges, winter: winterState(req.user) });
});
/* Pack Yearbook: auto-built from den data, zero manual uploads. */
app.get('/api/yearbook', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const year = new Date().getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const members = db.users.filter((u) => u.role !== 'bot' && !u.banned);
  const scorePost = (p) => Object.values(p.reactions || {}).reduce((a, arr) => a + (Array.isArray(arr) ? arr.length : 0), 0) +
    (p.gifts || []).length * 2;
  const visiblePosts = db.posts.filter((p) => !isHiddenAuthor(p.authorId, viewer) &&
    !isAnonChannel(findChannel(p.channelId)));
  const topPosts = visiblePosts.slice()
    .sort((a, b) => scorePost(b) - scorePost(a) || b.createdAt - a.createdAt)
    .slice(0, 5).map((p) => ({ ...serializePost(p, viewer), score: scorePost(p) }));
  const clipsChannel = db.channels.find((c) => c.name === 'Clips & Videos');
  const topClips = visiblePosts
    .filter((p) => p.youtubeId && (!clipsChannel || p.channelId === clipsChannel.id))
    .sort((a, b) => scorePost(b) - scorePost(a) || b.createdAt - a.createdAt)
    .slice(0, 5).map((p) => ({ ...serializePost(p, viewer), score: scorePost(p) }));
  const topMembers = members.slice()
    .sort((a, b) => (b.points || 0) - (a.points || 0)).slice(0, 5)
    .map((u) => publicUser(u, viewer));
  const newest = members.slice()
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5)
    .map((u) => publicUser(u, viewer));
  const season = winter.resolutionSeason();
  res.json({
    yearbook: {
      year, generatedAt: Date.now(),
      stats: {
        members: members.length,
        postsThisYear: visiblePosts.filter((p) => p.createdAt >= yearStart).length,
        postsTotal: visiblePosts.length,
        howlsTotal: db.howl ? db.howl.total : 0,
        channels: db.channels.length,
        resolutions: ensureWinterState().resolutions.filter((r) => r.year === season.wallYear).length,
      },
      topPosts, topClips, topMembers, newestMembers: newest,
      resolutionYear: season.wallYear,
    },
  });
});


/* ---------------- Kudos Wall ----------------
 * A shoutout IS kudos with words: it spends one of your 3 weekly
 * kudos, bumps the same stats/quests/badges, and pins to the wall. */
function serializeShoutout(sh, viewer) {
  return {
    id: sh.id, text: sh.text, createdAt: sh.createdAt,
    from: publicUser(findUser(sh.fromId), viewer),
    to: publicUser(findUser(sh.toId), viewer),
    mine: !!(viewer && viewer.id === sh.fromId),
  };
}
app.get('/api/kudos-wall', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const wall = db.community.kudosWall
    .filter((sh) => !isHiddenAuthor(sh.fromId, viewer) && !isHiddenAuthor(sh.toId, viewer))
    .slice(-50).reverse()
    .map((sh) => serializeShoutout(sh, viewer));
  res.json({
    wall,
    kudosLeft: viewer ? game.kudosLeft(viewer) : null,
    weeklyLimit: game.KUDOS_WEEKLY_LIMIT,
  });
});
app.post('/api/kudos-wall', requireAuth, (req, res) => {
  const target = findUser(req.body && req.body.toUserId);
  if (!target || target.banned || target.role === 'bot') {
    return res.status(404).json({ error: 'Pick a packmate to shout out.' });
  }
  if (target.id === req.user.id) return res.status(400).json({ error: 'No shouting out yourself — let the pack do it. 🌟' });
  if (dmBlockedEitherWay(req.user.id, target.id)) {
    return res.status(403).json({ error: 'Kudos are blocked between you two.' });
  }
  let text = cleanText(req.body && req.body.text, 240);
  if (!text) return res.status(400).json({ error: 'Write the shoutout — what did they do?' });
  const guardian = guardianCheck(text, guardianOptsFor(req.user, text));
  if (guardianBlockedHttp(req, res, guardian)) return;
  if (db.settings.profanityMask) text = maskProfanity(text);
  const wk = weekKey();
  if (req.user.kudosWeek.key !== wk) req.user.kudosWeek = { key: wk, count: 0 };
  if (req.user.kudosWeek.count >= game.KUDOS_WEEKLY_LIMIT) {
    return res.status(400).json({ error: 'You are out of kudos this week (3 per week) — the wall refills Monday.' });
  }
  req.user.kudosWeek.count += 1;
  req.user.stats.kudosGiven += 1;
  req.user.stats.shoutoutsGiven = (req.user.stats.shoutoutsGiven || 0) + 1;
  bumpPackQuest(req.user, 'kudos');
  target.stats.kudosReceived += 1;
  target.stats.shoutoutsReceived = (target.stats.shoutoutsReceived || 0) + 1;
  const sh = { id: uid('shout_'), fromId: req.user.id, toId: target.id, text, createdAt: Date.now() };
  db.community.kudosWall.push(sh);
  if (db.community.kudosWall.length > 500) {
    db.community.kudosWall.splice(0, db.community.kudosWall.length - 500);
  }
  const myBadges = game.checkBadges(req.user);
  const theirBadges = game.checkBadges(target);
  store.save();
  guardianFlag('shoutout', sh.id, req.user, text, guardian);
  notifyUser(target.id, 'kudos',
    '🌟 ' + req.user.displayName + ' pinned you on the Kudos Wall: "' + text.slice(0, 100) + '"',
    req.user.id, null);
  res.status(201).json({
    shoutout: serializeShoutout(sh, req.user),
    kudosLeft: game.kudosLeft(req.user), newBadges: myBadges, targetNewBadges: theirBadges,
  });
});
app.delete('/api/kudos-wall/:id', requireAuth, (req, res) => {
  const sh = db.community.kudosWall.find((x) => x.id === req.params.id);
  if (!sh) return res.status(404).json({ error: 'Shoutout not found.' });
  if (sh.fromId !== req.user.id && !isStaff(req.user)) {
    return res.status(403).json({ error: 'Not your shoutout.' });
  }
  db.community.kudosWall = db.community.kudosWall.filter((x) => x.id !== sh.id);
  store.save();
  res.json({ ok: true });
});

/* ---------------- Clan Houses ---------------- */
function serializeClan(clan, viewer) {
  const members = clan.memberIds.map((id) => findUser(id)).filter((u) => u && !u.banned);
  const agg = community.clanAggregate(members, weekKey());
  return {
    id: clan.id, name: clan.name, motto: clan.motto || '', color: clan.color,
    emoji: clan.emoji, createdAt: clan.createdAt,
    owner: publicUser(findUser(clan.ownerId), viewer),
    memberCount: members.length,
    maxMembers: community.CLAN_MAX_MEMBERS,
    members: members.map((u) => publicUser(u, viewer)),
    mine: !!(viewer && clan.memberIds.includes(viewer.id)),
    isOwner: !!(viewer && clan.ownerId === viewer.id),
    full: members.length >= community.CLAN_MAX_MEMBERS,
    ...agg,
  };
}
function clanLeaderboard(viewer) {
  return db.community.clans
    .map((c) => serializeClan(c, viewer))
    .sort((a, b) => b.score - a.score || b.memberCount - a.memberCount);
}
app.get('/api/clans', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const mine = viewer ? clanOf(viewer.id) : null;
  res.json({
    clans: clanLeaderboard(viewer),
    myClanId: mine ? mine.id : null,
    colors: community.CLAN_COLORS, emojis: community.CLAN_EMOJIS,
    maxMembers: community.CLAN_MAX_MEMBERS,
  });
});
app.post('/api/clans', requireAuth, (req, res) => {
  if (clanOf(req.user.id)) {
    return res.status(409).json({ error: 'You already run with a Clan House — leave it before founding another.' });
  }
  const v = community.validateClan(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  if (db.community.clans.some((c) => c.name.toLowerCase() === v.name.toLowerCase())) {
    return res.status(409).json({ error: 'A Clan House with that name already stands.' });
  }
  const guardian = guardianCheck(v.name + ' ' + v.motto, guardianOptsFor(req.user, v.name));
  if (guardianBlockedHttp(req, res, guardian)) return;
  const clan = {
    id: uid('clan_'), name: v.name, motto: v.motto, color: v.color, emoji: v.emoji,
    ownerId: req.user.id, memberIds: [req.user.id], createdAt: Date.now(),
  };
  db.community.clans.push(clan);
  db.community.clanMessages[clan.id] = [];
  req.user.stats.clansFounded = (req.user.stats.clansFounded || 0) + 1;
  req.user.stats.clanJoins = (req.user.stats.clanJoins || 0) + 1;
  const newBadges = game.checkBadges(req.user);
  store.save();
  guardianFlag('clan', clan.id, req.user, v.name + ' ' + v.motto, guardian);
  res.status(201).json({ clan: serializeClan(clan, req.user), newBadges });
});
app.post('/api/clans/:id/join', requireAuth, (req, res) => {
  const clan = db.community.clans.find((c) => c.id === req.params.id);
  if (!clan) return res.status(404).json({ error: 'Clan House not found.' });
  if (clanOf(req.user.id)) {
    return res.status(409).json({ error: 'One Clan House per wolf — leave your current house first.' });
  }
  if (clan.memberIds.length >= community.CLAN_MAX_MEMBERS) {
    return res.status(409).json({ error: 'That house is full (' + community.CLAN_MAX_MEMBERS + ' wolves).' });
  }
  clan.memberIds.push(req.user.id);
  req.user.stats.clanJoins = (req.user.stats.clanJoins || 0) + 1;
  const newBadges = game.checkBadges(req.user);
  store.save();
  notifyUser(clan.ownerId, 'clan',
    clan.emoji + ' ' + req.user.displayName + ' joined ' + clan.name + '!', req.user.id, null);
  res.json({ clan: serializeClan(clan, req.user), newBadges });
});
app.post('/api/clans/:id/leave', requireAuth, (req, res) => {
  const clan = db.community.clans.find((c) => c.id === req.params.id);
  if (!clan || !clan.memberIds.includes(req.user.id)) {
    return res.status(404).json({ error: 'You are not in that Clan House.' });
  }
  clan.memberIds = clan.memberIds.filter((id) => id !== req.user.id);
  let disbanded = false;
  if (!clan.memberIds.length) {
    db.community.clans = db.community.clans.filter((c) => c.id !== clan.id);
    delete db.community.clanMessages[clan.id];
    disbanded = true;
  } else if (clan.ownerId === req.user.id) {
    /* Owner walks: the longest-running member inherits the house. */
    clan.ownerId = clan.memberIds[0];
    notifyUser(clan.ownerId, 'clan',
      clan.emoji + ' You now lead ' + clan.name + ' — the founder of the house stepped down.', null, null);
  }
  store.save();
  res.json({ ok: true, disbanded });
});
app.delete('/api/clans/:id', requireAuth, (req, res) => {
  const clan = db.community.clans.find((c) => c.id === req.params.id);
  if (!clan) return res.status(404).json({ error: 'Clan House not found.' });
  if (clan.ownerId !== req.user.id && !isStaff(req.user)) {
    return res.status(403).json({ error: 'Only the house owner (or staff) can disband it.' });
  }
  db.community.clans = db.community.clans.filter((c) => c.id !== clan.id);
  delete db.community.clanMessages[clan.id];
  store.save();
  securityLog('clan_disband', req.user.username + ' disbanded clan ' + clan.name);
  res.json({ ok: true });
});
/* Clan-only chat: REST history/send + socket room 'clan:<id>' live push.
 * Membership is checked server-side on every read and send. */
function clanForMember(clanId, user) {
  const clan = db.community.clans.find((c) => c.id === clanId);
  if (!clan || !user || !clan.memberIds.includes(user.id)) return null;
  return clan;
}
function serializeClanMessage(m, viewer) {
  return { id: m.id, text: m.text, createdAt: m.createdAt, author: publicUser(findUser(m.authorId), viewer) };
}
app.get('/api/clans/:id/messages', requireAuth, (req, res) => {
  const clan = clanForMember(req.params.id, req.user);
  if (!clan) return res.status(403).json({ error: 'Clan chat is for house members only.' });
  const list = (db.community.clanMessages[clan.id] || [])
    .filter((m) => !isHiddenAuthor(m.authorId, req.user))
    .slice(-100)
    .map((m) => serializeClanMessage(m, req.user));
  res.json({ messages: list });
});
app.post('/api/clans/:id/messages', requireAuth, (req, res) => {
  const clan = clanForMember(req.params.id, req.user);
  if (!clan) return res.status(403).json({ error: 'Clan chat is for house members only.' });
  let text = cleanText(req.body && req.body.text, 500);
  if (!text) return res.status(400).json({ error: 'Say something to your house.' });
  const guardian = guardianCheck(text, guardianOptsFor(req.user, text));
  if (guardianBlockedHttp(req, res, guardian)) return;
  if (db.settings.profanityMask) text = maskProfanity(text);
  if (!Array.isArray(db.community.clanMessages[clan.id])) db.community.clanMessages[clan.id] = [];
  const msgs = db.community.clanMessages[clan.id];
  const lastMine = msgs.filter((m) => m.authorId === req.user.id).pop();
  if (lastMine && Date.now() - lastMine.createdAt < 1000) {
    return res.status(429).json({ error: 'Slow down, wolf — one clan message a second.' });
  }
  const msg = { id: uid('cmsg_'), authorId: req.user.id, text, createdAt: Date.now() };
  msgs.push(msg);
  if (msgs.length > 500) msgs.splice(0, msgs.length - 500);
  req.user.stats.chats += 1;
  bumpPackQuest(req.user, 'chats');
  store.saveSoon();
  guardianFlag('clan-chat', msg.id, req.user, text, guardian);
  const out = serializeClanMessage(msg, req.user);
  io.to('clan:' + clan.id).emit('clan:message', { clanId: clan.id, message: out });
  res.status(201).json({ message: out });
});

/* ---------------- Founder's Den ----------------
 * Read-only presentation of existing data: live state, next Game
 * Night, the Founder's public socials, and the latest clips/posts
 * pulled from site channels automatically. No posting as him. */
app.get('/api/founder-den', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  const founder = db.users.find((u) => u.role === 'founder') ||
    findUserByName(FOUNDER_USERNAME);
  const clips = clipsChannel();
  const latestClips = clips ? db.posts
    .filter((p) => p.channelId === clips.id && !isHiddenAuthor(p.authorId, viewer))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
    .map((p) => serializePost(p, viewer)) : [];
  const founderPosts = founder ? db.posts
    .filter((p) => p.authorId === founder.id && !isAnonChannel(findChannel(p.channelId)))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
    .map((p) => {
      const s = serializePost(p, viewer);
      const ch = findChannel(p.channelId);
      s.channelName = ch ? ch.name : '';
      return s;
    }) : [];
  res.json({
    founder: founder ? publicUser(founder, viewer) : null,
    live: liveState(),
    gameNight: autopilot2.nextGameNight(Date.now()),
    schedule: [
      { label: '🎮 Game Night', detail: 'Saturdays 8 PM CT — squads, clips and howls' },
      { label: '📊 Weekly Pack Poll', detail: 'New question every Monday, closes Sunday night' },
      { label: '📜 Weekly Quest', detail: 'Fresh quest pinned to the Quest Board every Monday' },
    ],
    socials: [
      { label: '🟢 Kick', handle: 'kick.com/bludhound420', url: 'https://kick.com/bludhound420' },
      { label: '▶️ YouTube', handle: '@BludHound420', url: 'https://www.youtube.com/@BludHound420' },
      { label: '📸 Instagram', handle: '@bludhound420', url: 'https://www.instagram.com/bludhound420' },
    ],
    latestClips,
    founderPosts,
    clipOfWeek: clipOfWeekState(viewer),
  });
});

/* ---------------- watch party (state; sockets below) ---------------- */
function partyStateFor() {
  const p = db.partyState;
  if (!p) return null;
  const host = findUser(p.hostId);
  return {
    videoId: p.videoId, title: p.title, hostId: p.hostId,
    hostName: host ? host.displayName : 'a departed wolf',
    playing: p.playing,
    /* Server-authoritative sync: position derives from the stored
     * start offset + updatedAt, so a late joiner seeks straight to
     * where the pack is. serverTime lets clients spot clock skew. */
    position: community.positionAt(p),
    updatedAt: p.updatedAt, serverTime: Date.now(),
  };
}
function serializeWatchQueue(viewer) {
  return community.sortQueue(db.community.watch.queue).map((item) => ({
    id: item.id, videoId: item.videoId, title: item.title,
    createdAt: item.createdAt,
    votes: community.queueVoteCount(item),
    myVote: !!(viewer && item.votes && item.votes[viewer.id]),
    addedBy: publicUser(findUser(item.addedById), viewer),
    mine: !!(viewer && viewer.id === item.addedById),
  }));
}
function partyPayload(viewer) {
  return {
    state: partyStateFor(),
    canHost: canHostParty(viewer),
    queue: serializeWatchQueue(viewer),
    skipVotes: Object.keys(db.community.watch.skipVotes || {}).length,
    skipNeeded: community.SKIP_VOTES_NEEDED,
    mySkipVote: !!(viewer && db.community.watch.skipVotes[viewer.id]),
    queueMax: community.QUEUE_MAX,
    queuePerUser: community.QUEUE_PER_USER,
  };
}
function emitParty() {
  /* Per-socket payload: canHost / myVote / mySkipVote are viewer-relative. */
  for (const [, sock] of io.sockets.sockets) {
    if (sock.rooms.has('party')) sock.emit('party:state', partyPayload(sock.user));
  }
}
/** Advance to the next queued video (or clear the screen). */
function advanceWatchParty() {
  db.partyState = community.advanceParty(db.community.watch);
  if (db.partyState) {
    const host = findUser(db.partyState.hostId);
    if (host && host.role !== 'bot') {
      host.stats.watchPartyHosts = (host.stats.watchPartyHosts || 0) + 1;
      game.checkBadges(host);
    }
  }
  store.save();
  emitParty();
  return db.partyState;
}
function canHostParty(user) {
  if (!user) return false;
  if (user.role === 'founder' || user.role === 'moderator') return true;
  return !!db.partyState && db.partyState.hostId === user.id;
}
app.get('/api/party', optionalAuth, (req, res) => {
  const viewer = req.user && !req.user.banned ? req.user : null;
  res.json(partyPayload(viewer));
});
/* Queue a YouTube video. Strict host validation server-side; if the
 * screen is dark the queued video starts immediately (you host). */
app.post('/api/party/queue', requireAuth, (req, res) => {
  const videoId = community.parseYouTubeUrl(req.body && req.body.youtube);
  if (!videoId) {
    return res.status(400).json({ error: 'Only YouTube links can queue in the Watch Party (youtube.com / youtu.be).' });
  }
  const watch = db.community.watch;
  if (db.partyState && db.partyState.videoId === videoId) {
    return res.status(409).json({ error: 'That video is already on the party screen.' });
  }
  if (watch.queue.some((i) => i.videoId === videoId)) {
    return res.status(409).json({ error: 'That video is already in the queue — vote for it instead.' });
  }
  if (watch.queue.length >= community.QUEUE_MAX) {
    return res.status(409).json({ error: 'The queue is full (' + community.QUEUE_MAX + ' videos).' });
  }
  if (watch.queue.filter((i) => i.addedById === req.user.id).length >= community.QUEUE_PER_USER) {
    return res.status(429).json({ error: 'You already have ' + community.QUEUE_PER_USER + ' videos queued — let the pack pick too.' });
  }
  const title = cleanText(req.body && req.body.title, 120) || 'Watch Party pick';
  const guardian = guardianCheck(title, guardianOptsFor(req.user, title));
  if (guardianBlockedHttp(req, res, guardian)) return;
  const item = {
    id: uid('wpq_'), videoId, title, addedById: req.user.id,
    createdAt: Date.now(), votes: {},
  };
  watch.queue.push(item);
  req.user.stats.watchQueued = (req.user.stats.watchQueued || 0) + 1;
  const newBadges = game.checkBadges(req.user);
  store.save();
  guardianFlag('watch-queue', item.id, req.user, title, guardian);
  let started = false;
  if (!db.partyState) { advanceWatchParty(); started = true; }
  else emitParty();
  res.status(201).json({ ok: true, started, newBadges, ...partyPayload(req.user) });
});
app.post('/api/party/queue/:id/vote', requireAuth, (req, res) => {
  const item = db.community.watch.queue.find((i) => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Queued video not found.' });
  if (!item.votes || typeof item.votes !== 'object') item.votes = {};
  if (item.votes[req.user.id]) delete item.votes[req.user.id];
  else item.votes[req.user.id] = true;
  store.save();
  emitParty();
  res.json({ ok: true, ...partyPayload(req.user) });
});
app.delete('/api/party/queue/:id', requireAuth, (req, res) => {
  const item = db.community.watch.queue.find((i) => i.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Queued video not found.' });
  if (item.addedById !== req.user.id && !canHostParty(req.user)) {
    return res.status(403).json({ error: 'Only the wolf who queued it (or the host/staff) can pull it.' });
  }
  db.community.watch.queue = db.community.watch.queue.filter((i) => i.id !== item.id);
  store.save();
  emitParty();
  res.json({ ok: true, ...partyPayload(req.user) });
});
/* Skip voting: SKIP_VOTES_NEEDED wolves (or the host/staff via /next)
 * move the party to the next queued video. */
app.post('/api/party/skip', requireAuth, (req, res) => {
  if (!db.partyState) return res.status(400).json({ error: 'Nothing is playing to skip.' });
  const watch = db.community.watch;
  if (watch.skipVotes[req.user.id]) delete watch.skipVotes[req.user.id];
  else watch.skipVotes[req.user.id] = true;
  const votes = Object.keys(watch.skipVotes).length;
  let skipped = false;
  if (votes >= community.SKIP_VOTES_NEEDED) { advanceWatchParty(); skipped = true; }
  else { store.save(); emitParty(); }
  res.json({ ok: true, skipped, ...partyPayload(req.user) });
});
app.post('/api/party/next', requireAuth, (req, res) => {
  if (!db.partyState) return res.status(400).json({ error: 'Nothing is playing.' });
  if (!canHostParty(req.user)) {
    return res.status(403).json({ error: 'Only the host (or staff) can skip instantly — vote to skip instead.' });
  }
  advanceWatchParty();
  res.json({ ok: true, ...partyPayload(req.user) });
});

/* ---------------- admin (Founder console) ---------------- */
app.get('/api/admin/settings', requireAuth, requireFounder, (req, res) => {
  res.json({ settings: db.settings });
});

app.patch('/api/admin/settings', requireAuth, requireFounder, (req, res) => {
  const s = db.settings;
  const b = req.body;
  if (typeof b.siteName === 'string' && cleanText(b.siteName, 40)) s.siteName = cleanText(b.siteName, 40);
  if (typeof b.announcement === 'string') s.announcement = cleanText(b.announcement, 300);
  if (typeof b.signupsOpen === 'boolean') s.signupsOpen = b.signupsOpen;
  if (typeof b.profanityMask === 'boolean') s.profanityMask = b.profanityMask;
  if (typeof b.liveManual === 'boolean') {
    s.liveManual = b.liveManual;
    securityLog('live_toggle', req.user.username + ' set manual live banner ' + (b.liveManual ? 'ON' : 'OFF'));
  }
  if (typeof b.liveTitle === 'string') s.liveTitle = cleanText(b.liveTitle, 100);
  if ('gameNight' in b) {
    if (b.gameNight === null) s.gameNight = null;
    else if (b.gameNight && !Number.isNaN(Date.parse(b.gameNight.at))) {
      s.gameNight = { label: cleanText(b.gameNight.label, 80) || 'Game Night', at: new Date(b.gameNight.at).toISOString() };
    } else return res.status(400).json({ error: 'Game Night needs a valid date/time.' });
  }
  if ('songOfDay' in b) {
    if (b.songOfDay === null) s.songOfDay = null;
    else {
      const yt = youtubeId((b.songOfDay && b.songOfDay.youtube) || '');
      if (!yt) return res.status(400).json({ error: 'Song of the Day needs a YouTube link.' });
      s.songOfDay = { title: cleanText(b.songOfDay.title, 120) || 'Song of the Day', youtubeId: yt };
    }
  }
  store.save();
  securityLog('settings', req.user.username + ' updated site settings');
  res.json({ settings: s });
});

/* ---------------- Pack Guardian: settings + mod queue ---------------- */
app.get('/api/admin/automod', requireAuth, requireFounder, (req, res) => {
  res.json({
    automod: automodSettings(), wordlistSize: automod.PROFANITY.length,
    botStats: db.botStats || { welcomes: 0, mottoPosts: 0, weeklyQuestPosts: 0 },
  });
});

app.put('/api/admin/automod', requireAuth, requireFounder, (req, res) => {
  const b = req.body || {};
  const boolKeys = ['enabled', 'profanity', 'linkGuard', 'floodGuard', 'autoApproveEmotes', 'welcomeBot', 'mottoBot', 'releasesBot', 'weeklyQuestBot',
    'dailyTriviaBot', 'howlBot', 'spotlightBot', 'recapBot', 'anniversaryBot', 'clipWeekBot', 'bloodMoonBot',
    'lotteryBot', 'bossBot', 'treasureBot', 'auctionBot',
    'quoteBot', 'gamingHistoryBot', 'weatherBot', 'welcomeQuests', 'inactiveNudgeBot', 'weeklyPollBot',
    'newYearBot', 'talentShowBot', 'hypeBot', 'luckyHowlBot', 'founderMessageBot'];
  for (const k of boolKeys) {
    if (k in b && typeof b[k] !== 'boolean') {
      return res.status(400).json({ error: 'Setting "' + k + '" must be true or false.' });
    }
  }
  if ('mode' in b && !['flag', 'strict'].includes(b.mode)) {
    return res.status(400).json({ error: 'Mode must be "flag" or "strict".' });
  }
  for (const k of ['flagThreshold', 'blockThreshold']) {
    if (k in b && (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 100)) {
      return res.status(400).json({ error: 'Setting "' + k + '" must be a whole number 0–100.' });
    }
  }
  const next = automodSettings();
  for (const k of boolKeys) if (k in b) next[k] = b[k];
  if ('mode' in b) next.mode = b.mode;
  for (const k of ['flagThreshold', 'blockThreshold']) if (k in b) next[k] = b[k];
  db.automod = next;
  store.save();
  securityLog('automod_settings', req.user.username + ' updated Pack Guardian settings');
  res.json({ automod: automodSettings() });
});

/** Guardian recommendation for a pending emote (name checks). */
function guardianEmoteCheck(emote) {
  const taken = db.emotes.filter((e) => e.id !== emote.id).map((e) => e.name);
  return automod.checkEmoteName(emote.name, taken, automodSettings());
}
/** The text behind a report target, for the Guardian to scan ('' if none). */
function reportTargetText(report) {
  if (report.targetType === 'post') {
    const p = findPost(report.targetId);
    return p ? { text: p.text, authorId: p.authorId } : { text: '', authorId: null };
  }
  if (report.targetType === 'comment') {
    const c = db.comments.find((x) => x.id === report.targetId);
    return c ? { text: c.text, authorId: c.authorId } : { text: '', authorId: null };
  }
  if (report.targetType === 'message') {
    for (const cid of Object.keys(db.messages || {})) {
      const m = db.messages[cid].find((x) => x.id === report.targetId);
      if (m) return { text: m.text, authorId: m.authorId };
    }
  }
  return { text: '', authorId: report.targetType === 'user' ? report.targetId : null };
}
function serializeQueueItem(item, viewer) {
  return { ...item, author: item.authorId ? publicUser(findUser(item.authorId), viewer) : null };
}

/* Unified mod queue: native Guardian flags + pending emotes + open reports,
 * the latter two merged live with a Guardian recommendation attached. */
app.get('/api/mod/queue', requireAuth, requireMod, (req, res) => {
  const s = automodSettings();
  const items = db.modQueue.map((it) => serializeQueueItem({ ...it, source: 'guardian' }, req.user));
  for (const e of db.emotes.filter((x) => x.status === 'pending')) {
    const chk = guardianEmoteCheck(e);
    items.push({
      id: 'emote:' + e.id, source: 'emote', kind: 'emote', refId: e.id,
      authorId: e.submittedBy, summary: ':' + e.name + ':', image: e.image, name: e.name,
      score: null, reasons: chk.reasons, ai: chk, status: 'pending', createdAt: e.createdAt,
      author: e.submittedBy ? publicUser(findUser(e.submittedBy), req.user) : null,
    });
  }
  for (const r of db.reports.filter((x) => x.status === 'open')) {
    const { text, authorId } = reportTargetText(r);
    const a = s.enabled ? automod.analyze(text || '', s) : { score: 0, reasons: [] };
    const verdict = !text ? 'keep'
      : a.score >= s.blockThreshold ? 'remove' : a.score >= s.flagThreshold ? 'remove' : 'keep';
    const confidence = !text ? 'medium' : a.score === 0 || a.score >= s.blockThreshold ? 'high' : 'medium';
    items.push({
      id: 'report:' + r.id, source: 'report', kind: 'report', refId: r.id,
      authorId, summary: cleanText(text || r.reason || '', 160), score: text ? a.score : null,
      reasons: text ? a.reasons : ['No content to scan — review manually'],
      ai: { verdict, confidence, reasons: text ? a.reasons : ['No content to scan — review manually'] },
      status: 'pending', createdAt: r.createdAt, targetType: r.targetType, reason: r.reason || '',
      author: authorId ? publicUser(findUser(authorId), req.user) : null,
      reporter: r.reporterId ? publicUser(findUser(r.reporterId), req.user) : null,
    });
  }
  items.sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.createdAt - a.createdAt);
  const stats = {
    pending: items.filter((i) => i.status === 'pending').length,
    flagged: db.modQueue.length,
    blocked: db.automod.blockedCount || 0,
  };
  res.json({ items, stats });
});

app.post('/api/mod/queue/:id/resolve', requireAuth, requireMod, (req, res) => {
  const action = req.body && req.body.action;
  if (!['dismiss', 'remove'].includes(action)) {
    return res.status(400).json({ error: 'Action must be "dismiss" or "remove".' });
  }
  const item = db.modQueue.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Queue item not found.' });
  if (item.status !== 'pending') return res.status(400).json({ error: 'That item is already resolved.' });
  if (action === 'remove') deleteQueuedContent(item);
  item.status = action === 'remove' ? 'removed' : 'dismissed';
  item.resolvedBy = req.user.id;
  item.resolvedAt = Date.now();
  store.save();
  securityLog('automod_resolve', req.user.username + ' ' + action + ' ' + item.kind + ' ' + item.id);
  res.json({ ok: true, item: serializeQueueItem(item, req.user) });
});

app.post('/api/admin/channels', requireAuth, requireFounder, (req, res) => {
  const name = cleanText(req.body.name, 40);
  if (!name) return res.status(400).json({ error: 'Name the channel.' });
  const channel = {
    id: uid('chan_'), name, emoji: cleanText(req.body.emoji, 4) || '💬',
    topic: cleanText(req.body.topic, 160), hidden: false,
    gate: req.body.gate === '21+' ? '21+' : null,
    order: db.channels.length,
  };
  db.channels.push(channel);
  db.messages[channel.id] = [];
  store.save();
  securityLog('channel_create', name);
  res.status(201).json({ channel });
});

app.patch('/api/admin/channels/:id', requireAuth, requireFounder, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel) return res.status(404).json({ error: 'Channel not found.' });
  const b = req.body;
  if (typeof b.name === 'string' && cleanText(b.name, 40)) channel.name = cleanText(b.name, 40);
  if (typeof b.emoji === 'string') channel.emoji = cleanText(b.emoji, 4) || channel.emoji;
  if (typeof b.topic === 'string') channel.topic = cleanText(b.topic, 160);
  if (typeof b.hidden === 'boolean') channel.hidden = b.hidden;
  if ('gate' in b) channel.gate = b.gate === '21+' ? '21+' : null;
  if (Number.isInteger(b.order)) channel.order = b.order;
  store.save();
  res.json({ channel });
});

app.delete('/api/admin/channels/:id', requireAuth, requireFounder, (req, res) => {
  const channel = findChannel(req.params.id);
  if (!channel) return res.status(404).json({ error: 'Channel not found.' });
  db.channels = db.channels.filter((c) => c.id !== channel.id);
  db.posts = db.posts.filter((p) => p.channelId !== channel.id);
  db.polls = db.polls.filter((p) => p.channelId !== channel.id);
  delete db.messages[channel.id];
  store.save();
  securityLog('channel_delete', channel.name);
  res.json({ ok: true });
});

app.get('/api/admin/users', requireAuth, requireFounder, (req, res) => {
  res.json({
    users: db.users.map((u) => ({
      ...publicUser(u, req.user), banned: u.banned, coins: u.coins, points: u.points, createdAt: u.createdAt,
    })),
  });
});

app.patch('/api/admin/users/:id/role', requireAuth, requireFounder, (req, res) => {
  const target = findUser(req.params.id);
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (target.role === 'founder') return res.status(400).json({ error: 'The Founder can never be demoted.' });
  if (!['member', 'moderator'].includes(req.body.role)) return res.status(400).json({ error: 'Role must be member or moderator.' });
  target.role = req.body.role;
  store.save();
  securityLog('role', target.username + ' -> ' + target.role);
  res.json({ user: publicUser(target, req.user) });
});

app.patch('/api/admin/users/:id/ban', requireAuth, requireFounder, (req, res) => {
  const target = findUser(req.params.id);
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (target.role === 'founder') return res.status(400).json({ error: 'The Founder can never be banned.' });
  target.banned = !!req.body.banned;
  store.save();
  securityLog(target.banned ? 'ban' : 'unban', target.username);
  res.json({ user: publicUser(target, req.user), banned: target.banned });
});

/* Founder: gift a member a new pack nickname — a random name from a
 * style pool ({style:'pretty'|'epic'|'classic'}, or the original
 * {pretty:true} / empty body for pretty) or an exact custom name
 * ({nickname}). The new name is auto-equipped so it shows right away;
 * the member can unequip it from their profile, and they get a
 * notification either way. */
app.patch('/api/admin/users/:id/nickname', requireAuth, requireFounder, (req, res) => {
  const target = findUser(req.params.id);
  if (!target) return res.status(404).json({ error: 'Member not found.' });
  if (target.role === 'bot') return res.status(400).json({ error: 'The bot wears no pack nickname.' });
  const b = req.body || {};
  let name;
  if (typeof b.nickname === 'string' && b.nickname.trim()) {
    name = b.nickname.trim();
    if (!/^[A-Za-z][A-Za-z0-9]{1,23}$/.test(name)) {
      return res.status(400).json({ error: 'Nickname must be 2–24 letters/numbers, starting with a letter.' });
    }
    const clash = db.users.some((x) => x.id !== target.id && x.nickname && x.nickname.toLowerCase() === name.toLowerCase());
    if (clash) return res.status(400).json({ error: 'That nickname is already taken.' });
  } else if (b.style !== undefined && b.style !== null && b.style !== '') {
    if (!['pretty', 'epic', 'classic'].includes(b.style)) {
      return res.status(400).json({ error: 'Style must be pretty, epic or classic.' });
    }
    name = generateForStyle(b.style, takenNicknames(target.id));
  } else {
    name = nicknames.generatePrettyNickname(takenNicknames(target.id));
  }
  target.nickname = name;
  target.nicknameEquipped = true;
  store.save();
  securityLog('nickname', req.user.username + ' set ' + target.username + "'s pack nickname to " + name);
  notifyUser(target.id, 'nickname', '✨ The Founder gifted you a new pack nickname: "' + name + '" — it is equipped on your profile now.', req.user.id, null);
  res.json({ user: publicUser(target, req.user), nickname: name });
});

app.post('/api/admin/posts/:id/spotlight', requireAuth, requireFounder, (req, res) => {
  const post = findPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Post not found.' });
  db.settings.spotlightPostId = post.id;
  store.save();
  res.json({ ok: true });
});

app.delete('/api/admin/spotlight', requireAuth, requireFounder, (req, res) => {
  db.settings.spotlightPostId = null;
  store.save();
  res.json({ ok: true });
});

app.get('/api/admin/reports', requireAuth, requireMod, (req, res) => {
  const list = db.reports.slice().sort((a, b) => b.createdAt - a.createdAt).map((r) => ({
    ...r, reporter: publicUser(findUser(r.reporterId), req.user),
  }));
  res.json({ reports: list });
});

app.post('/api/admin/reports/:id/dismiss', requireAuth, requireMod, (req, res) => {
  const report = db.reports.find((r) => r.id === req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  report.status = 'dismissed';
  store.save();
  res.json({ ok: true });
});

app.post('/api/admin/reports/:id/delete-content', requireAuth, requireMod, (req, res) => {
  const report = db.reports.find((r) => r.id === req.params.id);
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  if (report.targetType === 'post') {
    db.posts = db.posts.filter((p) => p.id !== report.targetId);
    db.comments = db.comments.filter((c) => c.postId !== report.targetId);
  } else if (report.targetType === 'comment') {
    db.comments = db.comments.filter((c) => c.id !== report.targetId);
  } else if (report.targetType === 'message') {
    for (const cid of Object.keys(db.messages)) {
      db.messages[cid] = db.messages[cid].filter((m) => m.id !== report.targetId);
    }
  }
  report.status = 'actioned';
  store.save();
  securityLog('report_action', report.targetType + ' ' + report.targetId + ' deleted by ' + req.user.username);
  res.json({ ok: true });
});

app.get('/api/admin/security-log', requireAuth, requireFounder, (req, res) => {
  res.json({ log: db.securityLog.slice(-200).reverse() });
});

/* Emote moderation queue (Founder + Mods). */
app.get('/api/admin/emotes', requireAuth, requireMod, (req, res) => {
  const list = db.emotes.slice().sort((a, b) => b.createdAt - a.createdAt).map((e) => ({
    ...e, submitter: publicUser(findUser(e.submittedBy), req.user),
  }));
  res.json({ emotes: list });
});

app.post('/api/admin/emotes/:id/approve', requireAuth, requireMod, (req, res) => {
  const emote = db.emotes.find((e) => e.id === req.params.id);
  if (!emote) return res.status(404).json({ error: 'Emote not found.' });
  emote.status = 'approved';
  store.save();
  securityLog('emote_approve', emote.name + ' by ' + req.user.username);
  res.json({ ok: true, emote });
});

/* Suggestion triage (Founder). */
app.patch('/api/admin/suggestions/:id', requireAuth, requireFounder, (req, res) => {
  const s = db.suggestions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Suggestion not found.' });
  if (!['open', 'planned', 'done', 'dismissed'].includes(req.body.status)) {
    return res.status(400).json({ error: 'Status must be open, planned, done or dismissed.' });
  }
  s.status = req.body.status;
  store.save();
  res.json({ suggestion: serializeSuggestion(s, req.user) });
});

/* Force a fresh Kick live check (Founder). */
app.post('/api/admin/live-check', requireAuth, requireFounder, asyncRoute(async (req, res) => {
  await checkKickLive();
  res.json({ live: liveState() });
}));

/* ---------------- Socket.IO: live chat + lounge signaling ---------------- */
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

io.use((socket, next) => {
  const cookies = parseCookies(socket.handshake.headers.cookie);
  const user = userFromToken(cookies[SESSION_COOKIE]);
  if (!user) return next(new Error('unauthorized'));
  if (user.banned) return next(new Error('banned'));
  socket.user = user;
  next();
});

const loungePeers = new Map(); // socketId -> {userId, username, displayName, role, mode}
const onlineCounts = new Map(); // userId -> live socket count (presence for member dots)

const partyChat = []; // in-memory Watch Party side-chat (last 50, not persisted)

io.on('connection', (socket) => {
  const user = socket.user;
  socket.join('user:' + user.id); // personal room for DM notifications
  onlineCounts.set(user.id, (onlineCounts.get(user.id) || 0) + 1);
  touchActivity(user);

  socket.on('chat:join', (channelId) => {
    const channel = findChannel(channelId);
    if (!channel || !canSeeChannel(channel, user)) return;
    socket.join('chan:' + channel.id);
    const anonymous = isAnonChannel(channel);
    const history = (db.messages[channel.id] || [])
      .filter((m) => !isHiddenAuthor(m.authorId, user))
      .slice(-50)
      .map((m) => ({
        id: m.id, text: m.text, createdAt: m.createdAt,
        author: m.authorId === 'system' ? authorFor(m.authorId, user)
          : maskedAuthor(m.authorId, user, anonymous),
      }));
    socket.emit('chat:history', { channelId: channel.id, messages: history });
  });

  let lastChatAt = 0;
  const chatBurst = []; // timestamps of this user's recent sends (Pack Guardian flood watch)
  const confessionChatAt = []; // Confession Den chat rate limit (this socket)
  socket.on('chat:send', (payload) => {
    const now = Date.now();
    if (now - lastChatAt < 250) return; // gentle anti-flood
    lastChatAt = now;
    const channel = findChannel(payload && payload.channelId);
    if (!channel || !canSeeChannel(channel, user)) return;
    let text = cleanText(payload && payload.text, 500);
    if (!text) return;
    const anonymous = isAnonChannel(channel);
    if (anonymous) {
      while (confessionChatAt.length && now - confessionChatAt[0] > 5 * 60 * 1000) confessionChatAt.shift();
      if (confessionChatAt.length >= 5) {
        socket.emit('chat:blocked', { error: '🎭 Confession Den chat slows down: 5 messages per 5 minutes.' });
        return;
      }
      confessionChatAt.push(now);
    }
    /* Pack Guardian: score the RAW text; >6 sends in 5s feeds a flood signal. */
    while (chatBurst.length && now - chatBurst[0] > 5000) chatBurst.shift();
    chatBurst.push(now);
    /* Dice roller: /roll lines never post as chat — the server rolls
     * and announces the result as a system message for the whole room.
     * A malformed roll whispers the usage back to the roller only. */
    if (diceLib.isRollCommand(text)) {
      const spec = diceLib.parseRoll(text);
      if (spec.error) {
        socket.emit('chat:blocked', { error: spec.error });
        return;
      }
      const result = diceLib.rollDice(spec);
      user.stats.chats += 1;
      if (result.crit) {
        user.stats.nat20s = (user.stats.nat20s || 0) + 1;
        bumpWeeklyQuest(user, 'nat20s');
      }
      grantPetXp(user, petsLib.CHAT_XP, { chat: true });
      bumpPackQuest(user, 'chats');
      const newBadges = game.checkBadges(user);
      store.saveSoon();
      postSystemMessage(channel.id, diceLib.formatRoll(user.displayName, spec, result));
      if (newBadges.length) socket.emit('howl:mine', { newBadges });
      return;
    }
    /* Coinflip: /coinflip, /coinflip heads, /coinflip heads 25.
     * Staked flips are server-resolved with daily caps (doCoinflip). */
    if (diceLib.isCoinflipCommand(text)) {
      const spec = diceLib.parseCoinflip(text);
      if (spec.error) {
        socket.emit('chat:blocked', { error: spec.error });
        return;
      }
      const out = doCoinflip(user, spec.call, spec.stake);
      if (out.error) {
        socket.emit('chat:blocked', { error: out.error });
        return;
      }
      user.stats.chats += 1;
      grantPetXp(user, petsLib.CHAT_XP, { chat: true });
      bumpPackQuest(user, 'chats');
      store.save();
      let line = diceLib.formatCoinflip(user.displayName, out.result, out.call);
      if (out.stake > 0) {
        line += out.won
          ? ' Staked ' + out.stake + '🪙, won ' + out.payout + '🪙!'
          : ' Staked ' + out.stake + '🪙 — gone to the moon.';
      }
      postSystemMessage(channel.id, line);
      socket.emit('howl:mine', { coins: out.coins, newBadges: out.newBadges });
      return;
    }
    /* Magic 8-ball: /8ball will we win tonight? */
    if (diceLib.isEightBallCommand(text)) {
      const question = diceLib.eightBallQuestion(text);
      if (!question) {
        socket.emit('chat:blocked', { error: diceLib.EIGHT_BALL_USAGE });
        return;
      }
      user.stats.chats += 1;
      grantPetXp(user, petsLib.CHAT_XP, { chat: true });
      bumpPackQuest(user, 'chats');
      store.saveSoon();
      postSystemMessage(channel.id, '🎱 ' + user.displayName + ' asks: "' +
        question.slice(0, 200) + '" — ' + diceLib.eightBallAnswer());
      return;
    }
    /* Snowball fights: /snowball @username — winter only, no coins,
     * daily cap + cooldown, never in the anonymous Confession Den. */
    if (winter.isSnowballCommand(text)) {
      if (anonymous) {
        socket.emit('chat:blocked', { error: '🎭 No snowballs in the Confession Den — anonymity first. Try The Lobby!' });
        return;
      }
      if (!winter.isSnowballSeason(now)) {
        socket.emit('chat:blocked', { error: '☀️ Snowball season is December–February. The pack throws again when the snow returns!' });
        return;
      }
      const spec = winter.parseSnowball(text);
      if (spec.error) {
        socket.emit('chat:blocked', { error: spec.error });
        return;
      }
      const target = findUserByName(spec.target);
      if (!target || target.banned || target.role === 'bot') {
        socket.emit('chat:blocked', { error: '❄️ No wolf named @' + spec.target + ' in the den.' });
        return;
      }
      if (target.id === user.id) {
        socket.emit('chat:blocked', { error: '❄️ No snowballing yourself — pick a packmate!' });
        return;
      }
      if (!user.snowball || user.snowball.date !== dayKey()) {
        user.snowball = { date: dayKey(), count: 0, lastAt: 0 };
      }
      if (user.snowball.count >= winter.SNOWBALL_DAILY_CAP) {
        socket.emit('chat:blocked', { error: '❄️ Out of snowballs for today (' + winter.SNOWBALL_DAILY_CAP + '/day) — fresh powder tomorrow!' });
        return;
      }
      if (now - (user.snowball.lastAt || 0) < winter.SNOWBALL_COOLDOWN_MS) {
        socket.emit('chat:blocked', { error: '❄️ Packing the next snowball… give it a minute.' });
        return;
      }
      user.snowball.count += 1;
      user.snowball.lastAt = now;
      user.stats.chats += 1;
      user.stats.snowballsThrown = (user.stats.snowballsThrown || 0) + 1;
      const thrown = winter.throwSnowball();
      if (thrown.hit) {
        user.stats.snowballHits = (user.stats.snowballHits || 0) + 1;
        notifyUser(target.id, 'snowball', '❄️ ' + user.displayName + ' just snowballed you in ' + channel.name + '!', user.id, null);
      }
      grantPetXp(user, petsLib.CHAT_XP, { chat: true });
      bumpPackQuest(user, 'chats');
      bumpWinterActivity(user, 'chat');
      const newBadges = game.checkBadges(user);
      store.saveSoon();
      postSystemMessage(channel.id, thrown.hit
        ? '❄️ ' + user.displayName + ' launches a snowball at ' + target.displayName + ' — HIT! ' + thrown.flavor + '. ☃️'
        : '❄️ ' + user.displayName + ' launches a snowball at ' + target.displayName + ' — MISS! ' + thrown.flavor + '.');
      if (newBadges.length) socket.emit('howl:mine', { newBadges });
      return;
    }
    const guardian = guardianCheck(text, guardianOptsFor(user, text, { flood: chatBurst.length > 6 }));
    const gSettings = automodSettings();
    if (gSettings.enabled && gSettings.mode === 'strict' && guardian.action === 'block') {
      db.automod.blockedCount = (db.automod.blockedCount || 0) + 1;
      store.save();
      securityLog('automod_block', user.username + ' chat blocked (' + guardian.score + '): ' + guardian.reasons.join('; '));
      socket.emit('chat:blocked', { error: '🛡️ Pack Guardian blocked that — ' + (guardian.reasons[0] || 'it looks like spam or abuse.') });
      return;
    }
    if (db.settings.profanityMask) text = maskProfanity(text);
    const msg = { id: uid('msg_'), authorId: user.id, text, createdAt: now };
    if (!db.messages[channel.id]) db.messages[channel.id] = [];
    db.messages[channel.id].push(msg);
    if (db.messages[channel.id].length > 2000) {
      db.messages[channel.id].splice(0, db.messages[channel.id].length - 2000);
    }
    user.stats.chats += 1;
    grantPetXp(user, petsLib.CHAT_XP, { chat: true });
    bumpWelcomeChain(user, 'chats');
    touchActivity(user);
    reward(store, user, { coins: 1, points: 1, reason: 'chat', metric: 'chats' });
    bumpPackQuest(user, 'chats');
    bumpBossDamage(user, 'chat');
    bumpWinterActivity(user, 'chat');
    store.saveSoon();
    /* Anonymous channel: staff sockets get the real author (moderation),
     * everyone else gets the Anonymous Wolf — two emits, one room each. */
    const out = { id: msg.id, text: msg.text, createdAt: msg.createdAt, author: anonymous ? ANON_AUTHOR : publicUser(user, user) };
    if (anonymous) {
      const staffOut = { ...out, author: publicUser(user, user) };
      for (const [, other] of io.sockets.sockets) {
        if (!other.rooms.has('chan:' + channel.id)) continue;
        other.emit('chat:message', {
          channelId: channel.id,
          message: isStaff(other.user) ? staffOut : out,
        });
      }
    } else {
      io.to('chan:' + channel.id).emit('chat:message', { channelId: channel.id, message: out });
    }
    const dupReasons = noteDuplicate(user.id, text, channel.id);
    guardianFlagWithDup('chat', msg.id, user, msg.text, guardian, dupReasons);
    if (!anonymous) notifyMentions(msg.text, user, channel.id, 'chat in ' + channel.name);
    triviaCheckAnswer(channel.id, user, text);
    dailyTriviaCheck(channel, user, text);
  });

  /* --- The Pack Howl --- */
  let lastHowlAt = 0;
  socket.on('howl:press', () => {
    const now = Date.now();
    if (now - lastHowlAt < 300) return; // gentle anti-spam
    lastHowlAt = now;
    const today = dayKey();
    const h = user.howls;
    if (h.lastDate !== today) {
      const yesterday = dayKey(now - 24 * 3600 * 1000);
      h.streak = h.lastDate === yesterday ? h.streak + 1 : 1;
      h.lastDate = today;
    }
    h.total += 1;
    if (db.howl.daily.date !== today) db.howl.daily = { date: today, count: 0 };
    db.howl.daily.count += 1;
    db.howl.total += 1;
    const badges = game.checkBadges(user);
    store.saveSoon();
    io.emit('howl:update', { total: db.howl.total, today: db.howl.daily.count });
    socket.emit('howl:mine', { total: h.total, streak: h.streak, newBadges: badges });
  });

  /* --- Watch Party: synced YouTube room --- */
  socket.on('party:join', () => {
    socket.join('party');
    socket.emit('party:state', {
      ...partyPayload(user), chat: partyChat.slice(-50),
    });
  });

  socket.on('party:set', (payload) => {
    const yt = community.parseYouTubeUrl(payload && payload.youtube);
    if (!yt) {
      socket.emit('chat:blocked', { error: '🎬 Only YouTube links play in the Watch Party.' });
      return;
    }
    // With a video already set, only the host / Founder / Mods may change it.
    if (db.partyState && !canHostParty(user)) return;
    db.partyState = {
      videoId: yt, title: cleanText(payload && payload.title, 120) || 'Watch Party',
      hostId: user.id, playing: true, position: 0, updatedAt: Date.now(),
    };
    db.community.watch.skipVotes = {};
    user.stats.watchPartyHosts = (user.stats.watchPartyHosts || 0) + 1;
    game.checkBadges(user);
    store.saveSoon();
    emitParty();
  });
  /* Host's player ended: roll the queue. */
  socket.on('party:ended', () => {
    if (!db.partyState || !canHostParty(user)) return;
    advanceWatchParty();
  });

  socket.on('party:control', (payload) => {
    if (!db.partyState || !canHostParty(user) || !payload) return;
    const p = db.partyState;
    const now = Date.now();
    let pos = p.playing ? p.position + (now - p.updatedAt) / 1000 : p.position;
    if (payload.action === 'play') {
      p.playing = true;
      if (Number.isFinite(payload.position)) pos = payload.position;
    } else if (payload.action === 'pause') {
      p.playing = false;
      if (Number.isFinite(payload.position)) pos = payload.position;
    } else if (payload.action === 'seek') {
      if (!Number.isFinite(payload.position)) return;
      pos = payload.position;
    } else return;
    p.position = Math.max(0, pos);
    p.updatedAt = now;
    store.saveSoon();
    emitParty();
  });

  let lastPartyChatAt = 0;
  socket.on('party:chat', (payload) => {
    if (Date.now() - lastPartyChatAt < 500) return;
    lastPartyChatAt = Date.now();
    let text = cleanText(payload && payload.text, 300);
    if (!text) return;
    const guardian = guardianCheck(text, guardianOptsFor(user, text));
    const gSettings = automodSettings();
    if (gSettings.enabled && gSettings.mode === 'strict' && guardian.action === 'block') {
      socket.emit('chat:blocked', { error: '🛡️ Pack Guardian blocked that — ' + (guardian.reasons[0] || 'it looks like spam or abuse.') });
      return;
    }
    if (db.settings.profanityMask) text = maskProfanity(text);
    guardianFlag('party-chat', null, user, text, guardian);
    const m = { id: uid('pmsg_'), text, createdAt: Date.now(), author: publicUser(user, user) };
    partyChat.push(m);
    if (partyChat.length > 50) partyChat.splice(0, partyChat.length - 50);
    io.to('party').emit('party:chat', { message: m });
  });

  /* Clan Houses: join your house room for live clan chat. */
  socket.on('clan:join', (clanId) => {
    const clan = clanForMember(clanId, user);
    if (!clan) return;
    socket.join('clan:' + clan.id);
    const history = (db.community.clanMessages[clan.id] || [])
      .filter((m) => !isHiddenAuthor(m.authorId, user))
      .slice(-50)
      .map((m) => serializeClanMessage(m, user));
    socket.emit('clan:history', { clanId: clan.id, messages: history });
  });

  socket.on('chat:delete', (payload) => {
    if (user.role !== 'founder' && user.role !== 'moderator') return;
    const channel = findChannel(payload && payload.channelId);
    if (!channel || !db.messages[channel.id]) return;
    db.messages[channel.id] = db.messages[channel.id].filter((m) => m.id !== payload.messageId);
    store.saveSoon();
    io.to('chan:' + channel.id).emit('chat:deleted', { channelId: channel.id, messageId: payload.messageId });
  });

  /* --- Voice & Video Lounge (BETA): WebRTC signaling relay --- */
  socket.on('lounge:join', (payload) => {
    /* Join mode: 'voice' (mic only) or 'video' (default, mic + camera). */
    const mode = payload && payload.mode === 'voice' ? 'voice' : 'video';
    loungePeers.set(socket.id, { userId: user.id, username: user.username, displayName: user.displayName, role: user.role, mode });
    socket.join('lounge');
    const others = [...loungePeers.entries()]
      .filter(([id]) => id !== socket.id)
      .map(([id, p]) => ({ socketId: id, ...p }));
    socket.emit('lounge:peers', { peers: others });
    socket.to('lounge').emit('lounge:peer-joined', {
      socketId: socket.id, userId: user.id, username: user.username, displayName: user.displayName, role: user.role, mode,
    });
  });

  const relay = (event) => (payload) => {
    if (!payload || !payload.to) return;
    io.to(payload.to).emit(event, { from: socket.id, userId: user.id, username: user.username, sdp: payload.sdp, candidate: payload.candidate });
  };
  socket.on('rtc:offer', relay('rtc:offer'));
  socket.on('rtc:answer', relay('rtc:answer'));
  socket.on('rtc:ice', relay('rtc:ice'));
  /* Answerer asks the original offerer to re-offer with an ICE restart. */
  socket.on('rtc:restart-request', relay('rtc:restart-request'));

  const leaveLounge = () => {
    if (loungePeers.delete(socket.id)) {
      socket.to('lounge').emit('lounge:peer-left', { socketId: socket.id });
    }
  };
  socket.on('lounge:leave', leaveLounge);
  socket.on('disconnect', () => {
    const n = (onlineCounts.get(user.id) || 1) - 1;
    if (n <= 0) onlineCounts.delete(user.id); else onlineCounts.set(user.id, n);
    leaveLounge();
  });
});

/* ---------------- SPA fallback, themed 404 & start ---------------- */
const NOT_FOUND_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Lost in the Forest — Vantahowl</title>
<style>
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; text-align:center;
    color:#f5efe4; font-family:Georgia, 'Times New Roman', serif; padding:24px;
    background: radial-gradient(900px 520px at 50% -10%, rgba(225,6,44,.22), transparent 60%),
      radial-gradient(700px 500px at 85% 100%, rgba(46,90,52,.25), transparent 60%), #070604; }
  .card { max-width:520px; }
  .moon { font-size:64px; filter: drop-shadow(0 0 24px rgba(255,196,64,.55)); }
  h1 { letter-spacing:3px; margin:10px 0 6px; font-size:30px; }
  p { color:#b3a58f; line-height:1.6; font-family:system-ui, sans-serif; }
  a { display:inline-block; margin-top:14px; padding:12px 26px; border-radius:999px; color:#fff; text-decoration:none;
    font-family:system-ui, sans-serif; font-weight:700;
    background: linear-gradient(180deg, #ff2e4d, #e1062c 45%, #8f0420); box-shadow: 0 0 18px rgba(225,6,44,.45); }
  .trees { font-size:26px; letter-spacing:8px; opacity:.7; }
</style></head>
<body><div class="card">
  <div class="moon">🌕</div>
  <h1>YOU WANDERED OFF THE TRAIL</h1>
  <p>The path you followed fades into the crimson pines — there's no clearing here, traveler.
     The pack is back at the fire, where the howls are.</p>
  <a href="/">🐺 Back to Vantahowl</a>
  <p class="trees">🌲🌲🌲</p>
</div></body></html>`;

/* Browsers request /favicon.ico directly even though the page declares
 * /wolf.webp — serve the pack icon instead of a 404. */
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, 'public', 'wolf-icon-192.png')));

/* Unknown API routes: a clean JSON 404. Without this they fell through to
 * Express's default HTML error page ("Cannot GET /api/…"), which API
 * clients — including our own frontend helper — cannot parse. */
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

/* Global error handler: body-parser failures (malformed JSON → 400,
 * oversized payload → 413) and any unexpected throw land here. API
 * callers always get JSON with a sane status and a plain-language
 * message — never the default HTML error page, never a stack trace. */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error('server error:', err);
  if (res.headersSent) return;
  if (req.path.startsWith('/api/')) {
    const msg = status === 400 ? 'That request could not be read.'
      : status === 413 ? 'That message or upload is too large.'
      : status >= 500 ? 'Something broke on the server. Try again in a moment.'
      : 'Request failed.';
    return res.status(status).json({ error: msg });
  }
  if (status === 404) return res.status(404).type('html').send(NOT_FOUND_PAGE);
  return res.status(status).type('text').send('Something broke on the server. Try again in a moment.');
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/') || req.path.startsWith('/uploads/')) return next();
  if (req.path === '/') return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  res.status(404).type('html').send(NOT_FOUND_PAGE);
});

server.listen(PORT, () => {
  console.log('Vantahowl is howling on port ' + PORT + ' (data: ' + DATA_DIR + ')');
  /* Pin this week's Weekly Quest if the week turned while we slept
   * (no-op when already announced; lazy reads cover the rest). */
  ensureWeeklyQuest();
  /* Autopilot jobs whose moment came while we slept. */
  ensureAutopilot();
  /* Games jobs: Sunday lottery draw, boss spawn, treasure hint,
   * auction settlements that came due while we slept. */
  ensureGames();
  /* Weekly Pack Poll: announce this week's question if it turned. */
  try { ensureWeeklyPoll(); } catch (e) { console.error('weekly poll boot failed', e); }
  /* Winter Howl jobs that came due while we slept. */
  try { ensureWinter(); } catch (e) { console.error('winter boot failed', e); }
});
