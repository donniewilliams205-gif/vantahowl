'use strict';
/*
 * The Pack Shop (v1.8.0) — a Howl Coin sink for cosmetics + pet items.
 *
 * Prices are set against the real economy: daily Pack Quests pay up to
 * 75 coins/day, the Pack Grinder 100/week, the Weekly Quest 75–200, and
 * the Howl Wheel averages ~13/day with a 100 jackpot. So starter items
 * sit at 40–80 (a day or two of quests), mid cosmetics at 200–600
 * (a week or three of saving), and prestige pieces at 900–1200.
 *
 * Duel safety: companion level feeds duel power (lib/duels.js), so the
 * XP treat is deliberately tiny (+10 XP) and hard-capped at ONE use per
 * day — less than a single day of normal care. Coins cannot buy wins.
 * Everything else is cosmetic, mood/cooldown comfort, or social noise.
 *
 * State lives on the user record (user.shop):
 *   owned:     [itemIds]        one-time unlocks (cosmetics, title)
 *   inventory: { itemId: n }    consumables on hand
 *   equipped:  { nameGlow, frame, petAura, banner }  itemId or null per slot
 *   title:     string           custom title text (needs the unlock)
 *   treatDay / treatUsed        daily XP-treat cap bookkeeping
 *   lastBlastAt                 Howl Blast cooldown
 * All prices/balances are server-side; the client only sends item ids.
 */
const { dayKey, cleanText } = require('./util');

const CATEGORIES = [
  { id: 'pet', label: '🐾 Companion Care' },
  { id: 'cosmetic', label: '✨ Name & Profile Flair' },
  { id: 'fun', label: '💥 Fun & Social' },
];

/* kind: 'consumable' (stacks in inventory, used up) or 'unlock'
 * (bought once, owned forever). slot: equip slot for cosmetics. */
