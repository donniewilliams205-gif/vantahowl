'use strict';
/*
 * The Weekly Quest — ONE automatic quest pinned to the 📜 Quest Board,
 * rotating every week with nobody lifting a finger (v1.7.0).
 *
 * Distinct from its cousins: the old three-a-week quests in lib/game.js
 * (/api/quests) and the Pack Quests daily missions + Pack Grinder in
 * lib/quests.js (/api/pack-quests). This one lives behind
 * /api/weekly-quest and is announced by the Vantahowl Bot.
 *
 * Rotation is DETERMINISTIC, motto-style no-repeat: the pool is dealt in
 * a fixed shuffled order (ROTATION), indexed by the week's ordinal
 * (Mondays since epoch). Every restart computes the same quest for the
 * same week, and no quest repeats until the whole pool has run — so the
 * board is fresh for 24 straight weeks, then the cycle deals again.
 *
 * Week boundary: Monday 00:00 UTC, the same weekKey() the Pack Grinder
 * and kudos limit use. Progress lives in flat records like the other
 * quest systems —
 *   db.weeklyQuestProgress: { userId, weekKey, questId, progress, claimed, claimedAt }
 * created lazily, never deleted; a new week simply starts matching
 * fresh records, which is what makes the reset automatic. Only actions
 * taken inside the current week window count, because bumps only ever
 * touch the current week's record.
 */
const { weekKey } = require('./util');

const WEEK_MS = 7 * 24 * 3600 * 1000;

/* Metrics the server can actually count inside a week. Every one is
 * bumped by a real activity handler in server.js (see bumpWeeklyQuest). */
const METRICS = [
  'posts', 'chats', 'reactions', 'comments', 'kudos', 'petCare',
  'duelsPlayed', 'duelsWon', 'wheelSpins', 'tavernLogs', 'dailyClaims', 'nat20s',
];

/*
 * The pool: 24 quests, two per metric. Targets are sized for a small,
 * real pack — finishable inside one week without grinding, but worth
 * more than a daily mission. Rewards 75–200 coins (dailies pay 10–15,
 * the Pack Grinder 100) plus rank points.
 */
