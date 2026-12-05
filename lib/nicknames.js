'use strict';
/*
 * Pack nickname generator.
 * Every member gets a random wolf/forest-themed nickname when they join
 * (e.g. "Emberfang", "Moonhowl"). Nicknames are unique across the pack:
 * generateNickname() checks a taken-set and regenerates on collision.
 */
const crypto = require('crypto');

const PREFIXES = [
  'Ember', 'Moon', 'Shadow', 'Frost', 'Crimson', 'Ashen', 'Storm', 'Night',
  'Thorn', 'Raven', 'Birch', 'Cedar', 'Mist', 'Star', 'Dusk', 'Dawn',
  'Flint', 'Onyx', 'Willow', 'Briar', 'Echo', 'Ghost', 'Iron', 'Scarlet',
  'Silent', 'Wild', 'Lunar', 'Timber', 'Cinder', 'Hollow', 'Velvet', 'Sable',
];

const SUFFIXES = [
  'fang', 'paw', 'howl', 'claw', 'tail', 'eye', 'runner', 'shade',
  'heart', 'fur', 'mane', 'step', 'song', 'watcher', 'bloom', 'fall',
  'strike', 'whisper', 'bite', 'leap', 'snarl', 'drift', 'glow', 'hunt',
  'moon', 'bark', 'thorn', 'wing', 'stride', 'flare', 'shroud', 'brook',
];

/* Softer, prettier pool — for members who want a gentler pack name
 * (e.g. "Aurorabloom", "Willowpetal", "Opaldream"). */
const PRETTY_PREFIXES = [
  'Aurora', 'Luna', 'Willow', 'Rose', 'Opal', 'Pearl', 'Violet', 'Ivy',
  'Blossom', 'Starlight', 'Moonlit', 'Velvet', 'Crystal', 'Jasmine',
  'Lavender', 'Honey',
];
const PRETTY_SUFFIXES = [
  'bloom', 'glow', 'shimmer', 'petal', 'light', 'dream', 'song', 'breeze',
  'mist', 'lace', 'dew', 'wish', 'veil', 'sparkle', 'dancer', 'glade',
];

/* Harder, epic pool — for members who want a name with teeth
 * (e.g. "Dragonreaper", "Hellfirewrath", "Vantastorm"). */
const EPIC_PREFIXES = [
  'Dragon', 'Blade', 'Rogue', 'Titan', 'Onyx', 'Vanta', 'Hellfire', 'Chaos',
  'Rune', 'War', 'Doom', 'Savage', 'Phantom', 'Venom', 'Blaze', 'Iron',
];
const EPIC_SUFFIXES = [
  'reaper', 'slayer', 'storm', 'bane', 'forge', 'wrath', 'shade', 'born',
  'rider', 'hunter', 'edge', 'fang', 'claw', 'strike', 'howl', 'fall',
];

function pick(list) {
  return list[crypto.randomInt(list.length)];
}

function randomNickname() {
  return pick(PREFIXES) + pick(SUFFIXES);
}

/**
 * Generate a nickname that is not already taken.
 * `taken` may be a Set or an array of existing nicknames (any case).
 * Retries on collision; as a last resort appends a number so it always
 * terminates with a unique name.
 */
function randomPrettyNickname() {
  return pick(PRETTY_PREFIXES) + pick(PRETTY_SUFFIXES);
}

function randomEpicNickname() {
  return pick(EPIC_PREFIXES) + pick(EPIC_SUFFIXES);
}

/* Shared uniqueness logic for the styled pools (pretty / epic):
 * draw prefix+suffix combos until one is not in the taken set; as a
 * last resort append a number so it always terminates unique. */
function generateFromPools(prefixes, suffixes, taken) {
  const used = new Set();
  if (taken) {
    const arr = taken instanceof Set ? [...taken] : taken;
    for (const t of arr) used.add(String(t).toLowerCase());
  }
  const draw = () => pick(prefixes) + pick(suffixes);
  for (let i = 0; i < 100; i++) {
    const n = draw();
    if (!used.has(n.toLowerCase())) return n;
  }
  let n = draw();
  let k = 2;
  while (used.has((n + k).toLowerCase())) k++;
  return n + k;
}

function generatePrettyNickname(taken) {
  return generateFromPools(PRETTY_PREFIXES, PRETTY_SUFFIXES, taken);
}

function generateEpicNickname(taken) {
  return generateFromPools(EPIC_PREFIXES, EPIC_SUFFIXES, taken);
}

function generateNickname(taken) {
  const used = new Set();
  if (taken) {
    for (const n of taken) {
      if (typeof n === 'string' && n) used.add(n.toLowerCase());
    }
  }
  for (let i = 0; i < 100; i++) {
    const name = randomNickname();
    if (!used.has(name.toLowerCase())) return name;
  }
  // Extremely unlikely fallback: numbered variant of a fresh combo.
  for (let i = 0; i < 100; i++) {
    const name = randomNickname() + (2 + crypto.randomInt(98));
    if (!used.has(name.toLowerCase())) return name;
  }
  return randomNickname() + Date.now().toString(36);
}

module.exports = { generateNickname, generatePrettyNickname, generateEpicNickname, randomNickname, randomPrettyNickname, randomEpicNickname, PREFIXES, SUFFIXES, PRETTY_PREFIXES, PRETTY_SUFFIXES, EPIC_PREFIXES, EPIC_SUFFIXES };
