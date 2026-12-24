'use strict';
/*
 * Community (v1.13.0) — Weekly Pack Polls, Clan Houses and the Watch
 * Party queue state machine. Pure logic only: the server owns storage,
 * sockets, coins and moderation; this module owns the rules so the
 * smoke suite can unit-test them without a live pack.
 */
const { weekKey, youtubeId } = require('./util');

const WEEK_MS = 7 * 24 * 3600 * 1000;

/* ---------------- Weekly Pack Polls ----------------
 * 32 questions dealt in a fixed shuffled order by week ordinal
 * (Mondays since epoch), weekly-quest style: deterministic across
 * restarts, no repeat until the whole pool has run (32 weeks).
 * A poll opens Monday 00:00 UTC and closes Sunday night — the next
 * Monday 00:00 UTC a fresh poll deals itself. */
const POLL_POOL = [
  { q: 'Game Night pick: what are we running Saturday?', options: ['Warzone', 'Horror co-op', 'Party games', 'Whatever the Founder picks'] },
  { q: 'Best snack for a long grind?', options: ['Pizza 🍕', 'Wings', 'Chips & dip', 'Candy stash'] },
  { q: 'Your ideal gaming setup vibe?', options: ['Crimson LEDs', 'Galaxy / space', 'Cozy cabin', 'Clean & minimal'] },
  { q: 'Controller or keyboard & mouse?', options: ['Controller 🎮', 'Keyboard & mouse', 'Both, depends', 'Touchscreen gremlin'] },
  { q: 'Scariest game moment type?', options: ['Jump scare', 'Chase sequence', 'Creepy atmosphere', 'That one sound'] },
  { q: 'Pick a companion for the forest:', options: ['Dire Wolf 🐺', 'Phoenix Chick 🔥', 'Hellpup', 'Starlight Unicorn'] },
  { q: 'How do you take your Game Night?', options: ['Full squad', 'Duo queue', 'Solo with chat', 'Watching & vibing'] },
  { q: 'Best time to game?', options: ['Late night 🌙', 'Early morning', 'Afternoon', 'Whenever, always'] },
  { q: 'Choose your class:', options: ['Tank 🛡️', 'DPS ⚔️', 'Healer 💚', 'Support / chaos gremlin'] },
  { q: 'Movie Night genre?', options: ['Horror 👻', 'Action', 'Comedy', 'Anime film'] },
  { q: 'Your loot luck is…', options: ['Blessed by the moon', 'Average wolf', 'Cursed, always', 'I buy the skin'] },
  { q: 'Pick a mount:', options: ['Hellhound 🐺', 'Dragon 🐉', 'Giant raven', 'Spectral horse'] },
  { q: 'Stream snack drink of choice?', options: ['Soda', 'Energy drink', 'Water (hydrated wolf)', 'Coffee ☕'] },
  { q: 'Hardest boss type?', options: ['Multi-phase', 'Adds everywhere', 'One-shot mechanics', 'The camera angle'] },
  { q: 'Your gaming chair situation?', options: ['Throne 👑', 'Office chair', 'Couch / bed', 'Standing like a menace'] },
  { q: 'Pick a biome to build a base in:', options: ['Crimson forest 🌲', 'Snowy peaks', 'Swamp', 'Floating islands'] },
  { q: 'How many tabs do you have open right now?', options: ['1–5, tidy', '6–15', '16–40', 'Do not ask'] },
  { q: 'Best victory celebration?', options: ['Howl 🐺', 'Emote spam', 'Clip it!', 'Quiet nod'] },
  { q: 'Choose a superpower for ranked:', options: ['Perfect aim', 'See through walls', 'Instant revive', 'No lag, ever'] },
  { q: 'Your pet is currently…', options: ['Asleep on me', 'Judging me', 'Causing chaos', 'No pet, just vibes'] },
  { q: 'Pick a soundtrack for the den:', options: ['Phonk 🔥', 'Lo-fi', 'Metal', 'Game OSTs'] },
  { q: 'Worst gaming betrayal?', options: ['Teammate loot goblin', 'AFK in ranked', 'Spoilers in chat', 'Server crash at the win'] },
  { q: 'How do you name your characters?', options: ['Cool & lore-y', 'Funny name', 'My username', 'Random generator'] },
  { q: 'Pick a season for the forest:', options: ['Winter Frost ❄️', 'Ember Summer 🔥', 'Blood Harvest 🍂', 'Moonblossom Spring 🌸'] },
  { q: 'Your inventory is…', options: ['Perfectly sorted', 'Hoarder den', 'Empty, I sell all', 'Full of potions I never use'] },
  { q: 'Best co-op role when things go wrong?', options: ['Revive bot', 'Callouts', 'Panic & clutch', 'Blame the lag'] },
  { q: 'Choose a den decoration:', options: ['Blood moon tapestry', 'Wolf statue', 'LED forest wall', 'Trophy shelf'] },
  { q: 'How early do you show up to Game Night?', options: ['First in voice', 'Right on time', 'Fashionably late', 'Mid-game, snacks in hand'] },
  { q: 'Pick a challenge for the pack:', options: ['No-heal run', 'Speedrun night', 'Random loadouts', 'Hardcore mode'] },
  { q: 'Your aim style?', options: ['Flicks', 'Tracking', 'Spray & pray', 'Melee only'] },
  { q: 'Best place in the den?', options: ['The Lobby 🌕', 'The Tavern 🏰', 'Movie Night 🎬', 'Night Owls 🌙'] },
  { q: 'Final boss energy: pick your weapon', options: ['Greatsword', 'Bow 🏹', 'Magic staff', 'Bare paws'] },
];
/* Fixed shuffled deal order (indexes into POLL_POOL). */
const POLL_ROTATION = [4, 17, 0, 26, 11, 30, 7, 21, 2, 14, 28, 9, 19, 31, 5, 23,
  12, 1, 25, 16, 8, 29, 3, 20, 27, 10, 15, 24, 6, 18, 13, 22];