const CATALOG = [
  /* ---- companion care ---- */
  { id: 'moon-treat', icon: '🍪', name: 'Moon Treat', category: 'pet', kind: 'consumable', price: 40,
    desc: 'A crunchy moon-baked biscuit. Your companion gains +10 XP. One treat per day — no buying your way up the arena ladder.' },
  { id: 'cozy-blanket', icon: '🧶', name: 'Cozy Blanket', category: 'pet', kind: 'consumable', price: 50,
    desc: 'Wrap your companion up snug: their mood stays 😊 Happy for the next 48 hours, no matter what.' },
  { id: 'second-wind', icon: '🌬️', name: 'Second Wind', category: 'pet', kind: 'consumable', price: 60,
    desc: 'A gust of forest air clears every care cooldown — Feed, Play and Pet are ready again right now.' },
  { id: 'name-tag', icon: '🏷️', name: 'Companion Name Tag', category: 'pet', kind: 'consumable', price: 80,
    desc: 'Engrave a brand-new name for your companion. One tag, one rename.' },
  { id: 'ember-aura', icon: '🔥', name: 'Ember Aura', category: 'pet', kind: 'unlock', slot: 'petAura', price: 350,
    desc: 'Your companion smoulders with a living ember glow wherever they appear in the den.' },
  { id: 'starlight-aura', icon: '✨', name: 'Starlight Aura', category: 'pet', kind: 'unlock', slot: 'petAura', price: 600,
    desc: 'Your companion shimmers with fallen-star light. Pure prestige, zero arena advantage.' },
  /* ---- name & profile flair ---- */
  { id: 'glow-ember', icon: '🟠', name: 'Ember Glow', category: 'cosmetic', kind: 'unlock', slot: 'nameGlow', price: 200,
    desc: 'Your name burns with a warm ember-orange glow in posts, chat and the member list.' },
  { id: 'glow-blood', icon: '🩸', name: 'Bloodmoon Glow', category: 'cosmetic', kind: 'unlock', slot: 'nameGlow', price: 350,
    desc: 'Your name glows blood-crimson, like the moon over the cliff. Very on brand.' },
  { id: 'glow-frost', icon: '❄️', name: 'Frost Glow', category: 'cosmetic', kind: 'unlock', slot: 'nameGlow', price: 350,
    desc: 'Your name glows pale winter-blue, cold as the deep forest at 3 AM.' },
  { id: 'glow-gold', icon: '🌟', name: 'Golden Glow', category: 'cosmetic', kind: 'unlock', slot: 'nameGlow', price: 900,
    desc: 'Your name shines with a rich golden halo. The pack will see you coming.' },
  { id: 'frame-thorn', icon: '🌹', name: 'Thorn Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 250,
    desc: 'A crimson thorn ring around your avatar, everywhere your face appears.' },
  { id: 'frame-moon', icon: '🌙', name: 'Moonlit Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 450,
    desc: 'A silver moonlight ring around your avatar, soft as fresh snow.' },
  { id: 'frame-hellhound', icon: '🐺', name: 'Hellhound Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 1200,
    desc: 'A living ring of hellfire embers around your avatar. The den\'s ultimate flex.' },
  /* v1.10.0 animated frames */
  { id: 'frame-frostbite', icon: '🧊', name: 'Frostbite Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 350,
    desc: 'An animated ring of winter ice around your avatar, breathing cold blue light.' },
  { id: 'frame-lightning', icon: '⚡', name: 'Lightning Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 500,
    desc: 'An animated storm ring around your avatar, crackling with electric flickers.' },
  { id: 'frame-galaxy', icon: '🌌', name: 'Galaxy Frame', category: 'cosmetic', kind: 'unlock', slot: 'frame', price: 800,
    desc: 'An animated ring of nebula light around your avatar, drifting through violet and teal.' },
  /* v1.10.0 profile banners — wide designs for the profile card + quick-card.
   * An equipped design takes the banner slot; unequip to show an uploaded
   * banner image again. */
  { id: 'banner-bloodmoon', icon: '🩸', name: 'Blood Moon Banner', category: 'cosmetic', kind: 'unlock', slot: 'banner', price: 300,
    desc: 'A wide blood-moon banner across your profile card, crimson smoke and all.' },
  { id: 'banner-frost-forest', icon: '❄️', name: 'Frost Forest Banner', category: 'cosmetic', kind: 'unlock', slot: 'banner', price: 300,
    desc: 'A wide winter banner for your profile: pale moonlight over snowy pines.' },
  { id: 'banner-ember-den', icon: '🔥', name: 'Ember Den Banner', category: 'cosmetic', kind: 'unlock', slot: 'banner', price: 450,
    desc: 'A wide campfire banner for your profile, warm coals glowing under the pines.' },
  { id: 'banner-toxic-mist', icon: '🌿', name: 'Toxic Mist Banner', category: 'cosmetic', kind: 'unlock', slot: 'banner', price: 450,
    desc: 'A wide swamp-mist banner for your profile, green fog rolling through the dark.' },
  { id: 'banner-galaxy-howl', icon: '🌌', name: 'Galaxy Howl Banner', category: 'cosmetic', kind: 'unlock', slot: 'banner', price: 650,
    desc: 'A wide nebula banner for your profile — howl at a whole galaxy, not just the moon.' },
  { id: 'custom-title', icon: '📛', name: 'Custom Title', category: 'cosmetic', kind: 'unlock', price: 500,
    desc: 'Unlock a title of your own words (up to 24 characters) shown beside your name everywhere. Change it whenever you like.' },
  /* ---- fun & social ---- */
  { id: 'howl-blast', icon: '💥', name: 'Howl Blast', category: 'fun', kind: 'consumable', price: 75,
    desc: 'Unleash a pack-wide AWOOOOO: the Vantahowl Bot announces your blast in The Lobby and the pack howl counter climbs. 10-minute cooldown.' },
  { id: 'moon-cookie', icon: '🌕', name: 'Moon Cookie', category: 'fun', kind: 'consumable', price: 30,
    desc: 'A snack for the road. Eat it and the bot toasts you in The Lobby — small joys, pack style.' },
  /* v1.11.0 — extra scratch cards beyond the free daily one (Arcade).
   * Prize table EV is 8.75🪙 (lib/games.js), so 10🪙 is a gentle sink. */
  { id: 'scratch-card', icon: '🎫', name: 'Moon Scratch Card', category: 'fun', kind: 'consumable', price: 10,
    desc: 'An extra scratch card for the Arcade — three matching symbols win up to 150🪙. One free card every day; at most 5 scratches a day total.' },
];

const SLOTS = ['nameGlow', 'frame', 'petAura', 'banner'];
const TREAT_XP = 10;
const TREAT_DAILY_CAP = 1;
const BLANKET_MS = 48 * 3600 * 1000;
const BLAST_COOLDOWN_MS = 10 * 60 * 1000;
const TITLE_MAX = 24;

function itemById(id) {
  return CATALOG.find((i) => i.id === id) || null;
}

