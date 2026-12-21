'use strict';
/*
 * Pack Companions — adoptable virtual pets for Vantahowl members.
 * (Not to be confused with the "Pack Pets" channel, which is for photos
 * of members' real-life pets.)
 *
 * A pet lives on the user record (user.pet) and gains XP when its owner
 * feeds / plays with / pets it, and a little more just for hanging out
 * in the den: +3 XP per post, +1 XP per chat message (chat XP capped
 * at +20 per day). Levels use a gentle quadratic curve: reaching
 * level n takes 25 * n * (n - 1) / 2 cumulative XP — so level 2 at
 * 25 XP, level 3 at 75, level 4 at 150, level 5 at 250, and so on.
 * Mood is always derived from the last interaction time, never stored.
 *
 * Species flagged `retired: true` have left the adoption pool (they no
 * longer fit the den's vibe) but their defs stay in PETS forever:
 * petById/summarize keep resolving them, so a member who already adopted
 * one keeps their companion — badge, leaderboard, care actions and all.
 * Only the catalog and the adopt endpoint filter retired species out.
 */

const PETS = [
  { id: 'wolf-pup', name: 'Wolf Pup', emoji: '🐺', rarity: 'common', blurb: 'A tiny howl with oversized paws and zero fear.' },
  { id: 'cat', name: 'Shadow Cat', emoji: '🐈‍⬛', rarity: 'common', blurb: 'Appears from the dark exactly when snacks do.' },
  { id: 'dog', name: 'Scout Dog', emoji: '🐕', rarity: 'common', blurb: 'First to greet you at the gate, every single time.' },
  { id: 'bunny', name: 'Moon Bunny', emoji: '🐇', rarity: 'common', blurb: 'Only fully awake after midnight. Same, honestly.' },
  { id: 'frog', name: 'Swamp Frog', emoji: '🐸', rarity: 'common', blurb: 'Sits on a log. Judges softly. Croaks at raids.' },
  { id: 'turtle', name: 'Old Soul Turtle', emoji: '🐢', rarity: 'common', blurb: 'Has seen a thousand patches and fears none of them.' },
  { id: 'bear', name: 'Bear Cub', emoji: '🐻', rarity: 'common', blurb: 'Small bear, enormous nap schedule.' },
  { id: 'penguin', name: 'Chill Penguin', emoji: '🐧', rarity: 'common', retired: true, blurb: 'Unbothered. Moisturized. Sliding into the DMs.' },
  { id: 'hamster', name: 'Turbo Hamster', emoji: '🐹', rarity: 'common', retired: true, blurb: 'Runs the wheel at 3 AM like it owes him money.' },
  { id: 'slime', name: 'Moon Slime', emoji: '🟢', rarity: 'common', blurb: 'Just a little guy. Wobbles approvingly at your posts.' },
  { id: 'toadstool-imp', name: 'Toadstool Imp', emoji: '🍄', rarity: 'common', blurb: 'Lives under a mushroom on the forest floor. Steals socks, giggles at nothing, bites ankles (affectionate).' },
  { id: 'fox', name: 'Ember Fox', emoji: '🦊', rarity: 'rare', blurb: 'Tail like a campfire, manners like a trickster.' },
  { id: 'owl', name: 'Night Owl', emoji: '🦉', rarity: 'rare', blurb: 'Watches the whole forest so you can sleep.' },
  { id: 'bat', name: 'Cave Bat', emoji: '🦇', rarity: 'rare', blurb: 'Sleeps upside down, dreams in echolocation.' },
  { id: 'robot', name: 'Scrap Bot', emoji: '🤖', rarity: 'rare', blurb: 'Built from spare parts and pure loyalty. Beeps happily.' },
  { id: 'panda', name: 'Bamboo Panda', emoji: '🐼', rarity: 'rare', retired: true, blurb: 'Eats, naps, rolls downhill. A complete philosophy.' },
  { id: 'hedgehog', name: 'Hedgehog', emoji: '🦔', rarity: 'rare', blurb: 'Spiky on the outside, marshmallow on the inside.' },
  { id: 'snake', name: 'Garden Snake', emoji: '🐍', rarity: 'rare', blurb: 'Harmless, curious, and great at hiding in tall grass.' },
  { id: 'dire-wolf', name: 'Dire Wolf', emoji: '🐾', rarity: 'rare', blurb: 'Twice a wolf pup\'s size, crimson-eyed and scarred from a hundred forest wars. Terrifying to strangers, all heart for the pack.' },
  { id: 'dragon', name: 'Dragon Hatchling', emoji: '🐉', rarity: 'epic', blurb: 'Sneezes sparks. Hoards bottle caps and compliments.' },
  { id: 'ghost', name: 'Ghost Pup', emoji: '👻', rarity: 'epic', blurb: 'A very good boy, haunting only the treat jar.' },
  { id: 'raven', name: 'Raven', emoji: '🐦‍⬛', rarity: 'epic', blurb: 'Collects shiny things and forest secrets in equal measure.' },
  { id: 'axolotl', name: 'Axolotl', emoji: '🦎', rarity: 'epic', blurb: 'Yes, the emoji is a lizard. He is doing his best. (Axolotls always smile.)' },
  { id: 'hellpup', name: 'Hellpup', emoji: '🐶', rarity: 'epic', blurb: 'A baby hellhound with ember ears and a bark like crackling fire. The mascot\'s kid brother — already chewing the gates of the underworld.' },
  { id: 'phoenix', name: 'Phoenix Chick', emoji: '🔥', rarity: 'legendary', blurb: 'Every defeat is just a warm-up for the comeback.' },
  { id: 'unicorn', name: 'Starlight Unicorn', emoji: '🦄', rarity: 'legendary', blurb: 'One in a million, and she chose your den.' },
];

