'use strict';
/*
 * Themes (v1.10.0) — seasonal auto themes, the member theme picker,
 * cursor trails and the day/night forest phase.
 *
 * Seasonal backgrounds already existed client-side (body[data-season]
 * particle palettes + CSS tints since the hellhound restyle); this lib
 * is the shared source of truth that names them, adds the Christmas
 * Blood Moon window (Dec 20–26), and validates the per-member picks
 * the client applies on load. The client mirrors seasonalTheme() /
 * dayPhase() against the VIEWER's local clock — the server copies here
 * drive the API payload and the tests, so the two never drift in rules.
 *
 * Member picks live on the user record (user.theme):
 *   accent: preset id (recolors the den's crimson accents for them)
 *   vibe:   background vibe id ('seasonal' = follow the season)
 *   cursor: 'off' | 'paw' | 'embers' (embers = the subtle trail the
 *           den has always had; paw prints are the new opt-in)
 * Anonymous visitors always see the defaults.
 */

const ACCENTS = [
  { id: 'crimson', name: 'Blood Crimson', color: '#e1062c', bright: '#ff1226', dark: '#8f0420' },
  { id: 'violet', name: 'Void Violet', color: '#8b5cf6', bright: '#a78bfa', dark: '#5b21b6' },
  { id: 'frost', name: 'Winter Frost', color: '#38bdf8', bright: '#7dd3fc', dark: '#0369a1' },
  { id: 'ember', name: 'Ember Orange', color: '#ff7a2e', bright: '#ffb37a', dark: '#c2410c' },
  { id: 'toxic', name: 'Toxic Mist', color: '#84cc16', bright: '#bef264', dark: '#3f6212' },
  { id: 'gold', name: 'Den Gold', color: '#d4a017', bright: '#ffd166', dark: '#92600a' },
  { id: 'rose', name: 'Moon Rose', color: '#ec4899', bright: '#f9a8d4', dark: '#9d174d' },
];

const VIBES = [
  { id: 'seasonal', name: '🌲 Seasonal (auto)', desc: 'Follow the season — Winter Frost, Ember Summer, Blood Harvest and friends.' },
  { id: 'bloodmoon', name: '🩸 Blood Moon', desc: 'The classic hellhound den: black, crimson smoke, blood-red moon.' },
  { id: 'frost', name: '❄️ Frost Den', desc: 'Cold blue dark, like the deep forest under fresh snow.' },
  { id: 'ember', name: '🔥 Ember Den', desc: 'Warm coals and campfire glow all year round.' },
  { id: 'violet-void', name: '🔮 Violet Void', desc: 'Deep purple dark with a violet haze.' },
  { id: 'toxic-mist', name: '🌿 Toxic Mist', desc: 'Swamp-green fog rolling through the pines.' },
  { id: 'golden-den', name: '🌟 Golden Den', desc: 'Warm golden lamplight over dark wood.' },
];

const CURSORS = [
  { id: 'off', name: 'Off', desc: 'No cursor trail.' },
  { id: 'paw', name: '🐾 Paw Prints', desc: 'Little paw prints pad along behind your cursor.' },
  { id: 'embers', name: '🔥 Embers', desc: 'The subtle ember trail the den has always had.' },
];

/* Named seasonal themes. Windows are the viewer's local dates;
 * Christmas Blood Moon overrides Winter Frost Dec 20–26. */
const SEASONAL_THEMES = [
  { id: 'christmas-blood-moon', name: 'Christmas Blood Moon', icon: '🎄', season: 'winter', window: 'Dec 20–26' },
  { id: 'winter-frost', name: 'Winter Frost', icon: '❄️', season: 'winter', window: 'Dec–Feb' },
  { id: 'moonblossom-spring', name: 'Moonblossom Spring', icon: '🌸', season: 'spring', window: 'Mar–May' },
  { id: 'ember-summer', name: 'Ember Summer', icon: '🔥', season: 'summer', window: 'Jun–Aug' },
  { id: 'blood-harvest', name: 'Blood Harvest', icon: '🍂', season: 'autumn', window: 'Sep–Nov' },
];

const DEFAULT_THEME = { accent: 'crimson', vibe: 'seasonal', cursor: 'embers' };

