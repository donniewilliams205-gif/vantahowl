'use strict';
/*
 * Official built-in pack emotes.
 * Artwork lives in public/emotes/<name>.webp (sticker-style illustrations on
 * the site background color, drawn to read at chat size). Built-ins are
 * seeded into db.emotes on boot as approved emotes with submittedBy: null
 * and builtin: true — they need no Founder approval, are usable anywhere
 * pack emotes work (:name: in chat, posts and comments), and cannot be
 * deleted. Member-submitted emotes are unaffected: if a member emote
 * already owns one of these names, the built-in is skipped for that name.
 */
const BUILTIN_EMOTES = [
  // The pack itself
  'howl', 'wolfhappy', 'wolfhype', 'wolfcool', 'wolfsleep', 'wolflaugh',
  'wolfshock', 'pup',
  // Forest & night sky
  'fullmoon', 'moon', 'paw', 'campfire', 'pine', 'shroom', 'snow',
  // Fire & glory
  'ember', 'fire', 'crown', 'trophy', 'gg', 'lfg',
  // Pack life
  'clip', 'controller', 'jukebox', 'gift', 'coin',
  // Reactions
  'heart', 'star', 'potion', 'pawup',
  // Creatures of the den
  'unicorn', 'phoenix', 'dragon', 'fox', 'owl', 'raven', 'bat', 'cat',
  // Loot & gear
  'gem', 'chest', 'sword', 'shield', 'dice', 'rocket', 'headset',
  // Snack bar & spooks
  'ghost', 'pizza', 'coffee',
  // Fantasy pack
  'wizard', 'knight', 'elf', 'goblin', 'fairy', 'griffin',
  'spellbook', 'crystalball', 'scroll', 'castle', 'dragonegg', 'rune',
  'bow', 'waraxe', 'key', 'treasuremap', 'lantern', 'cloak',
].map((name) => ({ name, image: '/emotes/' + name + '.webp' }));

/** Add any missing built-ins to db.emotes. Returns true if anything changed. */
function seedBuiltinEmotes(db, uid) {
  if (!Array.isArray(db.emotes)) db.emotes = [];
  let changed = false;
  for (const def of BUILTIN_EMOTES) {
    if (!db.emotes.some((e) => e.name === def.name)) {
      db.emotes.push({
        id: uid('emo_'), name: def.name, image: def.image,
        submittedBy: null, status: 'approved', builtin: true, createdAt: Date.now(),
      });
      changed = true;
    }
  }
  return changed;
}

module.exports = { BUILTIN_EMOTES, seedBuiltinEmotes };