const RARITIES = ['common', 'rare', 'epic', 'legendary'];

/* Care actions: XP granted and the cooldown before the action repeats. */
const INTERACTIONS = {
  feed: { xp: 8, cooldownMs: 6 * 3600 * 1000, field: 'lastFeed', label: '🍖 Feed' },
  play: { xp: 10, cooldownMs: 4 * 3600 * 1000, field: 'lastPlay', label: '🎾 Play' },
  pet: { xp: 5, cooldownMs: 2 * 3600 * 1000, field: 'lastPet', label: '🤲 Pet' },
};

const POST_XP = 3;
const CHAT_XP = 1;
const CHAT_XP_DAILY_CAP = 20;

function petById(id) {
  return PETS.find((p) => p.id === id) || null;
}

/** Species a member can adopt right now (retired species excluded). */
function adoptablePets() {
  return PETS.filter((p) => !p.retired);
}

/** Cumulative XP required to reach level n (level 1 = 0 XP). */
function xpForLevel(n) {
  if (!Number.isFinite(n) || n < 1) return 0;
  return 25 * n * (n - 1) / 2;
}

/** The level a given XP total has earned (always >= 1). */
function levelFromXp(xp) {
  const x = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (xpForLevel(level + 1) <= x) level++;
  return level;
}

/** Mood from the most recent care interaction (or adoption).
 * A Cozy Blanket from the Pack Shop pins the mood to Happy until it expires. */
function moodFromPet(pet, now) {
  const t = now || Date.now();
  if (pet.moodBoostUntil && pet.moodBoostUntil > t) return '😊 Happy';
  const last = Math.max(pet.lastFeed || 0, pet.lastPlay || 0, pet.lastPet || 0, pet.adoptedAt || 0);
  const hours = last > 0 ? (t - last) / 3600000 : Infinity;
  if (hours < 12) return '😊 Happy';
  if (hours < 36) return '🙂 Content';
  if (hours < 72) return '😴 Sleepy';
  return '🥺 Lonely';
}

/** Milliseconds until an action is available again (0 = ready now). */
function cooldownLeft(pet, action, now) {
  const def = INTERACTIONS[action];
  if (!def) return 0;
  const t = now || Date.now();
  const elapsed = t - (pet[def.field] || 0);
  return Math.max(0, def.cooldownMs - elapsed);
}