const WEEKLY_QUEST_POOL = [
  { id: 'wq-posts-3', icon: '📝', title: 'Trail Markers', metric: 'posts', target: 3, coins: 75, points: 40,
    goal: 'Make 3 posts this week',
    desc: 'Leave your mark on the trail so the pack knows where you have been. Three posts, any channels — clips, pics, thoughts, howls.' },
  { id: 'wq-posts-5', icon: '📚', title: 'Chronicle of the Den', metric: 'posts', target: 5, coins: 120, points: 60,
    goal: 'Make 5 posts this week',
    desc: 'The den chronicle writes itself one post at a time. Add five pages to it before the moon rolls over.' },
  { id: 'wq-chats-25', icon: '💬', title: 'Voices in the Pines', metric: 'chats', target: 25, coins: 75, points: 40,
    goal: 'Send 25 chat messages this week',
    desc: 'A quiet forest is a lonely forest. Keep the chat crackling — twenty-five messages anywhere in the den.' },
  { id: 'wq-chats-50', icon: '🗨️', title: 'Howl Chorus', metric: 'chats', target: 50, coins: 130, points: 65,
    goal: 'Send 50 chat messages this week',
    desc: 'One howl is a call; fifty is a chorus. Raise your voice in chat all week long.' },
  { id: 'wq-reactions-10', icon: '🔥', title: 'Ember Keeper', metric: 'reactions', target: 10, coins: 75, points: 40,
    goal: 'React to 10 posts this week',
    desc: 'Every reaction is an ember on somebody else\'s fire. Stoke ten of them.' },
  { id: 'wq-reactions-20', icon: '🌋', title: 'Bonfire Heart', metric: 'reactions', target: 20, coins: 120, points: 60,
    goal: 'React to 20 posts this week',
    desc: 'Twenty sparks, one bonfire. Show the pack\'s posts some love all week.' },
  { id: 'wq-comments-5', icon: '🤝', title: 'Pack Counsel', metric: 'comments', target: 5, coins: 90, points: 45,
    goal: 'Leave 5 comments this week',
    desc: 'Wolves talk back. Five comments on packmates\' posts — advice, hype, glorious nonsense, all counts.' },
  { id: 'wq-comments-10', icon: '🐺', title: 'Elder\'s Voice', metric: 'comments', target: 10, coins: 140, points: 70,
    goal: 'Leave 10 comments this week',
    desc: 'The elders are heard because they speak. Ten comments before Monday.' },
  { id: 'wq-kudos-2', icon: '🌟', title: 'Star Giver', metric: 'kudos', target: 2, coins: 90, points: 45,
    goal: 'Give kudos to 2 packmates this week',
    desc: 'Pin a star on two packmates who earned it. (Kudos refresh weekly — three to give.)' },
  { id: 'wq-kudos-3', icon: '💖', title: 'Full Heart', metric: 'kudos', target: 3, coins: 150, points: 75,
    goal: 'Give all 3 of your weekly kudos',
    desc: 'Spend your whole heart: all three weekly kudos, given to packmates who made the den better.' },
  { id: 'wq-petcare-5', icon: '🐾', title: 'Companion Keeper', metric: 'petCare', target: 5, coins: 90, points: 45,
    goal: 'Care for your Pack Companion 5 times this week',
    desc: 'Feed, play, pet — your companion trusts you with its whole small world. Five care actions before Monday.' },
  { id: 'wq-petcare-10', icon: '💞', title: 'Bonded for the Hunt', metric: 'petCare', target: 10, coins: 150, points: 75,
    goal: 'Care for your Pack Companion 10 times this week',
    desc: 'Ten moments of care. A bonded companion hunts beside you; a neglected one naps through Game Night.' },
  { id: 'wq-duels-3', icon: '⚔️', title: 'Arena Trials', metric: 'duelsPlayed', target: 3, coins: 100, points: 50,
    goal: 'Play 3 Companion Duels this week',
    desc: 'Step into the arena three times in 🐾 Pets. Win or learn — the pack respects both.' },
  { id: 'wq-duels-5', icon: '🛡️', title: 'Champion\'s Circuit', metric: 'duelsPlayed', target: 5, coins: 160, points: 80,
    goal: 'Play 5 Companion Duels this week',
    desc: 'Five duels on the circuit. Stake your coins, trust your companion, take your swings.' },
  { id: 'wq-duelwins-2', icon: '🥇', title: 'Fang and Glory', metric: 'duelsWon', target: 2, coins: 150, points: 75,
    goal: 'Win 2 Companion Duels this week',
    desc: 'Glory is earned in the arena. Two victories for you and your companion.' },
  { id: 'wq-duelwins-3', icon: '👑', title: 'Arena Royalty', metric: 'duelsWon', target: 3, coins: 200, points: 100,
    goal: 'Win 3 Companion Duels this week',
    desc: 'Three wins and the arena bows. The crown is heavy — wear it anyway.' },
  { id: 'wq-wheel-3', icon: '🎡', title: 'Moon\'s Favor', metric: 'wheelSpins', target: 3, coins: 90, points: 45,
    goal: 'Spin the Howl Wheel on 3 days this week',
    desc: 'One free spin a day in the Arcade. Show up for three of them and let the moon decide.' },
  { id: 'wq-wheel-5', icon: '🌕', title: 'Wheel Devotee', metric: 'wheelSpins', target: 5, coins: 150, points: 75,
    goal: 'Spin the Howl Wheel on 5 days this week',
    desc: 'Five days, five spins. Devotion to the wheel is its own reward — plus this one.' },
  { id: 'wq-tavern-3', icon: '🪵', title: 'Hearth Tender', metric: 'tavernLogs', target: 3, coins: 90, points: 45,
    goal: 'Toss 3 logs on the Tavern Hearth this week',
    desc: 'The fire in 🏰 The Tavern only lives if the pack tends it. Three logs from your paws.' },
  { id: 'wq-tavern-5', icon: '🔥', title: 'Keeper of the Flame', metric: 'tavernLogs', target: 5, coins: 150, points: 75,
    goal: 'Toss 5 logs on the Tavern Hearth this week',
    desc: 'Five logs, one roaring hearth. Cold Ashes is not on your watch.' },
  { id: 'wq-dailies-10', icon: '🎯', title: 'Mission Runner\'s Week', metric: 'dailyClaims', target: 10, coins: 120, points: 60,
    goal: 'Claim 10 daily Pack Quests this week',
    desc: 'The dailies stack up. Claim ten daily missions in 🎯 Pack Quests before the week turns.' },
  { id: 'wq-dailies-20', icon: '🏹', title: 'Relentless', metric: 'dailyClaims', target: 20, coins: 200, points: 100,
    goal: 'Claim 20 daily Pack Quests this week',
    desc: 'Twenty daily missions claimed in one week. Relentless is not a mood, it is a schedule.' },
  { id: 'wq-nat20-1', icon: '🎲', title: 'Fate\'s Wink', metric: 'nat20s', target: 1, coins: 150, points: 75,
    goal: 'Roll a natural 20 with /roll in chat',
    desc: 'Type /roll in any chat and pray to the moon. One natural 20 takes the prize.' },
  { id: 'wq-nat20-2', icon: '🌟', title: 'Twice Blessed', metric: 'nat20s', target: 2, coins: 200, points: 100,
    goal: 'Roll 2 natural 20s with /roll in chat',
    desc: 'Lightning, twice. Two natural 20s in one week and the forest itself applauds.' },
];

