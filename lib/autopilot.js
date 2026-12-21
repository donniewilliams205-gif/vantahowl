'use strict';
/*
 * Autopilot (v1.9.0) — the den runs itself.
 *
 * Everything here is deterministic or pool-driven so the Vantahowl Bot
 * can generate content with zero manual uploads: Blood Moon nights from
 * the real lunar phase, a Daily Trivia question, the Howl of the Day,
 * the weekly Pack Spotlight, the Monday Weekly Recap, join
 * anniversaries, and Clip of the Week crowning. server.js owns the
 * persisted markers that keep restarts from double-posting; this module
 * owns the pure logic + content pools so tests can drive it directly.
 */
const crypto = require('crypto');
const { dayKey, weekKey } = require('./util');
const weeklyQuest = require('./weekly-quest');

/* ---------------- the moon ----------------
 * Same synodic anchor the frontend scene moon uses (new moon epoch-day
 * 20087.9354 = 2024-12-30), so the server and the sky always agree.
 * phase: 0 = new, 0.5 = full, 1 = new again. */
const SYNODIC = 29.53058867;
const NEW_MOON_EPOCH_DAY = 20087.9354;
/* Blood Moon window: within ~0.6 days either side of exact full. */
const BLOOD_MOON_WINDOW = 0.02;

function moonPhase(ts) {
  const t = ts || Date.now();
  const days = t / 864e5 - NEW_MOON_EPOCH_DAY;
  return (((days % SYNODIC) + SYNODIC) % SYNODIC) / SYNODIC;
}
const MOON_NAMES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous',
  'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
function moonName(phase) {
  return MOON_NAMES[Math.floor(((phase + 0.0625) % 1) * 8)];
}
/** True on a Blood Moon night — the real full moon is up. */
function isBloodMoon(ts) {
  return Math.abs(moonPhase(ts) - 0.5) <= BLOOD_MOON_WINDOW;
}
/** Public moon payload for bootstrap / arcade. */
function moonState(ts) {
  const phase = moonPhase(ts);
  const blood = Math.abs(phase - 0.5) <= BLOOD_MOON_WINDOW;
  /* Days until the next full moon (0 while the Blood Moon is up). */
  let untilFull = (0.5 - phase + 1) % 1;
  if (blood) untilFull = 0;
  return {
    phase: Math.round(phase * 1000) / 1000,
    name: blood ? 'Blood Moon' : moonName(phase),
    bloodMoon: blood,
    daysToFullMoon: Math.round(untilFull * SYNODIC * 10) / 10,
    jackpotMultiplier: blood ? 2 : 1,
  };
}

/* ---------------- Howl of the Day ----------------
 * Rotating gaming tips + forest fun facts, dealt motto-style: no
 * repeat until the whole pool has run. State shape mirrors db.motto:
 * { date, index, used: [] }. */