function ensureShopState(user) {
  if (!user.shop || typeof user.shop !== 'object' || Array.isArray(user.shop)) user.shop = {};
  const s = user.shop;
  if (!Array.isArray(s.owned)) s.owned = [];
  s.owned = s.owned.filter((id) => { const it = itemById(id); return it && it.kind === 'unlock'; });
  if (!s.inventory || typeof s.inventory !== 'object' || Array.isArray(s.inventory)) s.inventory = {};
  for (const id of Object.keys(s.inventory)) {
    const it = itemById(id);
    if (!it || it.kind !== 'consumable' || !(s.inventory[id] > 0)) delete s.inventory[id];
    else s.inventory[id] = Math.floor(s.inventory[id]);
  }
  if (!s.equipped || typeof s.equipped !== 'object' || Array.isArray(s.equipped)) s.equipped = {};
  for (const slot of SLOTS) {
    const id = s.equipped[slot];
    const it = id ? itemById(id) : null;
    s.equipped[slot] = it && it.slot === slot && s.owned.includes(id) ? id : null;
  }
  if (typeof s.title !== 'string') s.title = '';
  if (!s.owned.includes('custom-title')) s.title = '';
  s.title = s.title.slice(0, TITLE_MAX);
  if (typeof s.treatDay !== 'string') s.treatDay = '';
  if (typeof s.treatUsed !== 'number' || !(s.treatUsed >= 0)) s.treatUsed = 0;
  if (typeof s.lastBlastAt !== 'number') s.lastBlastAt = 0;
  return s;
}

/** Cosmetics other members see (for publicUser). Ids only — CSS does the rest. */
function publicCosmetics(user) {
  if (!user) return { glow: null, frame: null, banner: null, title: '' };
  const s = ensureShopState(user);
  return { glow: s.equipped.nameGlow, frame: s.equipped.frame, banner: s.equipped.banner, title: s.title || '' };
}
function publicPetAura(user) {
  if (!user) return null;
  return ensureShopState(user).equipped.petAura;
}

/** Full shop view: catalog + (for a signed-in member) balance/ownership. */
function serialize(user) {
  const s = user ? ensureShopState(user) : null;
  return {
    categories: CATEGORIES,
    items: CATALOG.map((it) => ({
      ...it,
      owned: s ? s.owned.includes(it.id) : false,
      count: s ? (s.inventory[it.id] || 0) : 0,
      equipped: s && it.slot ? s.equipped[it.slot] === it.id : false,
    })),
    me: user ? {
      coins: user.coins,
      equipped: { ...s.equipped },
      title: s.title,
      titleUnlocked: s.owned.includes('custom-title'),
    } : null,
  };
}

/**
 * Buy an item for `recipient` (defaults to the buyer — a gift otherwise).
 * Validates everything before touching coins; deducts via the caller's
 * ledger function so the coin ledger always balances.
 * Returns { ok:true, item, gifted } or { error }.
 */
function buy(store, buyer, itemId, recipient, awardCoins) {
  const item = itemById(itemId);
  if (!item) return { error: 'Unknown item — the shopkeeper shrugs.' };
  const target = recipient || buyer;
  const targetShop = ensureShopState(target);
  ensureShopState(buyer);
  if (item.kind === 'unlock' && targetShop.owned.includes(item.id)) {
    return { error: recipient
      ? target.displayName + ' already owns ' + item.name + '.'
      : 'You already own ' + item.name + ' — equip it instead!' };
  }
  if (buyer.coins < item.price) {
    return { error: 'Not enough Howl Coins — ' + item.name + ' costs ' + item.price + '🪙 and you have ' + buyer.coins + '🪙. Quests await!' };
  }
  awardCoins(store, buyer, -item.price, 'shop:buy:' + item.id + (recipient ? ':gift' : ''));
  if (item.kind === 'unlock') targetShop.owned.push(item.id);
  else targetShop.inventory[item.id] = (targetShop.inventory[item.id] || 0) + 1;
  if (!buyer.stats || typeof buyer.stats !== 'object') buyer.stats = {};
  buyer.stats.shopPurchases = (buyer.stats.shopPurchases || 0) + 1;
  buyer.stats.shopSpent = (buyer.stats.shopSpent || 0) + item.price;
  return { ok: true, item, gifted: !!recipient };
}

/** Equip an owned cosmetic, or unequip a slot with itemId null. */
function equip(user, itemId, slot) {
  const s = ensureShopState(user);
  if (itemId === null || itemId === undefined || itemId === '') {
    if (!SLOTS.includes(slot)) return { error: 'Unknown equip slot.' };
    s.equipped[slot] = null;
    return { ok: true, equipped: { ...s.equipped } };
  }
  const item = itemById(itemId);
  if (!item || !item.slot) return { error: 'That item cannot be equipped.' };
  if (!s.owned.includes(item.id)) return { error: 'You do not own ' + item.name + ' yet.' };
  s.equipped[item.slot] = item.id;
  if (item.slot === 'banner') {
    if (!user.stats || typeof user.stats !== 'object') user.stats = {};
    user.stats.bannerEquips = (user.stats.bannerEquips || 0) + 1;
  }
  return { ok: true, equipped: { ...s.equipped } };
}

