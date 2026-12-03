'use strict';
/*
 * Daily Pack Motto — one original line per day, drawn without repetition.
 *
 * The persisted state is deliberately tiny: the current day, today's pool
 * index, and every index already used in the present cycle. A new day picks
 * uniformly from the unused indexes. When the pool is exhausted, the used
 * list resets, but yesterday's index is excluded from that first new-cycle
 * pick so the motto cannot repeat back-to-back across the boundary either.
 */
const crypto = require('crypto');

const MOTTOS = [
  "Run with the pack, rest with the pack, rise with the pack.",
  "A lone wolf wanders; a loyal pack endures.",
  "Carry the pack when the trail turns steep.",
  "Loyalty is showing up before anyone has to ask.",
  "We do not leave our own at the tree line.",
  "Strong packs are built one kept promise at a time.",
  "When one of us stumbles, the rest slow down.",
  "The pack grows stronger every time we choose each other.",
  "Guard the circle, and the circle will guard you.",
  "Your people are your power—feed both well.",
  "A real pack celebrates loudly and protects quietly.",
  "Stay close, stay honest, stay howling.",
  "Trust is earned in small moments and kept in hard ones.",
  "Nobody has to carry the whole night alone.",
  "We share the warmth, the work, and the win.",
  "Bring your full heart; the pack will make room.",
  "Side by side beats far ahead and lonely.",
  "A pack is just courage with company.",
  "Look out for the quiet ones; they are pack too.",
  "The strongest howl starts with listening.",
  "Make room at the fire for one more friend.",
  "We rise higher when nobody is pushed down.",
  "Loyalty looks like staying when leaving is easier.",
  "Home is wherever the pack gathers.",
  "Small steps every day will outrun one perfect sprint.",
  "Start before you feel ready; confidence catches up.",
  "The grind is quiet until the results start howling.",
  "Do the boring rep—it builds the exciting life.",
  "Progress loves patience more than pressure.",
  "You do not need a new plan; you need one more try.",
  "Brick by brick, den by den, dream by dream.",
  "Talent opens the door, but habits walk through it.",
  "Keep your paws moving when motivation takes a nap.",
  "A rough draft beats a perfect idea left sleeping.",
  "Work while they doubt, then let the work answer.",
  "Every expert was once a beginner who refused to log off.",
  "Slow progress is still a trail forward.",
  "Plant the effort today; harvest the confidence later.",
  "Discipline is remembering what you wanted most.",
  "One focused hour can change the whole hunt.",
  "Chase improvement, not applause.",
  "Your future self is watching what you do tonight.",
  "Make it exist first; make it better next.",
  "Consistency turns sparks into a steady fire.",
  "Rest is part of the grind, not a reward after it.",
  "Dream big, start small, repeat without apology.",
  "The mountain moves for the wolf who keeps climbing.",
  "Finish one thing and let momentum find you.",
  "Go live scared; your first viewer might become family.",
  "Hit the button, trust the vibe, become the moment.",
  "A quiet chat still deserves your best energy.",
  "Stream the journey, not just the highlight reel.",
  "Your voice is the special effect nobody can copy.",
  "Be so genuine that people feel at home instantly.",
  "The camera sees nerves; the pack sees courage.",
  "Talk like a friend, play like you mean it.",
  "Every stream is a campfire—invite people closer.",
  "Do not chase numbers; create moments worth finding.",
  "A bad game can still make a great night together.",
  "Your community grows one honest conversation at a time.",
  "Keep the energy kind and the welcome loud.",
  "Nobody starts with a crowd; everybody starts with courage.",
  "Let people see the learning, not only the winning.",
  "Press live, breathe deep, and let the pack find you.",
  "A small stream can hold a huge heart.",
  "Make the lurkers feel seen without putting them on blast.",
  "Your next favorite memory might be one clip away.",
  "Host the room you once wished you could enter.",
  "Celebrate every follow like a new seat by the fire.",
  "Technical chaos happens; your attitude sets the save.",
  "Be patient—the right viewers are still finding the trail.",
  "End the stream grateful, even when the scoreboard is rude.",
  "One lost round is a chapter, never the whole story.",
  "Respawns are proof that endings can be edited.",
  "Learn the pattern, breathe, and take the boss again.",
  "A comeback starts the second you stop counting yourself out.",
  "Your best play may be hiding behind one more attempt.",
  "Tilt fades faster when you laugh and queue again.",
  "Even a wiped party can rally at the next checkpoint.",
  "The scoreboard has no idea what you are becoming.",
  "Shake off the miss; the next shot is already loading.",
  "Every defeat carries a map if you study it kindly.",
  "Champions are just players who stayed in the match.",
  "Do not rage at the lesson—loot it.",
  "A clutch moment loves a calm heartbeat.",
  "Your hands learn what your fear said was impossible.",
  "Keep your crosshair up and your chin higher.",
  "The dungeon gets easier when friends call the turns.",
  "A failed run still sharpened the blade.",
  "Play the long game; legends are built between respawns.",
  "The next level does not care that the last one was messy.",
  "When the odds stack up, stack your courage higher.",
  "Believe in the comeback before the game does.",
  "Take the loss, keep the lesson, steal back the momentum.",
  "A true gamer knows when to push and when to heal.",
  "Victory tastes sweeter after it has made you wait.",
  "The moon does not rush, and still it lights the trail.",
  "Grow like moonlight—quiet, steady, impossible to ignore.",
  "Even the darkest forest has a path through it.",
  "Night is not empty; it is full of becoming.",
  "Let the stars remind you how much room there is to shine.",
  "The trees grew through storms without asking permission.",
  "Follow the moon, but trust your own paws.",
  "Darkness can be a blanket, not a warning.",
  "A campfire starts small and still changes the night.",
  "Roots grow in silence before branches touch the sky.",
  "Listen to the forest: slow is not the same as stuck.",
  "The night rewards those brave enough to look up.",
  "Carry a little moonlight for somebody else's dark road.",
  "Storms pass through the pines; the pines remain.",
  "Even shadows prove that somewhere there is light.",
  "Wander bravely, rest deeply, howl honestly.",
  "A clear night can make an old dream feel new.",
  "The forest does not hurry, yet everything arrives.",
  "Be rooted like a pine and reaching like the moon.",
  "When the trail disappears, make one with kindness.",
  "Fireflies do not compete; they simply glow in turn.",
  "Night air, open sky, brave heart—begin again.",
  "The moon changes shape and never apologizes for it.",
  "Every forest was once a single seed that stayed.",
  "Slow down; your nervous system is not a speedrun.",
  "Breathe in the quiet, breathe out the noise.",
  "A calm mind is a cozy room you carry everywhere.",
  "Let today be soft around the edges.",
  "You are allowed to enjoy the pause between quests.",
  "Sip the moment before rushing to the next one.",
  "Peace grows where you stop arguing with the present.",
  "Rest your mind like feet beside a warm fire.",
  "Not every hour has to prove something.",
  "Let the music play and the shoulders drop.",
  "A mellow heart can still hold a mighty dream.",
  "Take the scenic route through your own thoughts.",
  "Kindness to yourself is not quitting; it is refueling.",
  "The best vibe is being unhurried and unbothered.",
  "Give your worries a chair, not the whole cabin.",
  "Slow evenings make strong mornings possible.",
  "Float for a while; the shore is not going anywhere.",
  "Quiet joy counts just as loudly in a life.",
  "Let your thoughts settle like embers after midnight.",
  "Be here, be easy, be enough for this moment.",
  "A deep breath is a tiny doorway back to yourself.",
  "You can move gently and still go far.",
  "The chillest wolf still knows when to hunt.",
  "Leave room in the day for wonder and snacks.",
  "Keep going—the trail only ends when you stop walking.",
  "Hard days are training grounds in disguise.",
  "You survived every rough night you thought would break you.",
  "Bend like a young pine; do not snap for the storm.",
  "Courage is continuing with shaky paws.",
  "If the door locks, build a den beside it and plan.",
  "Pain can visit without becoming the pack leader.",
  "The comeback is quieter than the setback, but stronger.",
  "Hold on—the next sunrise is already traveling toward you.",
  "A scar is evidence that healing showed up.",
  "Do not confuse a detour with a dead end.",
  "Strength is asking for help and taking the next step.",
  "When life gets loud, return to one true thing.",
  "Fall seven times, howl on the eighth.",
  "The road may bruise your paws, not your purpose.",
  "Keep an ember alive; winds change.",
  "You are not behind; you are becoming at your pace.",
  "Some chapters are muddy because the trail is real.",
  "Hope is a discipline, not just a feeling.",
  "The bravest move can be staying in the story.",
  "Let the hard season teach you, not name you.",
  "Even cracked ground can hold a wildflower.",
  "Do the next right thing, then trust the path.",
  "Your endurance is louder than your doubt.",
  "A kind word can be somebody's checkpoint save.",
  "Friends turn ordinary nights into legendary sessions.",
  "Check on your people before the silence gets heavy.",
  "Courage looks good on you—wear it outside.",
  "Say the brave thing while your voice still shakes.",
  "Start tiny; tiny still counts as starting.",
  "A small fire can welcome a whole pack.",
  "Your first step does not need an audience.",
  "Begin with what you have, where you are, tonight.",
  "Friendship is a co-op mode for real life.",
  "Lift your friends like they are one hit from glory.",
  "The best teams make room for every kind of brave.",
  "Ask questions early; wisdom loves an open door.",
  "Celebrate a friend's win like it dropped legendary loot.",
  "Courage is contagious—pass it around the fire.",
  "Start before the map is finished.",
  "Tiny habits can move mountains one pawprint at a time.",
  "Share your light; it multiplies around good company.",
  "Be the friend who brings snacks and solutions.",
  "Bravery is not loudness; it is choosing to act.",
  "Let your weirdness find its people.",
  "A new beginning can fit inside an ordinary Tuesday.",
  "Plant one brave seed and water it with patience.",
  "You do not need permission to become more yourself.",
  "Make friends with the beginning; mastery comes later.",
  "A helping hand turns a solo quest into a pack story.",
  "Stand tall, speak true, and leave the gate open.",
  "Courage grows every time you tell the truth kindly.",
  "Start small enough to start today.",
  "Good friends remind you who you are when you forget.",
  "The pack believes in you on the days you cannot.",
  "Borrow belief from a friend until yours returns.",
  "A brave heart and kind words make a rare kind of strong.",
  "Keep your circle honest, warm, and a little feral.",
  "Nobody blooms alone; sunlight is better shared.",
  "Dare to be seen learning in public.",
  "A first attempt is a door, not a verdict.",
  "Build the life one honest choice at a time.",
  "Your story gets better when friends get chapters.",
  "Small courage, repeated daily, becomes a legend.",
  "Invite someone in; belonging begins with a welcome.",
  "Let your actions introduce you before your words do.",
  "A steady friend is a lighthouse with snacks.",
  "Begin again as many times as the moon does.",
  "Do not shrink to fit old versions of yourself.",
  "Courage is love with its boots on.",
  "The smallest spark deserves a chance to become a fire.",
  "Pack first, ego last, heart always."
];