const HOWLS = [
  '🎮 Pro tip: remap jump to a bumper — your thumbs will thank you in every shooter you ever play.',
  '🐺 Wolf fact: a pack howl can carry 10 miles through forest. The den chat carries further.',
  '🎮 Pro tip: lower your sensitivity a touch. Most missed shots are overshoots, not undershoots.',
  '🌕 Moon fact: the same side of the moon always faces Earth. She is shy like that.',
  '🎮 Pro tip: hydrate between matches. Tilt is often just thirst wearing a costume.',
  '🦉 Owl fact: owls can rotate their heads 270 degrees. Built-in aim assist.',
  '🎮 Pro tip: learn one character deeply before learning ten shallowly. Depth wins ranked.',
  '🌲 Forest fact: trees warn each other about insects through underground fungal networks. Nature had party chat first.',
  '🎮 Pro tip: take the high ground, but never stand still on it. Silhouettes get clipped.',
  '🐺 Wolf fact: wolves greet each other face to face to keep the pack bonded. Say hi in The Lobby.',
  '🎮 Pro tip: check your audio mix — footsteps are information, and information is loot.',
  '🦇 Bat fact: bats use echolocation to hunt in total darkness. Night Owls channel energy.',
  '🎮 Pro tip: warm up in a casual mode before ranked. Cold hands throw cold games.',
  '🔥 Ember fact: a campfire\'s glow is mostly infrared — you feel it more than you see it. Tavern Hearth science.',
  '🎮 Pro tip: crouch-walking is slower but silent. Patience is a stealth build.',
  '🐾 Paw fact: a wolf\'s paw print shows claw marks; a big cat\'s usually does not. Track wisely.',
  '🎮 Pro tip: save your ultimate for the fight that matters, not the first fight you see.',
  '🌌 Sky fact: the light from some stars left before the first video game existed. Starwatch accordingly.',
  '🎮 Pro tip: good comms are short. "Two left, one cracked" beats a paragraph mid-fight.',
  '🦊 Fox fact: foxes use Earth\'s magnetic field to aim their pounce under snow. Nature\'s aimbot.',
  '🎮 Pro tip: stretch your wrists every hour. Longevity is the real endgame stat.',
  '🌙 Night fact: your brain consolidates game skills while you sleep. Rest is a training mode.',
  '🎮 Pro tip: watch your own replays once a week. Your deaths are a free coaching session.',
  '🐻 Bear fact: bears can smell food from miles away. Snack Bar posts are dangerous.',
  '🎮 Pro tip: ping before you peek. Let the pack aim with you.',
  '🍄 Fungi fact: the largest living organism on Earth is a honey fungus in Oregon. The forest is one big party.',
  '🎮 Pro tip: customize your crosshair color — neon green or cyan pops on almost every map.',
  '🐺 Wolf fact: the alpha leads from the back of the pack on the move, watching over everyone.',
  '🎮 Pro tip: if you keep losing gunfights, change position, not just weapons.',
  '❄️ Snow fact: no two snowflakes are identical, but they all have six sides. Winter forest rules.',
  '🎮 Pro tip: bind a dedicated heal key you can hit without looking. Panic-proof your kit.',
  '🦌 Deer fact: deer can jump 8 feet high and 30 feet long. The forest wildlife has hops.',
  '🎮 Pro tip: play the objective. Kills are seasoning; the win is the meal.',
  '🌿 Herb fact: mint leaves cool your mouth by tricking cold receptors. Stoner Lounge science, 21+.',
  '🎮 Pro tip: turn off motion blur and film grain. Clarity is a competitive setting.',
  '🐰 Rabbit fact: a happy rabbit does a mid-air twist called a binky. Pure joy, no cooldown.',
  '🎮 Pro tip: learn the map callouts. "Over there" has lost more fights than any sniper.',
  '🔭 Space fact: footprints on the moon will last millions of years. No wind, no erosion, eternal GG.',
  '🎮 Pro tip: swap seats with your duo sometimes. Fresh angles break losing streaks.',
  '🦉 Night fact: humans are the only animals that willingly delay sleep. Night Owls, we see you.',
  '🎮 Pro tip: keep a water bottle and a snack at the desk. Munchies wait for no queue.',
  '🐺 Wolf fact: wolf pups are born blind and deaf, and the whole pack helps raise them.',
  '🎮 Pro tip: sensitivity is personal — copy a pro\'s settings as a starting point, then tune to your hand.',
  '🌲 Pine fact: pine cones open and close with humidity. The forest has its own weather app.',
  '🎮 Pro tip: mute the lobby, never the pack. Protect your peace, keep your comms.',
  '🎲 Dice fact: the oldest known dice are about 5,000 years old. The Dice Den has ancient roots.',
  '🎮 Pro tip: finish your quests before the Monday reset — the Quest Board waits for no wolf.',
  '🪙 Coin fact: Howl Coins spent in the Pack Shop can be gifted. Generosity is a flex.',
  '🎮 Pro tip: a five-minute break after three losses resets tilt better than any loadout change.',
  '🌕 Full moon fact: a "blue moon" is the second full moon in a calendar month — rare, like a wheel jackpot.',
  '🎮 Pro tip: aim where they will be, not where they are. Leading targets is time travel.',
  '🐾 Companion fact: your Pack Companion gains XP just from you posting and chatting. Hang out, level up.',
  '🎮 Pro tip: test your mic before Game Night, not during the first push.',
  '🏰 Tavern fact: tossing a log every half hour keeps the Hearth roaring. Small habits, big fire.',
  '🎮 Pro tip: read patch notes. The meta moves; wolves who read, adapt.',
  '🦴 Bone fact: wolves can crush bone with 1,500 pounds of bite pressure. Respect the jaw.',
  '🎮 Pro tip: end the session on a win when you can. Morale is a renewable resource.',
  '🌌 Aurora fact: northern lights happen when solar wind hits Earth\'s magnetic field. Sky fireworks, free DLC.',
  '🎮 Pro tip: clip your best moments — Clip of the Week crowns itself every Monday.',
  '🐺 Pack fact: a lone wolf survives, but a pack thrives. That is the whole point of this den.',
];