const POLL_VOTE_REWARD = 5;

/** Monday 00:00 UTC starting the week containing ts. */
function weekStart(ts) {
  const d = new Date(ts || Date.now());
  const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (new Date(day).getUTCDay() + 6) % 7; // Mon=0
  return day - dow * 24 * 3600 * 1000;
}
/** The poll dealt for the week containing ts. */
function pollForWeek(ts) {
  const now = ts || Date.now();
  const start = weekStart(now);
  const ordinal = Math.floor(start / WEEK_MS);
  const idx = POLL_ROTATION[((ordinal % POLL_POOL.length) + POLL_POOL.length) % POLL_POOL.length];
  const def = POLL_POOL[idx];
  return {
    weekKey: weekKey(now),
    qIndex: idx,
    question: def.q,
    options: def.options.map((text, i) => ({ id: 'opt' + i, text })),
    startsAt: start,
    closesAt: start + WEEK_MS, // Sunday night → Monday 00:00 UTC
    reward: POLL_VOTE_REWARD,
  };
}
/**
 * Public poll payload. votes = { userId: optionId } for THIS week.
 * Results are live for everyone (bars), myVote is the viewer's lock.
 */
function serializePoll(poll, votes, viewerId) {
  const v = votes || {};
  const total = Object.keys(v).length;
  return {
    weekKey: poll.weekKey,
    question: poll.question,
    startsAt: poll.startsAt,
    closesAt: poll.closesAt,
    reward: poll.reward,
    totalVotes: total,
    myVote: viewerId ? (v[viewerId] || null) : null,
    options: poll.options.map((o) => {
      const count = Object.values(v).filter((x) => x === o.id).length;
      return { id: o.id, text: o.text, count, pct: total ? Math.round((count / total) * 100) : 0 };
    }),
  };
}

/* ---------------- Clan Houses ---------------- */
const CLAN_MAX_MEMBERS = 25;
const CLAN_COLORS = ['#E1062C', '#7C5CFF', '#2EC4B6', '#FFB020', '#4CC9F0', '#F72585', '#80ED99', '#FF7A2E'];
const CLAN_EMOJIS = ['🐺', '🌕', '🔥', '🌲', '⚔️', '🐉', '🦉', '🌙', '👑', '🍄'];
/** Validate clan creation fields. Returns { error } or { name, motto, color, emoji }. */
function validateClan(input) {
  const name = String((input && input.name) || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  const motto = String((input && input.motto) || '').trim().slice(0, 120);
  const color = CLAN_COLORS.includes(input && input.color) ? input.color : CLAN_COLORS[0];
  const emoji = CLAN_EMOJIS.includes(input && input.emoji) ? input.emoji : CLAN_EMOJIS[0];
  if (name.length < 3) return { error: 'Clan name needs at least 3 characters.' };
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '\-]*$/u.test(name)) {
    return { error: 'Clan name can use letters, numbers, spaces, apostrophes and dashes.' };
  }
  return { name, motto, color, emoji };
}
/**
 * Clan leaderboard aggregate from member records: coin hoard, this
 * week's points and lifetime quest claims. Score weights active
 * play (weekly points + quest claims) over hoarding.
 */