function validIndex(index, pool) {
  return Number.isInteger(index) && index >= 0 && index < pool.length;
}

function cleanUsed(state, pool) {
  const raw = state && Array.isArray(state.used) ? state.used : [];
  const seen = new Set();
  const used = [];
  for (const index of raw) {
    if (validIndex(index, pool) && !seen.has(index)) {
      seen.add(index);
      used.push(index);
    }
  }
  return used;
}

function defaultRandom() {
  // randomInt gives us a uniform integer without depending on Math.random.
  return crypto.randomInt(0, 1000000000) / 1000000000;
}

function randomBelow(limit, rng) {
  if (!limit) return 0;
  const roll = typeof rng === 'function' ? Number(rng()) : defaultRandom();
  const fraction = Number.isFinite(roll) ? Math.min(Math.max(roll, 0), 0.999999999999) : defaultRandom();
  return Math.floor(fraction * limit);
}

/**
 * Return today's motto, rolling a new one when the date has changed.
 * Accepts an injectable rng and pool primarily so tests can exercise the
 * cycle boundary deterministically. The supplied state is updated in place;
 * callers persist it when its returned details indicate a roll happened.
 */
function pickMotto(state, dateKeyStr, rng, pool) {
  // Support pickMotto(state, date, pool) without accidentally treating the
  // pool array as a random function.
  if (Array.isArray(rng) && pool === undefined) {
    pool = rng;
    rng = undefined;
  }
  const choices = Array.isArray(pool) && pool.length ? pool : MOTTOS;
  const target = state && typeof state === 'object' ? state : {};
  target.used = cleanUsed(target, choices);

  if (target.date === dateKeyStr && validIndex(target.mottoIndex, choices)) {
    return {
      index: target.mottoIndex,
      text: choices[target.mottoIndex],
      cycleDay: target.used.length,
      poolSize: choices.length,
    };
  }

  const previousIndex = validIndex(target.mottoIndex, choices) ? target.mottoIndex : -1;
  let used = target.used;
  let candidates = choices.map((_, index) => index).filter((index) => !used.includes(index));

  if (!candidates.length) {
    // A completed cycle starts fresh. Exclude yesterday's motto from this
    // first pick (when the pool gives us any real choice) to prevent an
    // immediate repeat at the reset seam.
    used = [];
    candidates = choices.map((_, index) => index)
      .filter((index) => choices.length === 1 || index !== previousIndex);
  }

  const index = candidates[randomBelow(candidates.length, rng)];
  used.push(index);
  target.date = dateKeyStr;
  target.mottoIndex = index;
  target.used = used;

  return {
    index,
    text: choices[index],
    cycleDay: used.length,
    poolSize: choices.length,
  };
}

module.exports = { MOTTOS, pickMotto };
