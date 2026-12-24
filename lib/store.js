'use strict';
/*
 * Vantahowl JSON datastore.
 * - Single JSON file inside DATA_DIR (db.json).
 * - Writes are atomic: serialize to db.json.tmp, fsync, then rename over db.json.
 * - A rolling backup (db.json.bak) is refreshed on every successful write;
 *   on load, if db.json is missing/corrupt we fall back to the backup.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function uid(prefix) {
  return (prefix || '') + crypto.randomBytes(9).toString('hex');
}

function defaultData() {
  return {
    version: 1,
    settings: {
      siteName: 'Vantahowl',
      announcement: '',
      signupsOpen: true,
      profanityMask: false, // Donnie's call (2026-12-02): cussing is allowed, no masking by default
      gameNight: null, // { label, at } ISO instant
      songOfDay: null, // { title, youtubeId }
      spotlightPostId: null,
      liveManual: false, // Founder override for the "HOUNDY IS LIVE" banner
      liveTitle: '', // optional stream title shown on the live banner
    },
    users: [], // {id, username, displayName, passwordHash, dob, role, banned, createdAt, coins, points, weekly:{key,points}, dailyEarn:{date,amount}, badges:[], statusLine, accent, nickname, nicknameEquipped, vibe:{date,mood}, lastSpinDate, sprintBest, stats:{posts,comments,chats,giftsSent,giftsReceived,pollVotes,checkinDays:[]}, loginFails, lockedUntil}
    channels: [], // {id, name, emoji, topic, hidden, order}
    posts: [], // {id, channelId, authorId, text, image, youtubeId, createdAt, reactions:{emoji:[userId]}, gifts:[{id,fromId,emoji,name,price,at}]}
    comments: [], // {id, postId, authorId, text, createdAt}
    messages: {}, // channelId -> [{id, authorId, text, createdAt}] capped 1000
    polls: [], // {id, channelId, authorId, question, options:[{id,text}], votes:{userId:optionId}, createdAt, closed}
    ledger: [], // {id, userId, delta, reason, at}
    questProgress: [], // {userId, weekKey, questId, progress, claimed}
    dailyQuestProgress: [], // Pack Quests dailies — {userId, dayKey, questId, progress, claimed} — see lib/quests.js
    packQuestWeeks: [], // Pack Quests weekly record — {userId, weekKey, dailyClaims, claimed} — see lib/quests.js
    weeklyQuestProgress: [], // Weekly Quest (Quest Board) — {userId, weekKey, questId, progress, claimed, claimedAt} — see lib/weekly-quest.js
    weeklyQuest: { announcedWeek: '' }, // last weekKey the bot pinned to the Quest Board
    lfg: [], // {id, authorId, game, text, createdAt, expiresAt, filled}
    reports: [], // {id, reporterId, targetType, targetId, reason, status, createdAt}
    blocks: [], // {userId, blockedId}
    securityLog: [], // {at, event, detail} append-only, capped 1000
    dms: [], // {id, fromId, toId, text, createdAt, read}
    notifications: [], // {id, userId, type, text, fromId, refId, createdAt, read} — capped at latest 50 per user
    automod: { // Pack Guardian (built-in AI Mod) settings — see lib/automod.js
      enabled: true, mode: 'flag', profanity: false, linkGuard: true,
      floodGuard: true, autoApproveEmotes: false,
      welcomeBot: true, mottoBot: true, releasesBot: true, weeklyQuestBot: true, // Vantahowl Bot jobs
      flagThreshold: 40, blockThreshold: 75, blockedCount: 0,
    },
    botStats: { welcomes: 0, mottoPosts: 0, weeklyQuestPosts: 0 }, // Vantahowl Bot activity counters
    modQueue: [], // {id, kind, refId, authorId, summary, score, reasons, status, createdAt, resolvedBy, resolvedAt} — capped 200
    battles: [], // {id, round, postAId, postBId, votes:{userId:postId}, status, winnerPostId, prize, createdBy, createdAt, closedAt}
    jukebox: [], // {id, addedById, youtubeId, title, votes:{userId:true}, createdAt}
    events: [], // {id, title, kind, at, description, createdBy, rsvps:[userId], createdAt}
    emotes: [], // {id, name, image, submittedBy (null for built-ins), status:'pending'|'approved', builtin?, createdAt}
    suggestions: [], // {id, authorId, text, votes:{userId:true}, status:'open'|'planned'|'done'|'dismissed', createdAt}
    howl: { total: 0, daily: { date: '', count: 0 } }, // Pack Howl counters
    motto: { date: '', mottoIndex: -1, used: [] }, // Daily Pack Motto cycle — see lib/motto.js
    meta: { lastReleasePosted: null }, // newest patch-notes version the bot has posted — see lib/releases.js
    partyState: null, // {videoId, title, hostId, playing, position, updatedAt}
    tavern: null, // The Tavern Hearth — {level, lastKeeper, lastKeeperAt, updatedAt, keepers:{userId:ts}} — see lib/tavern.js
    duels: [], // Companion Duels history — {id, challengerId, defenderId, wager, win, payout, chance, at} capped 200 — see lib/duels.js
    community: null, // Community (v1.13.0) — {poll, kudosWall:[], clans:[], clanMessages:{}, watch:{queue:[],skipVotes:{}}} — see lib/community.js; server migrates
    games: null, // Games & Economy (v1.11.0) — {lottery, lastLottery, boss, treasure, auctions:[], races:[]} — see lib/games.js; server migrates
  };
}

class Store {
  constructor(dataDir) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.tmp = path.join(dataDir, 'db.json.tmp');
    this.bak = path.join(dataDir, 'db.json.bak');
    fs.mkdirSync(dataDir, { recursive: true });
    this.data = this._load();
    this._saveTimer = null;
  }

  _load() {
    for (const f of [this.file, this.bak]) {
      try {
        if (fs.existsSync(f)) {
          const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (parsed && typeof parsed === 'object' && Array.isArray(parsed.users)) {
            // shallow-merge with defaults so new fields appear on upgrade
            const d = defaultData();
            const merged = Object.assign(d, parsed);
            merged.settings = Object.assign(d.settings, parsed.settings || {});
            merged.automod = Object.assign(d.automod, parsed.automod || {});
            merged.motto = Object.assign(d.motto, parsed.motto || {});
            if (!Array.isArray(merged.modQueue)) merged.modQueue = [];
            return merged;
          }
        }
      } catch (e) {
        // fall through to next candidate / defaults
      }
    }
    return defaultData();
  }

  save() {
    const json = JSON.stringify(this.data);
    const fd = fs.openSync(this.tmp, 'w');
    try {
      fs.writeSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // keep the previous good file as the rolling backup
    try {
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.bak);
    } catch (e) { /* backup is best-effort */ }
    fs.renameSync(this.tmp, this.file);
  }

  /** Debounced save for high-frequency events (chat, reactions). */
  saveSoon() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      try { this.save(); } catch (e) { console.error('store save failed', e); }
    }, 250);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }
}

module.exports = { Store, defaultData, uid };