/** Pick today's Howl (once per dayKey), mutating state like motto. */
function pickHowl(state, today, randInt) {
  const rand = randInt || ((n) => crypto.randomInt(n));
  if (state.date === today && state.index >= 0) {
    return { text: HOWLS[state.index], cycleDay: state.used.length, poolSize: HOWLS.length };
  }
  let pool = HOWLS.map((_, i) => i).filter((i) => !state.used.includes(i));
  if (!pool.length) { state.used = []; pool = HOWLS.map((_, i) => i); }
  const idx = pool[rand(pool.length)];
  state.date = today;
  state.index = idx;
  state.used.push(idx);
  return { text: HOWLS[idx], cycleDay: state.used.length, poolSize: HOWLS.length };
}

/* ---------------- Daily Trivia ----------------
 * One question a day, dealt from the trivia bank with no repeats until
 * the bank runs dry. State: { date, qIndex, answeredBy, used: [] }.
 * server.js posts it and watches chat for the first correct answer. */
function pickDailyTrivia(state, today, bankSize, randInt) {
  const rand = randInt || ((n) => crypto.randomInt(n));
  if (state.date === today && state.qIndex >= 0) return state.qIndex;
  let pool = [];
  for (let i = 0; i < bankSize; i++) if (!state.used.includes(i)) pool.push(i);
  if (!pool.length) { state.used = []; pool = Array.from({ length: bankSize }, (_, i) => i); }
  const idx = pool[rand(pool.length)];
  state.date = today;
  state.qIndex = idx;
  state.answeredBy = null;
  state.answeredAt = null;
  state.used.push(idx);
  return idx;
}

/* ---------------- Pack Spotlight ----------------
 * One member in the spotlight each week, rotating deterministically
 * through the pack (sorted by join date) so everyone gets a turn and
 * restarts always agree on whose week it is. */
function spotlightForWeek(members, ts) {
  const pack = (members || [])
    .filter((u) => u && !u.banned && u.role !== 'bot')
    .slice()
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || String(a.id).localeCompare(String(b.id)));
  if (!pack.length) return null;
  const ord = weeklyQuest.weekOrdinal(ts);
  return pack[((ord % pack.length) + pack.length) % pack.length];
}

/* ---------------- Weekly Recap ----------------
 * Monday summary of the week that just ended, built purely from stored
 * timestamps — nobody writes it, the bot just counts. */