/**
 * Use one consumable. Applies pet effects directly; social effects
 * (howl-blast, moon-cookie) come back as { effect } for the server to
 * announce, since only the server owns chat. opts: { name } for the
 * name tag. Returns { ok:true, item, message, effect? } or { error }.
 * A failed use never consumes the item.
 */
function useItem(user, itemId, opts, now) {
  opts = opts || {};
  const t = now || Date.now();
  const item = itemById(itemId);
  if (!item) return { error: 'Unknown item.' };
  if (item.kind !== 'consumable') return { error: item.name + ' is a permanent unlock — equip it instead.' };
  const s = ensureShopState(user);
  if (!(s.inventory[item.id] > 0)) return { error: 'You have no ' + item.name + ' in your stash.' };

  const petItems = ['moon-treat', 'cozy-blanket', 'second-wind', 'name-tag'];
  if (petItems.includes(item.id) && !user.pet) {
    return { error: 'Adopt a Pack Companion first — this one is for them. 🐾' };
  }

  let message = '';
  let effect = null;
  if (item.id === 'moon-treat') {
    const today = dayKey(t);
    if (s.treatDay !== today) { s.treatDay = today; s.treatUsed = 0; }
    if (s.treatUsed >= TREAT_DAILY_CAP) {
      return { error: 'One Moon Treat a day keeps the arena honest — your companion is full until tomorrow. 🍪' };
    }
    s.treatUsed += 1;
    user.pet.xp = (user.pet.xp || 0) + TREAT_XP;
    message = '🍪 ' + (user.pet.name || 'Your companion') + ' devours the Moon Treat: +' + TREAT_XP + ' XP!';
  } else if (item.id === 'cozy-blanket') {
    user.pet.moodBoostUntil = t + BLANKET_MS;
    message = '🧶 ' + (user.pet.name || 'Your companion') + ' is wrapped up cozy — 😊 Happy for 48 hours.';
  } else if (item.id === 'second-wind') {
    user.pet.lastFeed = 0;
    user.pet.lastPlay = 0;
    user.pet.lastPet = 0;
    message = '🌬️ Second Wind! Feed, Play and Pet are all ready again.';
  } else if (item.id === 'name-tag') {
    const name = cleanText(opts.name, 20);
    if (!name) return { error: 'Give your companion a name for the tag (up to 20 characters).' };
    user.pet.name = name;
    message = '🏷️ Tag engraved — your companion is now ' + name + '!';
  } else if (item.id === 'howl-blast') {
    const left = BLAST_COOLDOWN_MS - (t - (s.lastBlastAt || 0));
    if (left > 0) {
      return { error: 'The forest is still echoing — next Howl Blast in ' + Math.ceil(left / 60000) + ' min.' };
    }
    s.lastBlastAt = t;
    effect = 'howl-blast';
    message = '💥 AWOOOOO! Your Howl Blast echoes through The Lobby!';
  } else if (item.id === 'scratch-card') {
    /* The prize draw lives in lib/games.js and is resolved by the
     * server (Arcade card or the shop Use button) — never consume a
     * card here without paying its prize. */
    return { error: 'Scratch that card in the 🕹️ Arcade — the moon decides the prize there. 🎫' };
  } else if (item.id === 'moon-cookie') {
    effect = 'moon-cookie';
    message = '🌕 You eat the Moon Cookie. Tastes like midnight and victory.';
  }

  s.inventory[item.id] -= 1;
  if (s.inventory[item.id] <= 0) delete s.inventory[item.id];
  return { ok: true, item, message, effect };
}

/** Set/clear the custom title (unlock required). Text rules live server-side. */
function setTitle(user, rawTitle) {
  const s = ensureShopState(user);
  if (!s.owned.includes('custom-title')) {
    return { error: 'Unlock the Custom Title in the Pack Shop first. 📛' };
  }
  const title = cleanText(rawTitle, TITLE_MAX);
  s.title = title;
  return { ok: true, title };
}

module.exports = {
  CATEGORIES, CATALOG, SLOTS,
  TREAT_XP, TREAT_DAILY_CAP, BLANKET_MS, BLAST_COOLDOWN_MS, TITLE_MAX,
  itemById, ensureShopState, publicCosmetics, publicPetAura,
  serialize, buy, equip, useItem, setTitle,
};