function clanAggregate(members, wk) {
  let coins = 0, weeklyPoints = 0, questClaims = 0;
  for (const u of members || []) {
    coins += u.coins || 0;
    if (u.weekly && u.weekly.key === wk) weeklyPoints += u.weekly.points || 0;
    questClaims += ((u.stats && u.stats.questClaims) || 0) +
      ((u.stats && u.stats.weeklyQuestClaims) || 0);
  }
  return {
    coins, weeklyPoints, questClaims,
    score: weeklyPoints + questClaims * 10 + Math.floor(coins / 25),
  };
}

/* ---------------- Watch Party queue ----------------
 * The queue is a plain array of items:
 *   { id, videoId, title, addedById, createdAt, votes: {userId:true} }
 * Ordering: most votes first, oldest first on ties. The current
 * video lives in db.partyState (host/position/playing) exactly as
 * before — this module only decides what plays next and when a
 * skip vote carries. */
const QUEUE_MAX = 20;
const QUEUE_PER_USER = 3;
const SKIP_VOTES_NEEDED = 3;
const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com',
  'music.youtube.com', 'youtu.be', 'www.youtu.be',
  'youtube-nocookie.com', 'www.youtube-nocookie.com'];
/**
 * Strict YouTube URL validation for the queue: only real YouTube
 * hosts embed. Bare ids and lookalike hosts (evil.com/youtube.com/…)
 * are refused — the embed src is built server-side from the id.
 */
function parseYouTubeUrl(input) {
  if (typeof input !== 'string') return null;
  let url;
  try { url = new URL(input.trim()); } catch (e) { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!YOUTUBE_HOSTS.includes(url.hostname.toLowerCase())) return null;
  return youtubeId(input.trim());
}
function queueVoteCount(item) { return Object.keys((item && item.votes) || {}).length; }
function sortQueue(queue) {
  return (queue || []).slice().sort((a, b) =>
    queueVoteCount(b) - queueVoteCount(a) || a.createdAt - b.createdAt);
}
/** Position (seconds) a late joiner should seek to. */
function positionAt(party, ts) {
  if (!party) return 0;
  const now = ts || Date.now();
  let pos = party.position || 0;
  if (party.playing) pos += Math.max(0, (now - (typeof party.updatedAt === 'number' ? party.updatedAt : now)) / 1000);
  return Math.floor(pos);
}
/**
 * Advance the party: pop the winning queue item into the current
 * slot (host passes to whoever queued it), or clear the screen.
 * Mutates `watch` ({ queue, skipVotes }) and returns the new
 * partyState (or null). Pure state machine — server persists/emits.
 */
function advanceParty(watch, ts) {
  const now = ts || Date.now();
  watch.skipVotes = {};
  const ordered = sortQueue(watch.queue);
  if (!ordered.length) { watch.queue = []; return null; }
  const next = ordered[0];
  watch.queue = watch.queue.filter((i) => i.id !== next.id);
  return {
    videoId: next.videoId, title: next.title, hostId: next.addedById,
    playing: true, position: 0, updatedAt: now, queueItemId: next.id,
  };
}

module.exports = {
  WEEK_MS,
  POLL_POOL, POLL_ROTATION, POLL_VOTE_REWARD, weekStart, pollForWeek, serializePoll,
  CLAN_MAX_MEMBERS, CLAN_COLORS, CLAN_EMOJIS, validateClan, clanAggregate,
  QUEUE_MAX, QUEUE_PER_USER, SKIP_VOTES_NEEDED,
  parseYouTubeUrl, queueVoteCount, sortQueue, positionAt, advanceParty,
};