/** The seasonal theme for a Date (local components, like the client). */
function seasonalTheme(date) {
  const d = date instanceof Date ? date : new Date(date || Date.now());
  const mo = d.getMonth();
  const day = d.getDate();
  let id;
  if (mo === 11 && day >= 20 && day <= 26) id = 'christmas-blood-moon';
  else if (mo === 11 || mo <= 1) id = 'winter-frost';
  else if (mo <= 4) id = 'moonblossom-spring';
  else if (mo <= 7) id = 'ember-summer';
  else id = 'blood-harvest';
  return SEASONAL_THEMES.find((t) => t.id === id);
}

/** Day/night forest phase for a local hour (0–23) or a Date. */
function dayPhase(hourOrDate) {
  const h = hourOrDate instanceof Date ? hourOrDate.getHours() : hourOrDate;
  if (h >= 5 && h < 8) return { id: 'dawn', name: 'Dawn', icon: '🌅' };
  if (h >= 8 && h < 17) return { id: 'day', name: 'Day', icon: '☀️' };
  if (h >= 17 && h < 20) return { id: 'dusk', name: 'Dusk', icon: '🌇' };
  return { id: 'night', name: 'Night', icon: '🌙' };
}

function accentById(id) { return ACCENTS.find((a) => a.id === id) || null; }

/** Normalize user.theme in place; junk falls back to the defaults. */
function ensureThemeState(user) {
  if (!user.theme || typeof user.theme !== 'object' || Array.isArray(user.theme)) user.theme = {};
  const t = user.theme;
  if (!ACCENTS.some((a) => a.id === t.accent)) t.accent = DEFAULT_THEME.accent;
  if (!VIBES.some((v) => v.id === t.vibe)) t.vibe = DEFAULT_THEME.vibe;
  if (!CURSORS.some((c) => c.id === t.cursor)) t.cursor = DEFAULT_THEME.cursor;
  return t;
}

/**
 * Apply a member's theme pick. Only known preset ids are accepted —
 * anything else is a clean error and nothing changes. Counts an
 * accent/vibe change in stats.themePicks (the Den Decorator badge).
 * Returns { ok:true, theme, changed } or { error }.
 */
function applyTheme(user, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { error: 'Theme must be an object.' };
  }
  const t = ensureThemeState(user);
  const next = { ...t };
  if ('accent' in patch) {
    if (!ACCENTS.some((a) => a.id === patch.accent)) {
      return { error: 'Accent must be one of: ' + ACCENTS.map((a) => a.id).join(', ') + '.' };
    }
    next.accent = patch.accent;
  }
  if ('vibe' in patch) {
    if (!VIBES.some((v) => v.id === patch.vibe)) {
      return { error: 'Background vibe must be one of: ' + VIBES.map((v) => v.id).join(', ') + '.' };
    }
    next.vibe = patch.vibe;
  }
  if ('cursor' in patch) {
    if (!CURSORS.some((c) => c.id === patch.cursor)) {
      return { error: 'Cursor trail must be off, paw or embers.' };
    }
    next.cursor = patch.cursor;
  }
  const lookChanged = next.accent !== t.accent || next.vibe !== t.vibe;
  const changed = lookChanged || next.cursor !== t.cursor;
  user.theme = next;
  if (lookChanged) {
    if (!user.stats || typeof user.stats !== 'object') user.stats = {};
    user.stats.themePicks = (user.stats.themePicks || 0) + 1;
  }
  return { ok: true, theme: { ...next }, changed };
}

/** Catalog + the signed-in member's picks (null for anonymous). */
function serialize(user, now) {
  const at = now ? new Date(now) : new Date();
  return {
    accents: ACCENTS,
    vibes: VIBES,
    cursors: CURSORS,
    seasonalThemes: SEASONAL_THEMES,
    seasonalNow: seasonalTheme(at),
    dayPhaseNow: dayPhase(at),
    defaults: { ...DEFAULT_THEME },
    me: user ? { ...ensureThemeState(user) } : null,
  };
}

module.exports = {
  ACCENTS, VIBES, CURSORS, SEASONAL_THEMES, DEFAULT_THEME,
  seasonalTheme, dayPhase, accentById,
  ensureThemeState, applyTheme, serialize,
};