/*
 * Fixed shuffled deal order (indexes into the pool). Adjacent weeks
 * never share a metric, so the board never feels like the same quest
 * twice in a row; the full cycle deals every quest exactly once.
 */
const ROTATION = [4, 11, 0, 17, 8, 21, 2, 13, 19, 6, 23, 10,
  15, 1, 20, 7, 12, 3, 22, 9, 16, 5, 18, 14];

/** Monday 00:00 UTC (ms) of the ISO week containing ts. */
function weekStart(ts) {
  const d = ts ? new Date(ts) : new Date();
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = (date.getUTCDay() + 6) % 7; // Mon=0
  date.setUTCDate(date.getUTCDate() - dayNum);
  return date.getTime();
}

/** Whole weeks since epoch — increments by exactly 1 every Monday. */
function weekOrdinal(ts) {
  return Math.floor(weekStart(ts) / WEEK_MS);
}

/** The quest pinned to the board for the week containing ts. */
function questForWeek(ts) {
  const n = WEEKLY_QUEST_POOL.length;
  const idx = ROTATION[((weekOrdinal(ts) % n) + n) % n];
  const def = WEEKLY_QUEST_POOL[idx];
  const startsAt = weekStart(ts);
  return {
    ...def,
    weekKey: weekKey(ts),
    startsAt,
    endsAt: startsAt + WEEK_MS, // next Monday 00:00 UTC — the reset
  };
}

function ensureArrays(store) {
  if (!Array.isArray(store.data.weeklyQuestProgress)) store.data.weeklyQuestProgress = [];
}

/** This week's progress record for a member (created on first touch). */
function record(store, user, ts) {
  ensureArrays(store);
  const quest = questForWeek(ts);
  let rec = store.data.weeklyQuestProgress.find(
    (r) => r.userId === user.id && r.weekKey === quest.weekKey);
  if (!rec) {
    rec = {
      userId: user.id, weekKey: quest.weekKey, questId: quest.id,
      progress: 0, claimed: false, claimedAt: null,
    };
    store.data.weeklyQuestProgress.push(rec);
  }
  return rec;
}

/**
 * Count one activity toward this week's quest — only if the quest is
 * actually asking for that metric. Progress caps at the target.
 * Returns the record when it counted, else null.
 */
function bump(store, user, metric, n, ts) {
  const quest = questForWeek(ts);
  if (quest.metric !== metric) return null;
  const rec = record(store, user, ts);
  if (rec.claimed) return rec;
  rec.progress = Math.min(quest.target, rec.progress + (n || 1));
  return rec;
}

/**
 * Public API view. Anonymous visitors see the quest itself (it is pinned
 * to a public board) with me=null; members also get their progress.
 */
function serialize(store, user, ts) {
  const quest = questForWeek(ts);
  const now = ts || Date.now();
  const out = {
    weekKey: quest.weekKey,
    startsAt: quest.startsAt,
    endsAt: quest.endsAt,
    msLeft: Math.max(0, quest.endsAt - now),
    quest: {
      id: quest.id, icon: quest.icon, title: quest.title, desc: quest.desc,
      goal: quest.goal, metric: quest.metric, target: quest.target,
      coins: quest.coins, points: quest.points,
    },
    me: null,
  };
  if (user) {
    const rec = record(store, user, ts);
    out.me = {
      progress: rec.progress,
      target: quest.target,
      complete: rec.progress >= quest.target,
      claimed: rec.claimed,
    };
  }
  return out;
}

module.exports = {
  WEEKLY_QUEST_POOL, ROTATION, METRICS, WEEK_MS,
  weekStart, weekOrdinal, questForWeek,
  record, bump, serialize,
};