function buildRecap(db, ts) {
  const thisStart = weeklyQuest.weekStart(ts);
  const prevStart = thisStart - weeklyQuest.WEEK_MS;
  const inPrev = (t) => typeof t === 'number' && t >= prevStart && t < thisStart;
  const members = (db.users || []).filter((u) => u.role !== 'bot' && !u.banned);
  const newMembers = members.filter((u) => inPrev(u.createdAt));
  const posts = (db.posts || []).filter((p) => inPrev(p.createdAt));
  let messages = 0;
  for (const list of Object.values(db.messages || {})) {
    for (const m of list || []) if (inPrev(m.createdAt)) messages++;
  }
  const coinsEarned = (db.ledger || [])
    .filter((l) => inPrev(l.at) && l.delta > 0)
    .reduce((a, l) => a + l.delta, 0);
  const questClaims = (db.weeklyQuestProgress || [])
    .filter((r) => r.claimed && inPrev(r.claimedAt)).length;
  return {
    weekKey: weekKey(prevStart + 1000),
    startsAt: prevStart, endsAt: thisStart,
    memberCount: members.length,
    newMembers: newMembers.map((u) => u.username),
    posts: posts.length,
    messages,
    coinsEarned,
    questClaims,
  };
}
function formatRecap(recap) {
  const lines = [
    '🗞️ WEEKLY RECAP — the pack, by the numbers (' + recap.weekKey + '):',
    '🐺 ' + recap.memberCount + ' wolves in the den' +
      (recap.newMembers.length
        ? ' — welcome to ' + recap.newMembers.map((n) => '@' + n).join(', ') + '!'
        : ''),
    '📝 ' + recap.posts + ' posts · 💬 ' + recap.messages + ' chat messages',
    '🪙 ' + recap.coinsEarned + ' Howl Coins earned across the pack',
    '📜 ' + recap.questClaims + ' Weekly Quest claim' + (recap.questClaims === 1 ? '' : 's') + ' cashed in',
    'A fresh quest is pinned to the Quest Board and the Howl Wheel is warm. New week, same pack. 🌕',
  ];
  return lines.join('\n');
}

/* ---------------- Clip of the Week ----------------
 * Clips posted in Clips & Videos during a week collect votes
 * (post.clipVotes). When the week turns, the most-voted clip is
 * crowned automatically. Ties break on total reactions, then on the
 * earliest post — first to the trail wins. */
function clipWinner(posts, clipsChannelId, ts) {
  const thisStart = weeklyQuest.weekStart(ts);
  const prevStart = thisStart - weeklyQuest.WEEK_MS;
  const eligible = (posts || []).filter((p) =>
    p.channelId === clipsChannelId &&
    p.createdAt >= prevStart && p.createdAt < thisStart &&
    Array.isArray(p.clipVotes) && p.clipVotes.length > 0);
  if (!eligible.length) return null;
  const reactions = (p) => Object.values(p.reactions || {})
    .reduce((a, users) => a + (Array.isArray(users) ? users.length : 0), 0);
  eligible.sort((a, b) =>
    b.clipVotes.length - a.clipVotes.length ||
    reactions(b) - reactions(a) ||
    a.createdAt - b.createdAt);
  return { post: eligible[0], votes: eligible[0].clipVotes.length, weekKey: weekKey(prevStart + 1000) };
}

/* ---------------- join anniversaries ----------------
 * Monthly pack anniversaries: on the same day-of-month a member
 * joined, the bot howls for them (1 month, 2 months, … 1 year…).
 * Returns [{ user, months }] due on the given day. */
function anniversariesDue(members, ts) {
  const now = new Date(ts || Date.now());
  const out = [];
  for (const u of members || []) {
    if (!u || u.banned || u.role === 'bot' || !u.createdAt) continue;
    const joined = new Date(u.createdAt);
    if (joined.getUTCDate() !== now.getUTCDate()) continue;
    const months = (now.getUTCFullYear() - joined.getUTCFullYear()) * 12 +
      (now.getUTCMonth() - joined.getUTCMonth());
    if (months >= 1) out.push({ user: u, months });
  }
  return out;
}
function anniversaryLabel(months) {
  if (months % 12 === 0) {
    const years = months / 12;
    return years + (years === 1 ? ' year' : ' years');
  }
  return months + (months === 1 ? ' month' : ' months');
}

module.exports = {
  SYNODIC, BLOOD_MOON_WINDOW,
  moonPhase, moonName, isBloodMoon, moonState,
  HOWLS, pickHowl,
  pickDailyTrivia,
  spotlightForWeek,
  buildRecap, formatRecap,
  clipWinner,
  anniversariesDue, anniversaryLabel,
  dayKey,
};