/* ---------------- Companion Evolution (v1.9.0) ----------------
 * Companions evolve as they level: a title + flair tier everyone can
 * see, and for the mascot species a true evolved form name at level
 * 10 (Hellpup → Hellhound, Wolf Pup → Alpha Wolf…). Purely derived
 * from level — nothing stored, nothing to migrate, and it can never
 * drift out of sync with XP. */
const EVOLUTION_TIERS = [
  { minLevel: 30, tier: 5, title: 'Legend of the Forest', flair: '🩸👑' },
  { minLevel: 20, tier: 4, title: 'Alpha Spirit', flair: '👑' },
  { minLevel: 15, tier: 3, title: 'Moonbound', flair: '🌕' },
  { minLevel: 10, tier: 2, title: 'Pack Runner', flair: '🔥' },
  { minLevel: 5, tier: 1, title: 'Young Hunter', flair: '🌿' },
  { minLevel: 1, tier: 0, title: 'Cub', flair: '🐾' },
];
/* Evolved form names at level 10+ for species with a grown-up form. */
const EVOLVED_FORMS = {
  'hellpup': 'Hellhound',
  'wolf-pup': 'Alpha Wolf',
  'dire-wolf': 'Ancient Dire Wolf',
  'dragon': 'Ember Dragon',
  'phoenix': 'Solar Phoenix',
  'unicorn': 'Moonlight Unicorn',
  'ghost': 'Phantom Hound',
  'raven': 'Storm Raven',
  'fox': 'Inferno Fox',
  'owl': 'Oracle Owl',
  'bat': 'Nightwing Bat',
  'cat': 'Void Panther',
  'bear': 'Grizzly Guardian',
  'bunny': 'Lunar Hare',
  'snake': 'Serpent of the Pines',
  'axolotl': 'Abyssal Axolotl',
  'robot': 'Warframe Bot',
  'toadstool-imp': 'Toadstool Trickster',
  'slime': 'Royal Moon Slime',
  'frog': 'Swamp Sage',
  'turtle': 'Elder World Turtle',
  'dog': 'Trail Captain',
  'hedgehog': 'Thorn Knight',
};

/** Evolution state for a species at a level. */
function evolutionFor(typeId, level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  const t = EVOLUTION_TIERS.find((x) => lv >= x.minLevel) || EVOLUTION_TIERS[EVOLUTION_TIERS.length - 1];
  const evolvedName = lv >= 10 ? (EVOLVED_FORMS[typeId] || null) : null;
  const next = EVOLUTION_TIERS.filter((x) => x.minLevel > lv)
    .sort((a, b) => a.minLevel - b.minLevel)[0] || null;
  return {
    tier: t.tier, title: t.title, flair: t.flair,
    evolvedName,
    nextAt: next ? next.minLevel : null,
    nextTitle: next ? next.title : null,
  };
}

/** Full public summary of a stored pet (used by every pets endpoint). */
function summarize(pet, now) {
  const t = now || Date.now();
  const def = petById(pet.typeId);
  if (!def) return null;
  const xp = Math.max(0, Math.floor(Number(pet.xp) || 0));
  const level = levelFromXp(xp);
  const levelXp = xpForLevel(level);
  const nextLevelXp = xpForLevel(level + 1);
  const cooldowns = {};
  for (const action of Object.keys(INTERACTIONS)) {
    cooldowns[action] = cooldownLeft(pet, action, t);
  }
  return {
    typeId: def.id,
    species: def.name,
    name: pet.name || def.name,
    emoji: def.emoji,
    rarity: def.rarity,
    xp, level, levelXp, nextLevelXp,
    progress: nextLevelXp > levelXp ? (xp - levelXp) / (nextLevelXp - levelXp) : 1,
    mood: moodFromPet(pet, t),
    evolution: evolutionFor(def.id, level),
    adoptedAt: pet.adoptedAt || 0,
    cooldowns,
  };
}

module.exports = {
  PETS, RARITIES, INTERACTIONS, POST_XP, CHAT_XP, CHAT_XP_DAILY_CAP,
  petById, adoptablePets, xpForLevel, levelFromXp, moodFromPet, cooldownLeft, summarize,
  EVOLUTION_TIERS, EVOLVED_FORMS, evolutionFor,
};
