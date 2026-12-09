'use strict';
/*
 * Pack Quests — daily missions for members (NOT the weekly quests in
 * lib/game.js, which rotate three-a-week and live behind /api/quests;
 * these live behind /api/pack-quests).
 *
 * Six small missions reset every server day (the same UTC dayKey() the
 * Daily Motto and Daily Spin use). Progress is bumped by the server's
 * real activity handlers (posts, chat, reactions, kudos, pet care, and
 * the bootstrap "visit"), and each finished mission is claimed exactly
 * once for Howl Coins + rank points. Claiming daily missions also feeds
 * one weekly quest: claim 5 dailies inside one ISO week (weekKey()) for
 * a bigger payout.
 *
 * State mirrors the weekly-quest house style (game.questRecord): flat
 * record arrays on the db —
 *   db.dailyQuestProgress: { userId, dayKey, questId, progress, claimed }
 *   db.packQuestWeeks:     { userId, weekKey, dailyClaims, claimed }
 * Records are created lazily and never deleted; a new day/week simply
 * starts matching against fresh records, which is what makes the reset
 * automatic.
 */
const { dayKey, weekKey } = require('./util');

const DAILY_QUESTS = [
  { id: 'pq-post', icon: '📝', label: 'Make a post', metric: 'posts', target: 1, coins: 15, points: 10 },
  { id: 'pq-chat', icon: '💬', label: 'Send 5 chat messages', metric: 'chats', target: 5, coins: 15, points: 10 },
  { id: 'pq-react', icon: '🔥', label: 'React to 3 posts', metric: 'reactions', target: 3, coins: 10, points: 5 },
  { id: 'pq-kudos', icon: '🌟', label: 'Give kudos to a packmate', metric: 'kudos', target: 1, coins: 10, points: 5 },
  { id: 'pq-pet', icon: '🐾', label: 'Care for your Pack Companion — feed, play or pet', metric: 'petCare', target: 1, coins: 15, points: 10 },
  { id: 'pq-visit', icon: '🌕', label: 'Visit the den today', metric: 'visit', target: 1, coins: 10, points: 5 },
];

/* The one weekly quest: claim WEEKLY_TARGET daily missions in a week. */
const WEEKLY_QUEST = {
  id: 'pq-weekly', icon: '👑',
  label: 'Pack Grinder — claim 5 daily quests this week',
  target: 5, coins: 100, points: 50,
};

function dailyQuestById(id) {
  return DAILY_QUESTS.find((q) => q.id === id) || null;
}

function ensureArrays(store) {
  if (!Array.isArray(store.data.dailyQuestProgress)) store.data.dailyQuestProgress = [];
  if (!Array.isArray(store.data.packQuestWeeks)) store.data.packQuestWeeks = [];
}

/** Today's record for one daily quest (created on first touch). */
function dailyRecord(store, user, questId, ts) {
  ensureArrays(store);
  const dk = dayKey(ts);
  let rec = store.data.dailyQuestProgress.find(
    (r) => r.userId === user.id && r.dayKey === dk && r.questId === questId);
  if (!rec) {
    rec = { userId: user.id, dayKey: dk, questId, progress: 0, claimed: false };
    store.data.dailyQuestProgress.push(rec);
  }
  return rec;
}

/** This week's Pack Grinder record (created on first touch). */
function weeklyRecord(store, user, ts) {
  ensureArrays(store);
  const wk = weekKey(ts);
  let rec = store.data.packQuestWeeks.find((r) => r.userId === user.id && r.weekKey === wk);
  if (!rec) {
    rec = { userId: user.id, weekKey: wk, dailyClaims: 0, claimed: false };
    store.data.packQuestWeeks.push(rec);
  }
  return rec;
}

/** Increment every daily quest matching this activity metric. */
function bump(store, user, metric, n, ts) {
  for (const q of DAILY_QUESTS) {
    if (q.metric !== metric) continue;
    const rec = dailyRecord(store, user, q.id, ts);
    rec.progress = Math.min(q.target, rec.progress + (n || 1));
  }
}

/** Count one claimed daily mission toward this week's Pack Grinder. */
function noteDailyClaim(store, user, ts) {
  const rec = weeklyRecord(store, user, ts);
  rec.dailyClaims += 1;
  return rec;
}

/** Full API view: today's missions + the weekly quest, with state. */
function serialize(store, user, ts) {
  const quests = DAILY_QUESTS.map((q) => {
    const rec = dailyRecord(store, user, q.id, ts);
    return {
      ...q, progress: rec.progress, claimed: rec.claimed,
      complete: rec.progress >= q.target,
    };
  });
  const wrec = weeklyRecord(store, user, ts);
  return {
    dayKey: dayKey(ts),
    weekKey: weekKey(ts),
    quests,
    weekly: {
      ...WEEKLY_QUEST,
      progress: Math.min(WEEKLY_QUEST.target, wrec.dailyClaims),
      dailyClaims: wrec.dailyClaims,
      claimed: wrec.claimed,
      complete: wrec.dailyClaims >= WEEKLY_QUEST.target,
    },
  };
}

module.exports = {
  DAILY_QUESTS, WEEKLY_QUEST,
  dailyQuestById, dailyRecord, weeklyRecord, bump, noteDailyClaim, serialize,
};
