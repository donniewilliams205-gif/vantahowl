'use strict';
/* Vantahowl frontend — vanilla JS SPA. All user content is escaped before render. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  me: null, csrf: null, settings: null, channels: [], gifts: [], badgesMeta: [],
  reactions: [], vibes: [], currentChannel: null, socket: null,
  gnTimer: null, uploadUrl: null,
  emotes: [], live: null, dmUnread: 0, dmPartner: null,
  party: { state: null, canHost: false, queue: [], skipVotes: 0, skipNeeded: 3, mySkipVote: false },
  emoteUploadUrl: null, bannerUrl: undefined, avatarUrl: undefined,
  notifUnread: 0, notifications: [], motto: null,
  moon: null, clipOfWeek: null, streak: null, flipCall: 'heads',
  themes: null, themePick: null, treasure: null,
  countdowns: null, welcomeChain: null, daily: null, weeklyPoll: null, winter: null,
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtTime(ts) { return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
/* Absolute time in the VIEWER's own timezone, zone name included —
 * "Sat, Dec 5 · 8:00 PM CST". Game Night is set in Donnie's zone; every
 * member sees the same instant converted to their local clock so nobody
 * has to do timezone math (or miss the drop). No timeZone option is passed
 * on purpose: the browser's own zone IS the viewer's zone. */
function fmtLocal(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' +
    d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}
/* (7) relative timestamps — "5m ago", full date on hover via title */
function fmtRel(ts) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.floor(h / 24);
  if (d < 7) return d + 'd ago';
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
function timeHtml(ts) {
  return '<span class="post-time" data-ts="' + ts + '" title="' + esc(fmtTime(ts)) + '">' + fmtRel(ts) + '</span>';
}
setInterval(() => {
  $$('.post-time[data-ts]').forEach((el) => { el.textContent = fmtRel(+el.dataset.ts); });
}, 60000);

/* Escape first, then swap :emote: tokens for approved pack emote images,
 * then highlight @mentions (regex runs on the already-escaped text, so the
 * inserted span can never carry user markup; emails don't match thanks to
 * the word-boundary lookbehind class). */
function richText(s) {
  let out = esc(s);
  if (state.emotes.length) {
    out = out.replace(/:([a-z0-9_]{2,24}):/g, (m, name) => {
      const e = state.emotes.find((x) => x.name === name);
      return e ? '<img class="emote-img" src="' + esc(e.image) + '" alt=":' + esc(name) + ':" title=":' + esc(name) + ':">' : m;
    });
  }
  out = out.replace(/(^|[^\w@])@([A-Za-z0-9_]{3,20})\b/g, '$1<span class="mention">@$2</span>');
  return out;
}

function setDmUnread(n) {
  state.dmUnread = Math.max(0, n || 0);
  const badge = $('#dmBadge');
  badge.hidden = state.dmUnread === 0;
  badge.textContent = state.dmUnread;
}

/* ---------------- notifications ---------------- */
const NOTIF_ICONS = { kudos: '🌟', gift: '🎁', dm: '✉️', mention: '📣', mod: '🛡️', emote: '😀', comment: '💬', nickname: '✨' };
function setNotifUnread(n) {
  state.notifUnread = Math.max(0, n || 0);
  const badge = $('#notifBadge');
  if (!badge) return;
  badge.hidden = state.notifUnread === 0;
  badge.textContent = state.notifUnread;
}
function renderNotifications() {
  const list = $('#notifList');
  if (!list) return;
  if (!state.notifications.length) {
    list.innerHTML = '<p class="notif-empty">All quiet in the forest — no notifications yet. 🌲</p>';
    return;
  }
  list.innerHTML = state.notifications.map((n) =>
    '<div class="notif-item' + (n.read ? '' : ' unread') + '" data-nid="' + esc(n.id) + '">' +
    '<span class="notif-icon">' + (NOTIF_ICONS[n.type] || '🔔') + '</span>' +
    '<span class="notif-body"><span class="notif-text">' + esc(n.text) + '</span> ' + timeHtml(n.createdAt) + '</span>' +
    '</div>').join('');
  list.querySelectorAll('.notif-item').forEach((el) => {
    el.addEventListener('click', () => {
      const n = state.notifications.find((x) => x.id === el.dataset.nid);
      if (n) openNotification(n);
    });
  });
}
/* Deep-link a notification click: jump to the DM / post / Console it
 * points at, close the panel, and mark just that one read. Null-safe for
 * older notifications without refs — those simply mark read. */
function openNotification(n) {
  const panel = $('#notifPanel');
  if (panel) panel.hidden = true;
  if (n.type === 'dm' && n.from && n.from.id) {
    document.querySelector('[data-nav="messages"]').click();
    openDmThread(n.from.id);
  } else if (n.type === 'mod') {
    const nav = document.querySelector('[data-nav="console"]');
    if (nav) nav.click();
  } else if (n.refId && n.refChannelId) {
    document.querySelector('[data-nav="feed"]').click();
    location.hash = 'post-' + n.refId;
    selectChannel(n.refChannelId);
  }
  markNotificationRead(n.id);
}
async function markNotificationRead(id) {
  const n = state.notifications.find((x) => x.id === id);
  if (!n || n.read) return;
  n.read = true;
  setNotifUnread(state.notifUnread - 1);
  renderNotifications();
  try {
    const data = await api('/api/notifications/read', { method: 'POST', body: { id } });
    if (data && typeof data.unreadCount === 'number') setNotifUnread(data.unreadCount);
  } catch (e) { /* local state already updated */ }
}
async function loadNotifications() {
  if (!state.me) return;
  try {
    const data = await api('/api/notifications');
    state.notifications = data.notifications || [];
    setNotifUnread(data.unreadCount);
    renderNotifications();
  } catch (e) { /* badge just stays stale until next load */ }
}
async function markNotificationsRead() {
  if (!state.me) return;
  try {
    await api('/api/notifications/read', { method: 'POST', body: {} });
    state.notifications.forEach((n) => { n.read = true; });
    setNotifUnread(0);
    renderNotifications();
  } catch (e) { toast(e.message); }
}

function applyLive() {
  const live = state.live;
  const banner = $('#liveBanner');
  if (!live) { banner.hidden = true; return; }
  banner.hidden = !live.show;
  if (live.url) banner.href = live.url;
  const titleEl = $('#liveBannerTitle');
  if (titleEl) titleEl.textContent = live.title ? ' — ' + live.title : '';
}

function renderMotto(motto) {
  const line = $('#mottoLine');
  const text = $('#mottoText');
  if (!line || !text || !motto || typeof motto.text !== 'string' || !motto.text) {
    if (line) line.hidden = true;
    return;
  }
  state.motto = motto;
  text.textContent = motto.text;
  line.hidden = false;
}

async function loadMotto() {
  try {
    renderMotto(await api('/api/motto'));
  } catch (e) { /* the hero simply stays motto-free if it cannot load */ }
}

async function api(path, opts) {
  opts = opts || {};
  const headers = { 'Content-Type': 'application/json' };
  if (state.csrf && opts.method && opts.method !== 'GET') headers['x-csrf-token'] = state.csrf;
  const res = await fetch(path, {
    method: opts.method || 'GET', headers, credentials: 'same-origin',
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty */ }
  if (!res.ok) throw new Error(data.error || ('Request failed: ' + res.status));
  return data;
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
function badgeToasts(badges) {
  (badges || []).forEach((b) => toast('🏅 Badge unlocked: ' + b.icon + ' ' + b.name));
}
/* (27) coin balance counts up when it changes */
let coinAnim = null;
function setCoins(n) {
  if (typeof n !== 'number') return;
  if (state.me) state.me.coins = n;
  const el = $('#coinCount');
  const from = parseInt(String(el.textContent).replace(/[^0-9-]/g, ''), 10) || 0;
  if (coinAnim) cancelAnimationFrame(coinAnim);
  if (from === n || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = n; return; }
  const t0 = performance.now(), dur = 650;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = Math.round(from + (n - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) coinAnim = requestAnimationFrame(step);
  };
  coinAnim = requestAnimationFrame(step);
}

/* Pack Shop cosmetics: server sends item ids, CSS classes do the glowing.
 * Ids are validated server-side against the catalog, and esc() keeps the
 * class attribute honest regardless. */
function cosmeticClass(kind, id) {
  return id ? ' ' + kind + '-' + esc(id) : '';
}
function auraClass(aura) {
  return aura ? ' aura-' + esc(aura) : '';
}
/* ---- Themes (v1.10.0) ----
 * Seasonal auto themes + day/night phase are computed from the VIEWER's
 * local clock, mirroring lib/themes.js rules. Member picks (accent /
 * vibe / cursor) come from the server on state.me.theme and are applied
 * here; anonymous visitors keep the defaults. */
function seasonalThemeNow(now) {
  const d = now || new Date();
  const mo = d.getMonth(), day = d.getDate();
  if (mo === 11 && day >= 20 && day <= 26) return { id: 'christmas-blood-moon', name: 'Christmas Blood Moon', icon: '🎄', season: 'winter' };
  if (mo === 11 || mo <= 1) return { id: 'winter-frost', name: 'Winter Frost', icon: '❄️', season: 'winter' };
  if (mo <= 4) return { id: 'moonblossom-spring', name: 'Moonblossom Spring', icon: '🌸', season: 'spring' };
  if (mo <= 7) return { id: 'ember-summer', name: 'Ember Summer', icon: '🔥', season: 'summer' };
  return { id: 'blood-harvest', name: 'Blood Harvest', icon: '🍂', season: 'autumn' };
}
function dayPhaseNow(now) {
  const h = (now || new Date()).getHours();
  if (h >= 5 && h < 8) return { id: 'dawn', name: 'Dawn', icon: '🌅' };
  if (h >= 8 && h < 17) return { id: 'day', name: 'Day', icon: '☀️' };
  if (h >= 17 && h < 20) return { id: 'dusk', name: 'Dusk', icon: '🌇' };
  return { id: 'night', name: 'Night', icon: '🌙' };
}
const THEME_FALLBACK_ACCENTS = [
  { id: 'crimson', name: 'Blood Crimson', color: '#e1062c', bright: '#ff1226', dark: '#8f0420' },
  { id: 'violet', name: 'Void Violet', color: '#8b5cf6', bright: '#a78bfa', dark: '#5b21b6' },
  { id: 'frost', name: 'Winter Frost', color: '#38bdf8', bright: '#7dd3fc', dark: '#0369a1' },
  { id: 'ember', name: 'Ember Orange', color: '#ff7a2e', bright: '#ffb37a', dark: '#c2410c' },
  { id: 'toxic', name: 'Toxic Mist', color: '#84cc16', bright: '#bef264', dark: '#3f6212' },
  { id: 'gold', name: 'Den Gold', color: '#d4a017', bright: '#ffd166', dark: '#92600a' },
  { id: 'rose', name: 'Moon Rose', color: '#ec4899', bright: '#f9a8d4', dark: '#9d174d' },
];
function themeAccents() {
  return (state.themes && state.themes.accents) || THEME_FALLBACK_ACCENTS;
}
/* Apply a member's saved picks (or the defaults when signed out). */
function applyMemberTheme(theme) {
  const t = theme || { accent: 'crimson', vibe: 'seasonal', cursor: 'embers' };
  const accent = themeAccents().find((a) => a.id === t.accent) || THEME_FALLBACK_ACCENTS[0];
  const root = document.documentElement.style;
  root.setProperty('--crimson', accent.color);
  root.setProperty('--crimson-bright', accent.bright);
  root.setProperty('--crimson-dark', accent.dark);
  root.setProperty('--canopy', accent.bright);
  if (document.body) {
    document.body.dataset.accent = accent.id;
    document.body.dataset.vibe = t.vibe || 'seasonal';
  }
  window.__cursorTrailMode = ['off', 'paw', 'embers'].includes(t.cursor) ? t.cursor : 'embers';
}
/* Wide profile banner: an equipped Pack Shop design takes the slot;
 * otherwise the member's uploaded banner image shows. */
function bannerHtml(u, extraClass) {
  const design = u && u.cosmetics && u.cosmetics.banner;
  if (design) {
    return '<div class="profile-banner-design banner-' + esc(design) + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"></div>';
  }
  if (u && u.banner) {
    return '<img class="profile-banner' + (extraClass ? ' ' + extraClass : '') + '" src="' + esc(u.banner) + '" alt="" loading="lazy">';
  }
  return '';
}
function avatarHtml(a, sizeClass) {
  const cls = 'avatar ' + (sizeClass || 'avatar-sm') +
    cosmeticClass('frame', a && a.cosmetics && a.cosmetics.frame);
  const uid = a && a.id && a.id !== 'system' ? ' data-uid="' + esc(a.id) + '"' : '';
  if (a && a.avatar) {
    return '<img class="' + cls + '"' + uid + ' src="' + esc(a.avatar) + '" alt="" loading="lazy">';
  }
  const initial = a && a.displayName ? esc(a.displayName.trim().charAt(0).toUpperCase() || '🐺') : '🐺';
  const bg = a && a.accent ? esc(a.accent) : '#E1062C';
  return '<span class="' + cls + ' avatar-fallback"' + uid + ' style="background:' + bg + '">' + initial + '</span>';
}
const LINK_LABELS = { kick: '🟢 Kick', youtube: '▶️ YouTube', twitch: '🟣 Twitch', instagram: '📸 Instagram', tiktok: '🎵 TikTok', x: '✖️ X' };
function socialLinksHtml(u) {
  if (!u || !u.links) return '';
  const items = Object.keys(LINK_LABELS).filter((k) => u.links[k]);
  if (!items.length) return '';
  return '<div class="social-links">' + items.map((k) =>
    '<a class="social-link" href="' + esc(u.links[k]) + '" target="_blank" rel="noopener">' + LINK_LABELS[k] + '</a>').join('') + '</div>';
}
const GAMERTAG_LABELS = { steam: '🎮 Steam', xbox: '🟢 Xbox', psn: '🔵 PlayStation', nintendo: '🔴 Nintendo', epic: '⚫ Epic', discord: '💬 Discord' };
function gamertagsHtml(u) {
  if (!u || !u.gamertags) return '';
  const items = Object.keys(GAMERTAG_LABELS).filter((k) => u.gamertags[k]);
  if (!items.length) return '';
  return '<div class="gamertags"><h4 class="gamertags-title">🎮 Gaming IDs — tap to copy</h4>' + items.map((k) =>
    '<button type="button" class="gamertag" data-gamertag="' + esc(u.gamertags[k]) + '" data-gamertag-label="' + esc(GAMERTAG_LABELS[k]) + '">' +
    '<span class="pd-label">' + GAMERTAG_LABELS[k] + '</span>' +
    '<span class="gamertag-id">' + esc(u.gamertags[k]) + '</span>' +
    '<span class="gamertag-copy" aria-hidden="true">📋</span></button>').join('') + '</div>';
}
async function copyGamertag(label, value) {
  const done = () => toast('📋 Copied ' + label + ' ID: ' + value);
  try {
    await navigator.clipboard.writeText(value);
    done();
    return;
  } catch (e) { /* clipboard blocked — fall back below */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    done();
  } catch (e) {
    toast(label + ' ID: ' + value);
  }
}
function bindGamertagCopy(root) {
  if (!root || !root.querySelectorAll) return;
  root.querySelectorAll('[data-gamertag]').forEach((b) => {
    b.onclick = () => copyGamertag(b.dataset.gamertagLabel, b.dataset.gamertag);
  });
}
function profileDetailsHtml(u) {
  const rows = [];
  if (u.pronouns) rows.push('<div class="profile-detail"><span class="pd-label">Pronouns</span><span>' + esc(u.pronouns) + '</span></div>');
  if (u.location) rows.push('<div class="profile-detail"><span class="pd-label">📍 Location</span><span>' + esc(u.location) + '</span></div>');
  if (u.favoriteGame) rows.push('<div class="profile-detail"><span class="pd-label">⭐ Favorite game</span><span>' + esc(u.favoriteGame) + '</span></div>');
  if (u.platform) rows.push('<div class="profile-detail"><span class="pd-label">🕹️ Platform</span><span>' + esc(u.platform) + '</span></div>');
  return rows.length ? '<div class="profile-details">' + rows.join('') + '</div>' : '';
}

function authorHtml(a) {
  if (!a) return '<span class="author">a departed wolf</span>';
  const crown = a.role === 'founder' ? ' <span class="founder-badge">👑 Founder</span>' : a.role === 'moderator' ? ' <span class="mod-badge">🛡️ Mod</span>' : a.bot ? ' <span class="bot-badge">🤖 BOT</span>' : '';
  const nick = a.nickname && a.nicknameEquipped ? ' <span class="nickname">"' + esc(a.nickname) + '"</span>' : '';
  const title = a.cosmetics && a.cosmetics.title
    ? ' <span class="title-flair">' + esc(a.cosmetics.title) + '</span>' : '';
  const playing = a.nowPlaying ? ' <span class="now-playing">🎮 ' + esc(a.nowPlaying) + '</span>' : '';
  const clan = a.clan ? ' <span class="clan-badge" style="border-color:' + esc(a.clan.color) +
    ';color:' + esc(a.clan.color) + '">' + esc(a.clan.emoji) + ' ' + esc(a.clan.name) + '</span>' : '';
  return avatarHtml(a) + ' <span class="author' + cosmeticClass('glow', a.cosmetics && a.cosmetics.glow) +
    '" data-uid="' + esc(a.id) + '" style="color:' + esc(a.accent || '#f2f0ea') + '">' + esc(a.displayName) +
    '</span>' + nick + title + clan + ' <span class="rank">' + esc(a.rank.icon) + ' ' + esc(a.rank.name) + '</span>' + crown + playing;
}

/* ---------------- night sky: stars, embers & fireflies ---------------- */
(function stars() {
  const cv = $('#stars'), ctx = cv.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let pts = [], embers = [], flies = [], snow = [], fallLeaves = [];
  /* livelier sky pack: smoke wisps, bat flights, shooting embers.
     All of it scales with the same ambience setting (skyAmb, set in size())
     and freezes under prefers-reduced-motion like everything else here. */
  let smoke = [], bats = [], flocks = [], skyAmb = 'low';
  let meteor = null, nextBatAt = 9000 + Math.random() * 14000, nextMeteorAt = 5000 + Math.random() * 9000;
  let nextFlockAt = 12000 + Math.random() * 16000;
  /* forest wildlife (v1.6.0): deer wandering the tree line, rabbits
     hopping the clearing, and a pair of wolves that now and then
     climbs the cliff to howl at the blood moon. All silhouettes,
     all occasional — the forest breathes, it does not parade. */
  let deer = [], rabbits = [], cliffWolves = null;
  let nextDeerAt = 7000 + Math.random() * 9000;
  let nextRabbitAt = 4500 + Math.random() * 7000;
  let nextWolfAt = 13000 + Math.random() * 12000;
  /* seasons: the background follows the real-world season (visitor's local
     date, northern hemisphere, meteorological seasons). Winter Dec–Feb,
     Spring Mar–May, Summer Jun–Aug, Autumn Sep–Nov. Published as
     body[data-season] so the CSS can retint the whole scene. */
  const _now = new Date();
  const _mo = _now.getMonth();
  const season = _mo === 11 || _mo <= 1 ? 'winter' : _mo <= 4 ? 'spring' : _mo <= 7 ? 'summer' : 'autumn';
  /* v1.10.0 named seasonal themes, incl. Christmas Blood Moon Dec 20–26 */
  const seasonalTheme = seasonalThemeNow(_now);
  const christmas = seasonalTheme.id === 'christmas-blood-moon';
  if (document.body) {
    document.body.dataset.season = season;
    document.body.dataset.seasonalTheme = seasonalTheme.id;
  }
  const winter = season === 'winter';
  /* per-season particle palettes (embers/fireflies stay brand-crimson kin) */
  const LEAF_COLORS = {
    winter: ['#dfe8f5', '#b9cadd', '#eef3fa'],
    spring: ['#ff9ec4', '#ffc7da', '#8fce62'],
    summer: ['#ff5a2e', '#ff1226', '#ffb37a'],
    autumn: ['#e1062c', '#ff7a2e', '#d8a03c'],
  }[season];
  const FLY_COLOR = { winter: '#9fc4ff', spring: '#a8e063', summer: '#ff4a33', autumn: '#ff9a3c' }[season];
  function size() {
    cv.width = innerWidth; cv.height = innerHeight;
    /* (1) ember/firefly density follows the ambience setting */
    let amb = 'low';
    try { amb = localStorage.getItem('vh_ambience') || 'low'; } catch (e) { /* private mode */ }
    skyAmb = amb;
    /* counts bumped ~+40% for a livelier sky, still capped for phones */
    const eCount = Math.round((amb === 'off' ? 0 : amb === 'high' ? 72 : 37) * (season === 'summer' ? 1.4 : season === 'winter' ? .7 : 1));
    const fCount = Math.round((amb === 'off' ? 0 : amb === 'high' ? 18 : 10) * (season === 'winter' ? .5 : 1));
    /* keep phones smooth: scale the heavier layers down on small screens */
    const scale = cv.width < 720 ? .55 : 1;
    const lCount = Math.round((amb === 'off' ? 10 : amb === 'high' ? 34 : 20) * scale * (season === 'autumn' ? 1.3 : season === 'winter' ? .35 : season === 'summer' ? .6 : 1));
    const sCount = !winter || amb === 'off' ? 0 : Math.round((amb === 'high' ? 118 : 63) * scale * (christmas ? 1.5 : 1));
    /* smoke wisps hugging the forest floor: none when ambience is off */
    const smCount = amb === 'off' ? 0 : amb === 'high' ? 5 : 3;
    smoke = Array.from({ length: smCount }, (_, i) => ({ fx: (i + .5) / Math.max(smCount, 1) + (Math.random() - .5) * .18, yOff: Math.random() * .09, r: .24 + Math.random() * .2, v: (Math.random() * .008 + .004) * (Math.random() < .5 ? -1 : 1), p: Math.random() * Math.PI * 2 }));
    pts = Array.from({ length: season === 'summer' ? 190 : season === 'winter' ? 155 : season === 'spring' ? 120 : 140 }, () => ({ x: Math.random() * cv.width, y: Math.random() * cv.height, r: Math.random() * 1.4 + .3, p: Math.random() * Math.PI * 2 }));
    embers = Array.from({ length: eCount }, () => ({ x: Math.random() * cv.width, y: cv.height * .55 + Math.random() * cv.height * .45, r: Math.random() * 1.8 + .7, s: Math.random() * .35 + .12, drift: Math.random() * Math.PI * 2, fl: Math.random() * Math.PI * 2, fls: .5 + Math.random() * .9 }));
    flies = Array.from({ length: fCount }, () => ({ x: Math.random() * cv.width, y: cv.height * .35 + Math.random() * cv.height * .55, r: Math.random() * 1.6 + .9, p: Math.random() * Math.PI * 2, ang: Math.random() * Math.PI * 2, spd: Math.random() * .14 + .08, turn: Math.random() * Math.PI * 2 }));
    /* ember-leaves: crimson leaves tumbling down through the whole forest */
    fallLeaves = Array.from({ length: lCount }, () => ({ x: Math.random() * cv.width, y: Math.random() * cv.height, r: Math.random() * 3.4 + 2.2, s: Math.random() * .55 + .3, p: Math.random() * Math.PI * 2, rot: Math.random() * Math.PI, hue: Math.random(), tmb: .6 + Math.random() * 1.1 }));
    /* winter snow, blended in with the embers and fireflies — never replacing them */
    snow = Array.from({ length: sCount }, () => ({ x: Math.random() * cv.width, y: Math.random() * cv.height, r: Math.random() * 1.9 + .7, s: Math.random() * .7 + .35, p: Math.random() * Math.PI * 2, amp: .5 + Math.random() * 1.1 }));
  }
  window.__skyResize = size;
  size(); addEventListener('resize', size);
  let rafId = 0;
  function draw(t) {
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const s of pts) {
      ctx.globalAlpha = .35 + .35 * Math.sin(t / 900 + s.p);
      ctx.fillStyle = '#e8e4da';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    }
    /* smoke wisps: big soft blobs crawling along the forest floor */
    const SMOKE_RGB = { winter: '168,188,225', spring: '196,84,116', summer: '255,96,44', autumn: '206,96,44' }[season];
    for (const w of smoke) {
      const wx = w.fx * cv.width, wy = cv.height * (.93 - w.yOff) + Math.sin(t / 5200 + w.p) * 9;
      const wr = w.r * cv.width * (.92 + .1 * Math.sin(t / 6100 + w.p * 2));
      const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, wr);
      g.addColorStop(0, 'rgba(' + SMOKE_RGB + ',' + (.055 + .025 * Math.sin(t / 4300 + w.p)) + ')');
      g.addColorStop(1, 'rgba(' + SMOKE_RGB + ',0)');
      ctx.globalAlpha = 1; ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(wx, wy, wr, 0, 7); ctx.fill();
      if (!reduced) {
        w.fx += w.v / 100;
        if (w.fx > 1.25) w.fx = -.25; if (w.fx < -.25) w.fx = 1.25;
      }
    }
    /* bats: small dark wings crossing the upper sky now and then.
       In winter they're mostly hibernating — rare, lone flights only. */
    if (!reduced && skyAmb !== 'off' && t >= nextBatAt) {
      nextBatAt = t + 15000 + Math.random() * 20000;
      if (season !== 'winter' || Math.random() < .3) {
        const dir = Math.random() < .5 ? 1 : -1;
        const n = season === 'winter' ? 1 : 2 + Math.floor(Math.random() * 3);
        const baseY = cv.height * (.06 + Math.random() * .2);
        for (let i = 0; i < n; i++) {
          bats.push({ x: dir > 0 ? -30 - i * 46 : cv.width + 30 + i * 46, y: baseY + (Math.random() - .5) * 44 + i * 9, dir, v: (1.1 + Math.random() * 1.1), w: 9 + Math.random() * 6, p: Math.random() * Math.PI * 2, bob: Math.random() * Math.PI * 2 });
        }
      }
    }
    for (let i = bats.length - 1; i >= 0; i--) {
      const b = bats[i];
      const flap = Math.sin(t / 85 + b.p) * .65;
      const by = b.y + Math.sin(t / 480 + b.bob) * 5;
      ctx.save();
      ctx.translate(b.x, by);
      ctx.scale(b.dir, 1);
      ctx.globalAlpha = .88;
      ctx.fillStyle = '#0a0305';
      ctx.strokeStyle = 'rgba(255,70,90,.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-b.w, -flap * b.w * .8);
      ctx.quadraticCurveTo(-b.w * .45, -b.w * .55 - flap * b.w * .5, 0, -1);
      ctx.quadraticCurveTo(b.w * .45, -b.w * .55 - flap * b.w * .5, b.w, -flap * b.w * .8);
      ctx.quadraticCurveTo(b.w * .4, b.w * .28, 0, b.w * .3);
      ctx.quadraticCurveTo(-b.w * .4, b.w * .28, -b.w, -flap * b.w * .8);
      ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(0, 0, b.w * .3, b.w * .2, 0, 0, 7); ctx.fill();
      ctx.restore();
      if (!reduced) {
        b.x += b.dir * b.v;
        if (b.x < -70 || b.x > cv.width + 70) bats.splice(i, 1);
      }
    }
    /* bird flocks: a loose V of small silhouettes crossing high and
       slow every ~25–50s — slower and higher than the bats. Winter
       flocks are bigger geese in a tighter V, heading south. */
    if (!reduced && skyAmb !== 'off' && t >= nextFlockAt) {
      nextFlockAt = t + 25000 + Math.random() * 25000;
      const dir = Math.random() < .5 ? 1 : -1;
      const n = 5 + Math.floor(Math.random() * 5);
      const baseY = cv.height * (.05 + Math.random() * .17);
      const spd = winter ? .55 + Math.random() * .25 : .7 + Math.random() * .4;
      const wing = winter ? 13 : 8 + Math.random() * 3;
      const gap = winter ? 30 : 24;
      const sx = dir > 0 ? -60 : cv.width + 60;
      for (let i = 0; i < n; i++) {
        const j = Math.ceil(i / 2), side = i === 0 ? 0 : (i % 2 ? 1 : -1);
        flocks.push({ x: sx - dir * j * gap + (Math.random() - .5) * 8, y: baseY + j * (winter ? 12 : 10) + side * 5 + (Math.random() - .5) * 6, dir, v: spd * (.92 + Math.random() * .16), w: wing * (.9 + Math.random() * .2), p: Math.random() * Math.PI * 2, bob: Math.random() * Math.PI * 2 });
      }
    }
    for (let i = flocks.length - 1; i >= 0; i--) {
      const b = flocks[i];
      const by = b.y + Math.sin(t / 700 + b.bob) * 4;
      const wy = Math.sin(t / 150 + b.p) * b.w * .55;
      ctx.save();
      ctx.translate(b.x, by);
      ctx.globalAlpha = .78;
      ctx.strokeStyle = '#0a0305';
      ctx.lineWidth = 1.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-b.w, wy);
      ctx.quadraticCurveTo(-b.w * .4, -b.w * .35, 0, 0);
      ctx.quadraticCurveTo(b.w * .4, -b.w * .35, b.w, wy);
      ctx.stroke();
      ctx.restore();
      if (!reduced) {
        b.x += b.dir * b.v;
        if (b.x < -90 || b.x > cv.width + 90) flocks.splice(i, 1);
      }
    }
    /* ---------- forest wildlife: deer, rabbits, cliff wolves ---------- */
    const groundScale = Math.max(.62, Math.min(1.05, cv.width / 1200));
    const feetY = cv.height - 15 * groundScale;
    const critterFill = '#150a0e';
    const critterRim = 'rgba(255,90,110,.34)';
    /* deer: a slow silhouette crossing the tree line every ~40–80s,
       sometimes with a fawn trailing; may pause mid-clearing to graze */
    if (!reduced && skyAmb !== 'off' && t >= nextDeerAt) {
      nextDeerAt = t + 40000 + Math.random() * 40000;
      if (deer.length < 2) {
        const dir = Math.random() < .5 ? 1 : -1;
        const mk = (size, behind) => ({
          x: dir > 0 ? -90 - behind : cv.width + 90 + behind,
          dir, size, v: (.32 + Math.random() * .16) * groundScale,
          phase: Math.random() * Math.PI * 2,
          grazeAt: .25 + Math.random() * .5, grazeUntil: 0, grazed: false,
        });
        deer.push(mk(1, 0));
        if (Math.random() < .45) deer.push(mk(.58, 95 * groundScale)); // fawn
      }
    }
    for (let i = deer.length - 1; i >= 0; i--) {
      const d = deer[i];
      const u = groundScale * d.size;
      const grazing = t < d.grazeUntil;
      const headDown = grazing ? Math.min(1, (d.grazeUntil - t) / 600) *
        Math.min(1, Math.max(0, (t - (d.grazeUntil - 3200)) / 600)) : 0;
      ctx.save();
      ctx.translate(d.x, feetY);
      ctx.scale(d.dir * u, u);
      ctx.globalAlpha = .92;
      ctx.fillStyle = critterFill;
      ctx.strokeStyle = critterRim;
      ctx.lineWidth = 1.1;
      const bob = grazing ? 0 : Math.sin(d.phase * 2) * 1.1;
      /* legs: diagonal pairs swing against each other */
      ctx.lineCap = 'round';
      const leg = (hipX, swing) => {
        const kneeX = hipX + Math.sin(swing) * 7, hoofX = hipX + Math.sin(swing + .5) * 10;
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = critterFill;
        ctx.beginPath();
        ctx.moveTo(hipX, -30 + bob);
        ctx.lineTo(kneeX, -16);
        ctx.lineTo(hoofX, 0);
        ctx.stroke();
      };
      const sw = grazing ? .12 : d.phase;
      leg(-15, sw + Math.PI); leg(13, sw);
      leg(-10, sw); leg(17, sw + Math.PI);
      /* body */
      ctx.beginPath();
      ctx.ellipse(0, -36 + bob, 23, 10.5, 0, 0, 7);
      ctx.fill(); ctx.strokeStyle = critterRim; ctx.lineWidth = 1; ctx.stroke();
      /* tail */
      ctx.beginPath();
      ctx.moveTo(-22, -42 + bob); ctx.lineTo(-27, -33 + bob); ctx.lineTo(-20, -33 + bob);
      ctx.closePath(); ctx.fill();
      /* neck + head (lowers to graze) */
      const hx = 30 + headDown * 7, hy = -58 + bob + headDown * 30;
      ctx.beginPath();
      ctx.moveTo(13, -44 + bob);
      ctx.quadraticCurveTo(22, -52 + bob + headDown * 14, hx - 3, hy + 3);
      ctx.lineTo(hx + 3, hy + 8);
      ctx.quadraticCurveTo(20, -38 + bob + headDown * 10, 17, -30 + bob);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(.5 + headDown * .9);
      ctx.beginPath(); ctx.ellipse(0, 0, 7.5, 4.2, 0, 0, 7); ctx.fill(); ctx.stroke();
      ctx.beginPath(); /* ear */
      ctx.ellipse(-5, -4, 4.6, 1.9, -.7, 0, 7); ctx.fill();
      ctx.restore();
      /* antlers (the big one only) */
      if (d.size > .8) {
        ctx.strokeStyle = critterFill;
        ctx.lineWidth = 1.9;
        const ax = hx - 4, ay = hy - 3;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(ax - 3, ay - 11 + headDown * 6, ax - 8, ay - 17 + headDown * 10);
        ctx.moveTo(ax - 2, ay - 7 + headDown * 4);
        ctx.lineTo(ax + 3, ay - 13 + headDown * 7);
        ctx.moveTo(ax - 5, ay - 12 + headDown * 7);
        ctx.lineTo(ax - 11, ay - 15 + headDown * 9);
        ctx.stroke();
      }
      ctx.restore();
      if (!reduced) {
        const frac = d.dir > 0 ? d.x / cv.width : 1 - d.x / cv.width;
        if (!d.grazed && frac > d.grazeAt && frac < .92) {
          d.grazed = true;
          d.grazeUntil = t + 3200;
        }
        if (!grazing) {
          d.x += d.dir * d.v;
          d.phase += .045 * (d.v / groundScale) * 2.4;
        }
        if (d.x < -130 || d.x > cv.width + 130) deer.splice(i, 1);
      }
    }
    /* rabbits: hop-pause-hop across the clearing every ~25–55s */
    if (!reduced && skyAmb !== 'off' && t >= nextRabbitAt) {
      nextRabbitAt = t + 25000 + Math.random() * 30000;
      if (rabbits.length < 3) {
        const dir = Math.random() < .5 ? 1 : -1;
        const n = 1 + Math.floor(Math.random() * 3);
        for (let k = 0; k < n; k++) {
          rabbits.push({
            x: dir > 0 ? -40 - k * 55 : cv.width + 40 + k * 55,
            dir, size: .8 + Math.random() * .35,
            phase: Math.random() * Math.PI * 2, hop: 0,
          });
        }
      }
    }
    for (let i = rabbits.length - 1; i >= 0; i--) {
      const r = rabbits[i];
      const u = groundScale * r.size;
      const hopCycle = (t / 620 + r.phase) % 1;
      const airborne = hopCycle < .55 ? Math.sin(hopCycle / .55 * Math.PI) : 0;
      const lift = airborne * 15;
      ctx.save();
      ctx.translate(r.x, feetY - lift * u);
      ctx.scale(r.dir * u, u);
      ctx.globalAlpha = .92;
      ctx.fillStyle = critterFill;
      ctx.strokeStyle = critterRim;
      ctx.lineWidth = 1;
      /* body + head */
      ctx.beginPath(); ctx.ellipse(0, -8, 10.5, 6.8, -.12, 0, 7); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(10, -13, 4.8, 0, 7); ctx.fill(); ctx.stroke();
      /* long ears swept back, bouncing with the hop */
      const earSwing = airborne * .35;
      ctx.beginPath(); ctx.ellipse(5.5, -20, 2.1, 7.5, .55 + earSwing, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(8.5, -20.5, 2.1, 8, .38 + earSwing, 0, 7); ctx.fill();
      /* feet + pale tail */
      ctx.beginPath(); ctx.ellipse(7, -1.6, 4.6, 1.9, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-6, -1.6, 5.2, 2.1, 0, 0, 7); ctx.fill();
      ctx.globalAlpha = .5;
      ctx.fillStyle = '#d8d3c8';
      ctx.beginPath(); ctx.arc(-10.5, -10, 2.6, 0, 7); ctx.fill();
      ctx.restore();
      if (!reduced) {
        /* advance only while airborne: hop, pause, hop */
        if (airborne > 0) r.x += r.dir * (1.5 + airborne * 1.6) * groundScale;
        if (r.x < -80 || r.x > cv.width + 80) rabbits.splice(i, 1);
      }
    }
    /* cliff wolves: every ~55–100s a pair fades in on the left cliff
       top, one howling at the blood moon, and melts back into the dark.
       Anchored to the SVG scene's slice math so they stand on the rock;
       on narrow screens the cliff is cropped away (like the cliff owl),
       so they simply stay home. */
    if (!reduced && skyAmb !== 'off' && !cliffWolves && t >= nextWolfAt) {
      cliffWolves = { born: t, stay: 15000 };
      nextWolfAt = t + 55000 + Math.random() * 45000;
    }
    if (cliffWolves) {
      const age = t - cliffWolves.born;
      if (age > cliffWolves.stay || reduced) cliffWolves = null;
      else {
        const forestH = cv.width <= 720 ? 140 : 250;
        const sc = Math.max(cv.width / 1440, forestH / 260);
        const cliffX = (vx) => cv.width / 2 + (vx - 720) * sc;
        const cliffY = (vy) => cv.height - (260 - vy) * sc;
        const fade = Math.min(1, age / 2600, (cliffWolves.stay - age) / 2600);
        const drawWolf = (vx, size, howling, sway) => {
          const x = cliffX(vx), y = cliffY(46);
          if (x < 24 || x > cv.width - 10) return;
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(sc * size, sc * size);
          ctx.rotate(Math.sin(t / 2600 + sway) * .012);
          ctx.globalAlpha = .94 * Math.max(0, fade);
          ctx.fillStyle = '#0a0406';
          ctx.strokeStyle = 'rgba(255,90,110,.4)';
          ctx.lineWidth = 1.1;
          const snoutY = howling ? -59 : -47, snoutX = howling ? -21 : -24;
          ctx.beginPath();
          ctx.moveTo(15, 0);
          ctx.quadraticCurveTo(21, -5, 17, -15);
          ctx.quadraticCurveTo(13, -31, 3, -41);
          ctx.lineTo(-1, -47);
          ctx.lineTo(-5, -55); /* ear */
          ctx.lineTo(-3, -48);
          ctx.quadraticCurveTo(-12, snoutY + 6, snoutX, snoutY); /* muzzle */
          ctx.lineTo(-13, -43); /* jaw */
          ctx.quadraticCurveTo(-8, -37, -8, -29);
          ctx.lineTo(-7, -11);
          ctx.lineTo(-8, 0);
          ctx.lineTo(-2, 0);
          ctx.lineTo(-1, -10);
          ctx.quadraticCurveTo(4, -6, 9, -2);
          ctx.lineTo(15, 0);
          ctx.closePath();
          ctx.fill(); ctx.stroke();
          /* tail curled around the haunch */
          ctx.beginPath();
          ctx.ellipse(17, -3, 8, 3.2, .35, 0, 7);
          ctx.fill();
          ctx.restore();
        };
        drawWolf(226, 1, true, 0);
        drawWolf(256, .76, false, 2.1);
      }
    }
    /* shooting embers: a fast crimson-gold streak, every so often */
    if (!reduced && skyAmb !== 'off' && !meteor && t >= nextMeteorAt) {
      const dir = Math.random() < .5 ? 1 : -1;
      meteor = { x: cv.width * (.15 + Math.random() * .7), y: cv.height * (.04 + Math.random() * .16), vx: dir * (5.5 + Math.random() * 3.5), vy: 2.6 + Math.random() * 2.2, born: t };
      nextMeteorAt = t + 8000 + Math.random() * 12000;
    }
    if (meteor) {
      const fade = Math.max(0, 1 - (t - meteor.born) / 1100);
      const tx = meteor.x - meteor.vx * 13, ty = meteor.y - meteor.vy * 13;
      const g = ctx.createLinearGradient(meteor.x, meteor.y, tx, ty);
      g.addColorStop(0, 'rgba(255,217,160,' + .95 * fade + ')');
      g.addColorStop(.35, 'rgba(255,110,50,' + .65 * fade + ')');
      g.addColorStop(1, 'rgba(255,18,38,0)');
      ctx.globalAlpha = 1; ctx.strokeStyle = g; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(meteor.x, meteor.y); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.globalAlpha = .9 * fade; ctx.fillStyle = '#ffe9c4';
      ctx.beginPath(); ctx.arc(meteor.x, meteor.y, 1.9, 0, 7); ctx.fill();
      if (!reduced) {
        meteor.x += meteor.vx; meteor.y += meteor.vy;
        if (fade <= 0 || meteor.x < -80 || meteor.x > cv.width + 80 || meteor.y > cv.height * .6) meteor = null;
      } else meteor = null;
    }
    ctx.globalAlpha = 1;
    /* embers drifting up off the forest floor — flickering, swaying */
    for (const e of embers) {
      ctx.globalAlpha = (.3 + .3 * Math.sin(t / 700 + e.drift)) * (.55 + .45 * Math.sin(t / (130 / e.fls) + e.fl));
      ctx.fillStyle = '#ff3b1f';
      ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, 7); ctx.fill();
      if (!reduced) {
        e.y -= e.s; e.x += Math.sin(t / 900 + e.drift) * .34 + Math.sin(t / 260 + e.fl) * .07;
        if (e.y < cv.height * .3) { e.y = cv.height + 6; e.x = Math.random() * cv.width; }
      }
    }
    /* fireflies wandering the tree line — smooth wandering turns now */
    for (const f of flies) {
      const glow = .25 + .55 * Math.max(0, Math.sin(t / 1300 + f.p));
      ctx.globalAlpha = glow;
      ctx.fillStyle = FLY_COLOR;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 7); ctx.fill();
      if (!reduced) {
        f.ang += Math.sin(t / 1600 + f.turn) * .045 + (Math.random() - .5) * .02;
        /* steer gently back toward the band when near an edge */
        if (f.x < cv.width * .06) f.ang += .06; if (f.x > cv.width * .94) f.ang -= .06;
        if (f.y < cv.height * .3) f.ang += (Math.PI / 2 - f.ang) * .03;
        if (f.y > cv.height * .92) f.ang += (-Math.PI / 2 - f.ang) * .03;
        f.x += Math.cos(f.ang) * f.spd + Math.sin(t / 2100 + f.p) * .08;
        f.y += Math.sin(f.ang) * f.spd * .7 + Math.cos(t / 1700 + f.p) * .07;
        if (f.x < -8) f.x = cv.width + 8; if (f.x > cv.width + 8) f.x = -8;
        if (f.y < cv.height * .25) f.y = cv.height * .25; if (f.y > cv.height + 8) f.y = cv.height * .5;
      }
    }
    /* ember-leaves tumbling down, swaying and flipping as they fall */
    for (const l of fallLeaves) {
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(l.rot);
      ctx.scale(.3 + .7 * Math.abs(Math.sin(t / (430 / l.tmb) + l.p)), 1);
      ctx.globalAlpha = .5 + .3 * Math.sin(t / 800 + l.p);
      ctx.fillStyle = l.hue < .55 ? LEAF_COLORS[0] : l.hue < .85 ? LEAF_COLORS[1] : LEAF_COLORS[2];
      ctx.beginPath(); ctx.ellipse(0, 0, l.r, l.r * .55, 0, 0, 7); ctx.fill();
      ctx.restore();
      if (!reduced) {
        l.y += l.s; l.x += Math.sin(t / 1300 + l.p) * .6; l.rot += .008 + l.s * .01;
        if (l.y > cv.height + 10) { l.y = -10; l.x = Math.random() * cv.width; }
      }
    }
    /* winter snow drifting down through the firelight, swaying wide */
    for (const s of snow) {
      ctx.globalAlpha = .35 + .35 * Math.sin(t / 1100 + s.p);
      ctx.fillStyle = '#f4f7ff';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
      if (!reduced) {
        s.y += s.s; s.x += Math.sin(t / 1700 + s.p) * .55 * s.amp;
        if (s.y > cv.height + 6) { s.y = -6; s.x = Math.random() * cv.width; }
      }
    }
    ctx.globalAlpha = 1;
    if (!reduced) rafId = requestAnimationFrame(draw);
  }
  if (reduced) draw(0); else rafId = requestAnimationFrame(draw);
  /* living-forest pack: rest the sky while the tab is hidden */
  document.addEventListener('visibilitychange', () => {
    if (reduced) return;
    if (document.hidden) { cancelAnimationFrame(rafId); rafId = 0; }
    else if (!rafId) rafId = requestAnimationFrame(draw);
  });
})();

/* ---------------- bootstrap ---------------- */
async function boot() {
  const data = await api('/api/bootstrap');
  state.settings = data.settings;
  state.me = data.user;
  state.csrf = data.csrfToken;
  state.channels = data.channels;
  state.gifts = data.gifts;
  state.badgesMeta = data.badges;
  state.reactions = data.reactions;
  state.vibes = data.vibes;
  state.emotes = data.emotes || [];
  state.themes = data.themes || null;
  applyMemberTheme(state.me && state.me.theme);
  state.live = data.live || null;
  state.wheel = Array.isArray(data.wheel) ? data.wheel : null;
  if (data.motto) renderMotto(data.motto); else loadMotto();
  state.moon = data.moon || null;
  state.clipOfWeek = data.clipOfWeek || null;
  state.streak = data.streak || null;
  state.treasure = data.treasure || null;
  state.countdowns = data.countdowns || null;
  state.welcomeChain = data.welcomeChain || null;
  state.daily = data.daily || null;
  if (data.weeklyPoll) renderWeeklyPoll(data.weeklyPoll); else loadWeeklyPoll();
  if (data.winter) renderWinter(data.winter); else loadWinter();
  renderWelcomeChain();
  renderClipWeekCard();
  renderStreakCard();
  if (state.streak && state.streak.bonus > 0) {
    setTimeout(() => toast('🔥 ' + state.streak.milestone + '-day login streak milestone: +' + state.streak.bonus + ' 🪙!'), 600);
  }
  applyLive();
  setDmUnread(data.dmUnread || 0);
  renderOnlineCount(data.onlineCount);
  renderEmoteBar();
  renderHeader();
  renderChannels();
  applySettings();
  loadHowl();
  const lobby = state.channels.find((c) => c.name === 'The Lobby') || state.channels[0];
  if (lobby) selectChannel(lobby.id);
  placeTreasureChest(state.treasure);
  if (state.me) { connectSocket(); loadNotifications(); }
  renderVibes();
}

function applySettings() {
  const s = state.settings;
  document.title = s.siteName + ' — One Pack. One Howl.';
  $('#brandName').textContent = s.siteName.toUpperCase();
  $('#heroTitle').textContent = s.siteName.toUpperCase();
  $('#announcement').textContent = s.announcement || '';
  clearInterval(state.gnTimer);
  /* Hero card = the next Game Night. A founder-set future date in the
   * Console still overrides; otherwise it sets itself to Saturday
   * 8 PM CT (v1.12.0) — no manual date-setting needed. The sidebar
   * board below lists every auto countdown. */
  const founderGn = s.gameNight && s.gameNight.at &&
    new Date(s.gameNight.at).getTime() > Date.now() - 3 * 36e5
    ? s.gameNight : null;
  const autoGn = (state.countdowns || []).find((c) => c.id === 'game-night');
  const gnAt = founderGn ? new Date(founderGn.at).getTime()
    : (autoGn ? autoGn.at : (nextGameNight().at || null));
  if (gnAt) {
    $('#gameNightCard').hidden = false;
    $('#gnLabel').textContent = '🎮 ' + (founderGn ? founderGn.label : 'Game Night — Saturdays 8 PM CT');
    const target = gnAt;
    const gnTimeEl = $('#gnTime');
    if (gnTimeEl) gnTimeEl.textContent = '🕗 ' + fmtLocal(target);
    const tick = () => {
      const diff = target - Date.now();
      if (diff <= 0) { $('#gnCount').textContent = 'Happening now — howl loud! 🐺'; return; }
      const d = Math.floor(diff / 864e5), h = Math.floor(diff / 36e5) % 24, m = Math.floor(diff / 6e4) % 60, sec = Math.floor(diff / 1e3) % 60;
      $('#gnCount').textContent = (d ? d + 'd ' : '') + h + 'h ' + m + 'm ' + sec + 's';
    };
    tick(); state.gnTimer = setInterval(tick, 1000);
  } else {
    $('#gameNightCard').hidden = true;
  }
}

function renderHeader() {
  const me = state.me;
  $('#navAuthBtn').hidden = !!me;
  $('#userChip').hidden = !me;
  $('#coinPill').hidden = !me;
  $('#notifWrap').hidden = !me;
  $('#composer').hidden = !me;
  $('#signinHint').hidden = !!me;
  $('#lfgFormCard').hidden = !me;
  $('#chatHint').hidden = !!me;
  $('#consoleNav').hidden = !(me && (me.role === 'founder' || me.role === 'moderator'));
  if (me) {
    const chipAva = $('#userChipAvatar');
    if (chipAva) chipAva.innerHTML = avatarHtml(me);
    $('#userChipName').textContent = me.displayName;
    $('#userChipBadge').innerHTML = me.role === 'founder' ? '<span class="founder-badge">👑 Founder</span>' : me.role === 'moderator' ? '<span class="mod-badge">🛡️ Mod</span>' : '';
    setCoins(me.coins);
  }
}

function chanSlug(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }

function renderChannels() {
  const box = $('#channelList');
  box.innerHTML = '';
  for (const c of state.channels) {
    const b = document.createElement('button');
    b.className = 'chan-' + chanSlug(c.name) + (state.currentChannel === c.id ? ' active' : '');
    b.innerHTML = esc(c.emoji) + ' ' + esc(c.name) + (c.topic ? '<span class="channel-topic">' + esc(c.topic) + '</span>' : '');
    b.onclick = () => selectChannel(c.id);
    box.appendChild(b);
  }
}

function renderChannelBanner(ch) {
  const banner = $('#channelBanner');
  /* (39) Clip Contest strip — lives in Clips & Videos, hides itself after Dec 12, 2026 */
  const strip = $('#contestStrip');
  if (strip) strip.hidden = !(ch && ch.name === 'Clips & Videos' && Date.now() < new Date('2026-12-13T06:00:00Z').getTime());
  if (!ch) { banner.hidden = true; return; }
  banner.hidden = false;
  banner.className = 'channel-banner chan-' + chanSlug(ch.name);
  const anonNote = ch.anonymous
    ? '<div class="cb-anon">🎭 Anonymous here — your name is never shown on posts or chat. The server keeps authorship for moderation and the Pack Guardian still scans. Text only, 2 confessions/hour.</div>' : '';
  banner.innerHTML = '<span class="cb-emoji">' + esc(ch.emoji) + '</span>' +
    '<div><div class="cb-name">' + esc(ch.name) + '</div>' +
    (ch.topic ? '<div class="cb-topic">' + esc(ch.topic) + '</div>' : '') + '</div>' +
    (ch.gate ? '<span class="cb-gate">' + esc(ch.gate) + '</span>' : '') + anonNote;
  const composerText = $('#postText');
  if (composerText) {
    composerText.placeholder = ch.anonymous
      ? 'Confess anonymously… 🎭 (no name shown)'
      : 'Howl something to the pack…';
    composerText.maxLength = ch.anonymous ? 1000 : 2000;
  }
  const chatInput = $('#chatInput');
  if (chatInput) chatInput.placeholder = ch.anonymous
    ? 'Chat anonymously… 🎭'
    : 'Message the pack… (try /roll 2d6 🎲)';
}

function selectChannel(id) {
  state.currentChannel = id;
  renderChannels();
  const ch = state.channels.find((c) => c.id === id);
  $('#chatChannelName').textContent = ch ? ch.name : '';
  renderChannelBanner(ch);
  updateTreasureChestVisibility();
  updateTavernHearth(ch);
  updateQuestBoardPin(ch);
  restoreDraft(); // (12) bring back this channel's unsent words
  loadFeed();
  if (state.socket) state.socket.emit('chat:join', id);
  else loadChatHistory(id);
}

/* ---------------- The Tavern Hearth ----------------
 * The Tavern channel gets a living fireplace banner + a warm glow.
 * State comes from /api/tavern; the fire is shared by the whole pack.
 * While the Tavern is open we re-check every 30s, and a 1s ticker runs
 * the Toss-a-Log cooldown countdown on the button. */
let tavernState = null;      // last /api/tavern payload
let tavernCooldownEnd = 0;   // local timestamp when my cooldown lifts
let tavernNextPoll = 0;      // local timestamp of the next background refresh
const HEARTH_STAGE_EMOJI = { 0: '💨', 1: '✨', 2: '🔥', 3: '🔥', 4: '🌋' };

function inTavern() {
  const ch = state.channels.find((c) => c.id === state.currentChannel);
  return !!ch && ch.name === 'The Tavern';
}

function updateTavernHearth(ch) {
  const box = $('#tavernHearth');
  const feed = $('#view-feed');
  const isTavern = !!ch && ch.name === 'The Tavern';
  if (feed) feed.classList.toggle('tavern-glow', isTavern);
  if (!box) return;
  if (!isTavern) { box.hidden = true; box.innerHTML = ''; tavernState = null; return; }
  box.hidden = false;
  if (!state.me) {
    /* Signed-out packmates still get the cozy scene — just no log to toss. */
    box.className = 'tavern-hearth hearth-stage-1';
    box.innerHTML = hearthSceneHtml(1) +
      '<div class="hearth-info"><div class="hearth-stage">✨ The Tavern Hearth</div>' +
      '<div class="hearth-meta">The fire crackles softly, tended by the pack. Sign in to toss a log. 🪵</div></div>';
    return;
  }
  loadTavernHearth();
}

function hearthSceneHtml(stageIndex) {
  let embers = '';
  for (let i = 1; i <= 6; i++) embers += '<span class="hearth-ember e' + i + '"></span>';
  return '<div class="hearth-scene"><div class="hearth-fire">' +
    '<div class="hearth-smoke"></div>' +
    '<div class="flame flame-outer"></div><div class="flame flame-mid"></div><div class="flame flame-inner"></div>' +
    embers +
    '<div class="hearth-logs"></div>' +
    '</div></div>';
}

function renderTavernHearth() {
  const box = $('#tavernHearth');
  if (!box || !tavernState) return;
  const s = tavernState;
  box.className = 'tavern-hearth hearth-stage-' + s.stageIndex;
  const keeper = s.lastKeeper
    ? 'Last log tossed by <b>' + esc(s.lastKeeper) + '</b>'
    : 'No logs yet today — the hearth waits for its first keeper';
  box.innerHTML = hearthSceneHtml(s.stageIndex) +
    '<div class="hearth-info">' +
      '<div class="hearth-stage">' + (HEARTH_STAGE_EMOJI[s.stageIndex] || '🔥') + ' ' + esc(s.stage) + '</div>' +
      '<div class="hearth-meta">Fire level <b>' + s.level + '%</b> · ' + keeper + '</div>' +
      '<div class="hearth-bar"><div class="hearth-fill" style="width:' + s.level + '%"></div></div>' +
    '</div>';
  const btn = document.createElement('button');
  btn.className = 'btn gold hearth-btn';
  btn.id = 'tossLogBtn';
  btn.textContent = '🪵 Toss a Log';
  btn.onclick = tossLog;
  box.appendChild(btn);
  paintTossButton();
}

/* Enable/disable the toss button from the local cooldown clock. */
function paintTossButton() {
  const btn = $('#tossLogBtn');
  if (!btn) return;
  const left = Math.ceil((tavernCooldownEnd - Date.now()) / 1000);
  if (left > 0) {
    btn.disabled = true;
    btn.textContent = '🪵 Next log in ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
  } else {
    btn.disabled = false;
    btn.textContent = '🪵 Toss a Log';
  }
}

async function loadTavernHearth() {
  if (!state.me || !inTavern()) return;
  try {
    tavernState = await api('/api/tavern');
    tavernCooldownEnd = Date.now() + (tavernState.myCooldownSec || 0) * 1000;
    renderTavernHearth();
  } catch (e) { /* hearth stays as-is; the next poll retries */ }
}

async function tossLog() {
  const btn = $('#tossLogBtn');
  if (btn) btn.disabled = true;
  try {
    tavernState = await api('/api/tavern/log', { method: 'POST', body: {} });
    tavernCooldownEnd = Date.now() + (tavernState.myCooldownSec || 0) * 1000;
    renderTavernHearth();
    toast('🪵 Log on the fire — ' + tavernState.stage + ' (' + tavernState.level + '%)');
  } catch (e) {
    toast(e.message);
    loadTavernHearth();
  }
}

/* 1s ticker: run the cooldown countdown; refresh the fire every 30s. */
setInterval(() => {
  if (!inTavern() || !state.me) return;
  paintTossButton();
  if (Date.now() >= tavernNextPoll) {
    tavernNextPoll = Date.now() + 30000;
    loadTavernHearth();
  }
}, 1000);

/* ---------------- saved posts ---------------- */
function refreshPosts() {
  const savedView = $('#view-saved');
  if (savedView && !savedView.hidden) loadBookmarks();
  else loadFeed();
}
async function loadBookmarks() {
  const list = $('#savedList');
  if (!list) return;
  if (!state.me) {
    list.innerHTML = '<div class="card"><p class="muted">Sign in to save posts — your den of bookmarks waits for you here. 🔖</p></div>';
    return;
  }
  try {
    const data = await api('/api/me/bookmarks');
    list.innerHTML = '';
    if (!data.posts.length) {
      list.innerHTML = '<div class="card"><p class="muted">Nothing saved yet — tap 🔖 Save on any post and it will wait for you here.</p></div>';
      return;
    }
    for (const p of data.posts) list.appendChild(postEl(p));
    bindPostEvents(list);
  } catch (e) { toast(e.message); }
}

/* ---------------- feed ---------------- */
async function loadFeed() {
  const id = state.currentChannel;
  if (!id) return;
  const data = await api('/api/channels/' + id + '/feed');
  const list = $('#feedList');
  const ch = state.channels.find((c) => c.id === id);
  /* (13) if the feed changed while the reader is scrolled down, offer the pill */
  const sig = data.posts.map((p) => p.id).join(',') + '|' + data.polls.map((p) => p.id).join(',');
  const feedChanged = state.feedChannel === id && state.feedSig && sig !== state.feedSig;
  const wasScrolled = window.scrollY > 500;
  list.classList.toggle('gallery', !!ch && ['Pics', 'Pack Pets', 'Clips & Videos', 'Setup Showcase', 'Express Yourself'].includes(ch.name));
  list.innerHTML = '';
  renderLobbySlot(data);
  renderJukebox(data.jukebox);
  $('#spotlightSlot').innerHTML = data.spotlight ? postHtml(data.spotlight, true) : '';
  $('#songSlot').innerHTML = data.songOfDay
    ? '<div class="card post spotlight"><div class="spotlight-tag">🎵 SONG OF THE DAY</div><h3>' + esc(data.songOfDay.title) + '</h3>' +
      ytFacade(data.songOfDay.youtubeId) + '</div>'
    : '';
  for (const poll of data.polls) list.appendChild(pollEl(poll));
  for (const post of data.posts) list.appendChild(postEl(post));
  if (!data.polls.length && !data.posts.length) {
    /* (41) friendly per-channel empty states */
    const EMPTY = {
      'Pics': '📸 No pics yet — drop the first snapshot of the pack.',
      'Music': '🎵 Quiet in here — queue the first track and set the vibe.',
      'Pack Pets': '🐾 No pets yet — the pack demands pet pics. Show us your familiars!',
      'Clips & Videos': '🎬 No clips yet — post the first banger. (Psst: the Clip Contest opens Wed Dec 9 🏆)',
      'Setup Showcase': '🖥️ No setups yet — show the pack your battlestation.',
      'Express Yourself': '🎨 Blank canvas — drop the first piece of you.',
      'Loot & Wins': '🏆 No flexes yet — post the first big win.',
      'Memes': '😂 No memes yet — the pack needs its first laugh.',
      'The Workshop': '🔧 No questions yet — ask the pack anything tech.',
    };
    list.innerHTML = '<div class="card"><p class="muted">' + (ch && EMPTY[ch.name] ? EMPTY[ch.name] : 'Nothing here yet — be the first to howl. 🐺') + '</p></div>';
  }
  bindPostEvents(list);
  bindPostEvents($('#spotlightSlot'));
  state.feedChannel = id;
  state.feedSig = sig;
  if (feedChanged && wasScrolled) $('#newPostsPill').hidden = false;
  /* shared post links land on the post */
  if (location.hash && location.hash.indexOf('#post-') === 0) {
    try {
      const target = document.querySelector(location.hash);
      if (target) setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    } catch (e) { /* odd hash — ignore */ }
  }
}

/* Lobby extras: Pack MVP spotlight + upcoming events with RSVP. */
function renderLobbySlot(data) {
  const slot = $('#lobbySlot');
  let html = '';
  /* (37) first-visit "Start here" card — Lobby only, once per device */
  const ch = state.channels.find((c) => c.id === state.currentChannel);
  let welcomeDismissed = true;
  try { welcomeDismissed = !!localStorage.getItem('vh_welcome_dismissed'); } catch (e) { /* private mode */ }
  if (state.me && ch && ch.name === 'The Lobby' && !welcomeDismissed) {
    html += '<div class="card welcome-card" id="welcomeCard"><button class="welcome-x" id="welcomeX" aria-label="Dismiss">✕</button>' +
      '<h3>🌲 Start here, ' + esc(state.me.displayName) + '</h3>' +
      '<ol><li>Say hi in <b>The Lobby</b> — the pack bites friendly. 🐺</li>' +
      '<li>Drop a clip or pic in <b>Clips &amp; Videos</b> or <b>Pics</b>.</li>' +
      '<li>Show up for <b>Game Night — Saturdays 8 PM CT</b>. 🎮</li></ol></div>';
  }
  if (data.mvp) {
    html += '<div class="card post spotlight"><div class="spotlight-tag">⭐ PACK MVP OF THE WEEK</div>' +
      '<div class="post-head"><div>' + authorHtml(data.mvp.user) + '</div><span class="post-time">' + data.mvp.weeklyPoints + ' pts this week</span></div>' +
      '<p class="muted">The most active wolf in the pack right now. Howl loud for them! 🐺</p></div>';
  }
  if (data.events && data.events.length) {
    html += '<div class="card"><h3>📅 Coming Up</h3>' + data.events.map((e) =>
      '<div class="event-row"><div><b>' + esc(e.title) + '</b> <span class="muted">· ' + esc(e.kind) + ' · ' +
      fmtLocal(e.at) + '</span>' +
      (e.description ? '<br><span class="muted">' + esc(e.description) + '</span>' : '') +
      '<br><span class="tiny muted">' + e.going + ' going</span></div>' +
      (state.me ? '<button class="btn ' + (e.mine ? 'gold' : 'ghost') + ' small" data-rsvp="' + e.id + '">' + (e.mine ? '✓ Going' : 'RSVP') + '</button>' : '') +
      '</div>').join('') + '</div>';
  }
  slot.innerHTML = html;
  const wx = slot.querySelector('#welcomeX');
  if (wx) wx.onclick = () => {
    try { localStorage.setItem('vh_welcome_dismissed', '1'); } catch (e) { /* private mode */ }
    const card = slot.querySelector('#welcomeCard');
    if (card) card.remove();
  };
  slot.querySelectorAll('[data-rsvp]').forEach((b) => b.onclick = async () => {
    try { await api('/api/events/' + b.dataset.rsvp + '/rsvp', { method: 'POST' }); loadFeed(); } catch (e) { toast(e.message); }
  });
}

/* Music channel jukebox panel. */
function renderJukebox(jb) {
  const slot = $('#jukeboxSlot');
  if (!jb) { slot.innerHTML = ''; return; }
  const np = jb.nowPlaying;
  let html = '<div class="card"><h3>🎧 Pack Jukebox</h3>';
  html += np
    ? '<div class="spotlight-tag">▶ NOW PLAYING</div>' + ytFacade(np.youtubeId) +
      '<p><b>' + esc(np.title) + '</b> <span class="muted">queued by ' + esc(np.addedBy ? np.addedBy.displayName : '?') + ' · ' + np.votes + ' votes</span></p>'
    : '<p class="muted">The queue is silent. Drop the first track.</p>';
  html += jb.queue.map((j) =>
    '<div class="lb-row"><span>' + esc(j.title) + ' <span class="muted tiny">by ' + esc(j.addedBy ? j.addedBy.displayName : '?') + '</span></span>' +
    '<span><button class="btn ' + (j.mine ? 'gold' : 'ghost') + ' small" data-jb-vote="' + j.id + '">▲ ' + j.votes + '</button> ' +
    '<button class="btn ghost small" data-jb-del="' + j.id + '">✕</button></span></div>').join('');
  if (state.me) {
    html += '<div class="composer-row"><input type="text" id="jbUrl" placeholder="YouTube link"><input type="text" id="jbTitle" maxlength="120" placeholder="Title"><button class="btn primary small" id="jbAdd">Queue it</button>' +
      (np ? '<button class="btn ghost small" id="jbNext">⏭ Skip (DJ / mod)</button>' : '') + '</div>';
  }
  html += '</div>';
  slot.innerHTML = html;
  slot.querySelectorAll('[data-jb-vote]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to vote.');
    try { const d = await api('/api/jukebox/' + b.dataset.jbVote + '/vote', { method: 'POST' }); renderJukebox(d); } catch (e) { toast(e.message); }
  });
  slot.querySelectorAll('[data-jb-del]').forEach((b) => b.onclick = async () => {
    try { const d = await api('/api/jukebox/' + b.dataset.jbDel, { method: 'DELETE' }); renderJukebox(d); } catch (e) { toast(e.message); }
  });
  const add = $('#jbAdd');
  if (add) add.onclick = async () => {
    try {
      const d = await api('/api/jukebox', { method: 'POST', body: { youtube: $('#jbUrl').value, title: $('#jbTitle').value } });
      renderJukebox(d);
      toast('Queued! 🎧');
    } catch (e) { toast(e.message); }
  };
  const next = $('#jbNext');
  if (next) next.onclick = async () => {
    try { const d = await api('/api/jukebox/next', { method: 'POST' }); renderJukebox(d); } catch (e) { toast(e.message); }
  };
}

/* (9) lazy YouTube: thumbnail facade first, the real player loads on click */
function ytFacade(id) {
  return '<div class="yt-facade" data-yt="' + esc(id) + '" role="button" aria-label="Play video">' +
    '<img loading="lazy" src="https://i.ytimg.com/vi/' + esc(id) + '/hqdefault.jpg" alt="">' +
    '<span class="yt-play">▶</span></div>';
}
function ytIframe(id, autoplay) {
  const f = document.createElement('iframe');
  f.className = 'yt-frame';
  f.src = 'https://www.youtube-nocookie.com/embed/' + id + (autoplay ? '?autoplay=1&rel=0' : '');
  f.allowFullscreen = true;
  f.title = 'video';
  f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
  return f;
}

function reactionsHtml(p) {
  return state.reactions.map((e) => {
    const r = p.reactions[e];
    const count = r ? r.count : 0;
    return '<button class="react-btn' + (r && r.mine ? ' mine' : '') + '" data-react="' + e + '" data-post="' + p.id + '">' + e + (count ? ' ' + count : '') + '</button>';
  }).join('');
}

function postHtml(p, isSpotlight) {
  const mine = !!(p.mine || (state.me && p.author && state.me.id === p.author.id));
  const staff = state.me && (state.me.role === 'founder' || state.me.role === 'moderator');
  const gifts = (p.gifts || []).length
    ? '<div class="gifts-line">🎁 ' + p.gifts.map((g) => esc(g.emoji) + ' from ' + esc(g.from ? g.from.displayName : 'someone')).join(' · ') + '</div>' : '';
  return '<article class="card post' + (isSpotlight || p.spotlight ? ' spotlight' : '') + (p.pinned ? ' pinned' : '') + '" id="post-' + p.id + '">' +
    (isSpotlight || p.spotlight ? '<div class="spotlight-tag">👑 FOUNDER SPOTLIGHT</div>' : '') +
    (p.crowned ? '<div class="spotlight-tag">👑 CLIP BATTLE CHAMPION</div>' : '') +
    (p.pinned ? '<div class="spotlight-tag pinned-tag">📌 PINNED</div>' : '') +
    (p.anonymous ? '<div class="spotlight-tag anon-tag">🎭 ANONYMOUS CONFESSION — no name shown; mods can still moderate</div>' : '') +
    '<div class="post-head"><div>' + authorHtml(p.author) + '</div>' + timeHtml(p.createdAt) + '</div>' +
    (p.text ? '<div class="post-text">' + richText(p.text) + '</div>' : '') +
    (p.image ? '<img class="post-img" src="' + esc(p.image) + '" alt="post image" loading="lazy">' : '') +
    (p.youtubeId ? ytFacade(p.youtubeId) : '') +
    gifts +
    '<div class="reactions">' + reactionsHtml(p) + '</div>' +
    '<div class="post-actions">' +
      (isClipPost(p) ? '<button class="btn ghost small clip-vote-btn' + (p.clipVoted ? ' saved' : '') + '" data-act="clipvote" data-post="' + p.id + '">📸 ' + (p.clipVoted ? 'Voted' : 'Vote Clip of the Week') + (p.clipVotes ? ' · ' + p.clipVotes : '') + '</button>' : '') +
      (p.anonymous ? '' : '<button class="btn ghost small" data-act="gift" data-post="' + p.id + '">🎁 Gift</button>') +
      '<button class="btn ghost small" data-act="share" data-post="' + p.id + '">🔗 Share</button>' +
      (state.me ? '<button class="btn ghost small bookmark-btn' + (p.bookmarked ? ' saved' : '') + '" data-act="bookmark" data-post="' + p.id + '" aria-label="Save this post">' + (p.bookmarked ? '🔖 Saved' : '🔖 Save') + '</button>' : '') +
      (staff ? '<button class="btn ghost small" data-act="pin" data-post="' + p.id + '" aria-label="Pin or unpin this post">' + (p.pinned ? '📌 Unpin' : '📌 Pin') + '</button>' : '') +
      (state.me && state.me.role === 'founder' && !p.spotlight ? '<button class="btn ghost small" data-act="spotlight" data-post="' + p.id + '">👑 Spotlight</button>' : '') +
      (mine || staff ? '<button class="btn ghost small" data-act="delete" data-post="' + p.id + '">🗑️ Delete</button>' : '') +
      (state.me && !mine ? '<button class="btn ghost small" data-act="report" data-post="' + p.id + '">🚩 Report</button>' : '') +
    '</div>' +
    '<div class="gift-picker" id="gifts-' + p.id + '" hidden>' +
      state.gifts.map((g) => '<button class="gift-btn" data-gift="' + g.emoji + '" data-post="' + p.id + '">' + g.emoji + ' ' + esc(g.name) + ' · ' + g.price + '🪙</button>').join('') +
    '</div>' +
    '<div class="comments">' +
      p.comments.map((c) => '<div class="comment">' + authorHtml(c.author) + ' — ' + richText(c.text) + '</div>').join('') +
      (state.me ? '<form class="comment-form" data-post="' + p.id + '"><input type="text" maxlength="600" placeholder="Add a comment…"><button class="btn primary small" type="submit">Reply</button></form>' : '') +
    '</div></article>';
}

function postEl(p) {
  const wrap = document.createElement('div');
  wrap.innerHTML = postHtml(p, false);
  return wrap.firstElementChild;
}

function pollEl(poll) {
  const el = document.createElement('div');
  el.className = 'card post';
  el.innerHTML = '<div class="post-head"><div>' + authorHtml(poll.author) + '</div>' + timeHtml(poll.createdAt) + '</div>' +
    '<div class="post-text">📊 ' + esc(poll.question) + '</div>' +
    poll.options.map((o) =>
      '<button class="btn ghost poll-opt-btn" data-vote="' + poll.id + '" data-opt="' + o.id + '">' +
      (poll.myVote === o.id ? '✓ ' : '') + esc(o.text) + ' — ' + o.pct + '% (' + o.count + ')</button>' +
      '<div class="poll-bar"><div class="poll-fill" style="width:' + o.pct + '%"></div></div>').join('') +
    '<p class="muted tiny">' + poll.totalVotes + ' votes · tap to vote or change your vote</p>';
  el.querySelectorAll('[data-vote]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to vote.');
    try {
      const data = await api('/api/polls/' + b.dataset.vote + '/vote', { method: 'POST', body: { optionId: b.dataset.opt } });
      const fresh = pollEl(data.poll);
      el.replaceWith(fresh);
    } catch (e) { toast(e.message); }
  });
  return el;
}

/* (10) 🔥 burst particles from a reaction button */
function fireBurst(el) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const glyphs = ['🔥', '✨', '🔥', '✦'];
  for (let i = 0; i < 7; i++) {
    const s = document.createElement('span');
    s.className = 'burst-p';
    s.textContent = glyphs[i % glyphs.length];
    s.style.left = '50%';
    s.style.top = '40%';
    s.style.setProperty('--bx', (Math.random() * 72 - 36) + 'px');
    el.appendChild(s);
    setTimeout(() => s.remove(), 820);
  }
}

function bindPostEvents(root) {
  root.querySelectorAll('[data-react]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to react.');
    if (b.dataset.react === '🔥') fireBurst(b); // (10) 🔥 burst
    try {
      const data = await api('/api/posts/' + b.dataset.post + '/react', { method: 'POST', body: { emoji: b.dataset.react } });
      badgeToasts(data.newBadges);
      const article = $('#post-' + b.dataset.post);
      if (article) article.querySelector('.reactions').innerHTML = state.reactions.map((e) => {
        const r = data.reactions[e]; const count = r ? r.count : 0;
        return '<button class="react-btn' + (r && r.mine ? ' mine' : '') + '" data-react="' + e + '" data-post="' + b.dataset.post + '">' + e + (count ? ' ' + count : '') + '</button>';
      }).join(''), bindPostEvents(article);
    } catch (e) { toast(e.message); }
  });
  /* (14) share: copy a direct link to this post */
  root.querySelectorAll('[data-act="share"]').forEach((b) => b.onclick = async () => {
    const url = location.origin + '/#post-' + b.dataset.post;
    try { await navigator.clipboard.writeText(url); toast('Link copied — share the howl 🔗'); }
    catch (e) { window.prompt('Copy this link:', url); }
  });
  root.querySelectorAll('[data-act="clipvote"]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to vote.');
    try {
      const data = await api('/api/clips/' + b.dataset.post + '/vote', { method: 'POST' });
      b.classList.toggle('saved', data.clipVoted);
      b.textContent = '📸 ' + (data.clipVoted ? 'Voted' : 'Vote Clip of the Week') + (data.clipVotes ? ' · ' + data.clipVotes : '');
      toast(data.clipVoted ? '📸 Vote counted — crown drops Monday!' : 'Vote removed.');
    } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="gift"]').forEach((b) => b.onclick = () => {
    if (!state.me) return toast('Sign in to gift.');
    const picker = $('#gifts-' + b.dataset.post);
    if (picker) picker.hidden = !picker.hidden;
  });
  root.querySelectorAll('[data-gift]').forEach((b) => b.onclick = async () => {
    try {
      const data = await api('/api/gifts', { method: 'POST', body: { gift: b.dataset.gift, postId: b.dataset.post } });
      setCoins(data.myCoins);
      badgeToasts(data.newBadges);
      toast('Gift sent! 🎁');
      loadFeed();
    } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="delete"]').forEach((b) => b.onclick = async () => {
    if (!confirm('Delete this post?')) return;
    try { await api('/api/posts/' + b.dataset.post, { method: 'DELETE' }); loadFeed(); } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="spotlight"]').forEach((b) => b.onclick = async () => {
    try { await api('/api/admin/posts/' + b.dataset.post + '/spotlight', { method: 'POST' }); toast('Pinned as Founder Spotlight 👑'); loadFeed(); } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="pin"]').forEach((b) => b.onclick = async () => {
    try {
      const data = await api('/api/posts/' + b.dataset.post + '/pin', { method: 'POST', body: {} });
      toast(data.pinned ? 'Post pinned to the top 📌' : 'Post unpinned');
      refreshPosts();
    } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="bookmark"]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to save posts.');
    try {
      const data = await api('/api/posts/' + b.dataset.post + '/bookmark', { method: 'POST', body: {} });
      toast(data.bookmarked ? 'Saved to your den 🔖' : 'Removed from Saved');
      refreshPosts();
    } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('[data-act="report"]').forEach((b) => b.onclick = async () => {
    const reason = prompt('Why are you reporting this post?');
    if (!reason) return;
    try { await api('/api/reports', { method: 'POST', body: { targetType: 'post', targetId: b.dataset.post, reason } }); toast('Reported — the mods have it. 🛡️'); } catch (e) { toast(e.message); }
  });
  root.querySelectorAll('.comment-form').forEach((f) => f.onsubmit = async (ev) => {
    ev.preventDefault();
    const input = f.querySelector('input');
    if (!input.value.trim()) return;
    try {
      const data = await api('/api/posts/' + f.dataset.post + '/comments', { method: 'POST', body: { text: input.value } });
      badgeToasts(data.newBadges);
      loadFeed();
    } catch (e) { toast(e.message); }
  });
}

/* composer */
async function handlePostImageFile(file) {
  if (!file) return;
  $('#postImageName').textContent = 'Uploading ' + file.name + '…';
  const fd = new FormData();
  fd.append('image', file);
  try {
    const res = await fetch('/api/upload', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': state.csrf }, body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Upload failed');
    state.uploadUrl = data.url;
    $('#postImageName').textContent = '✓ ' + file.name;
  } catch (e) {
    $('#postImageName').textContent = '';
    toast(e.message);
  }
}
$('#postImage').addEventListener('change', (ev) => handlePostImageFile(ev.target.files[0]));

/* drag & drop a photo straight onto the composer — same upload flow */
(function composerDrop() {
  const box = $('#composer');
  if (!box) return;
  ['dragenter', 'dragover'].forEach((evt) => box.addEventListener(evt, (ev) => {
    ev.preventDefault();
    box.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((evt) => box.addEventListener(evt, (ev) => {
    ev.preventDefault();
    box.classList.remove('dragging');
  }));
  box.addEventListener('drop', (ev) => {
    const file = ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0];
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) return toast('Drop an image file to post it. 📸');
    handlePostImageFile(file);
  });
})();

/* (11) composer character counter + (12) per-channel draft autosave */
function draftKey() { return 'vh_draft_' + (state.currentChannel || 'none'); }
function updateCharCount() {
  const n = $('#postText').value.length;
  const cc = $('#charCount');
  if (!cc) return;
  cc.textContent = n + ' / 2000';
  cc.className = 'char-count' + (n >= 2000 ? ' full' : n >= 1700 ? ' warn' : '');
}
function restoreDraft() {
  let v = '';
  try { v = localStorage.getItem(draftKey()) || ''; } catch (e) { /* private mode */ }
  $('#postText').value = v;
  updateCharCount();
}
$('#postText').addEventListener('input', () => {
  updateCharCount();
  try { localStorage.setItem(draftKey(), $('#postText').value); } catch (e) { /* private mode */ }
});

$('#postBtn').addEventListener('click', async () => {
  const body = { text: $('#postText').value, youtube: $('#postYoutube').value, image: state.uploadUrl };
  try {
    const data = await api('/api/channels/' + state.currentChannel + '/posts', { method: 'POST', body });
    $('#postText').value = ''; $('#postYoutube').value = ''; $('#postImage').value = '';
    $('#postImageName').textContent = ''; state.uploadUrl = null;
    try { localStorage.removeItem(draftKey()); } catch (e) { /* private mode */ }
    updateCharCount();
    badgeToasts(data.post.newBadges);
    loadFeed();
  } catch (e) { toast(e.message); }
});

$('#pollToggle').addEventListener('click', () => { $('#pollForm').hidden = !$('#pollForm').hidden; });
$('#pollBtn').addEventListener('click', async () => {
  const options = $$('.poll-opt').map((i) => i.value).filter(Boolean);
  try {
    await api('/api/channels/' + state.currentChannel + '/polls', { method: 'POST', body: { question: $('#pollQuestion').value, options } });
    $('#pollQuestion').value = ''; $$('.poll-opt').forEach((i) => i.value = '');
    $('#pollForm').hidden = true;
    loadFeed();
  } catch (e) { toast(e.message); }
});

/* ---------------- chat ---------------- */
async function loadChatHistory(channelId) {
  try {
    const data = await api('/api/channels/' + channelId + '/messages');
    renderChat(data.messages);
  } catch (e) { /* anonymous or missing channel */ }
}
function renderChat(messages) {
  const box = $('#chatMessages');
  box.innerHTML = messages.map(chatMsgHtml).join('');
  box.scrollTop = box.scrollHeight;
}
function chatMsgHtml(m) {
  return '<div class="chat-msg" id="msg-' + m.id + '">' + authorHtml(m.author) +
    '<span class="post-time">' + fmtTime(m.createdAt) + '</span><br>' + richText(m.text) + '</div>';
}
function connectSocket() {
  if (state.socket) { state.socket.disconnect(); }
  const socket = io({ withCredentials: true });
  state.socket = socket;
  let wasConnected = false;
  socket.on('connect', () => {
    if (state.currentChannel) socket.emit('chat:join', state.currentChannel);
    if (wasConnected) { // a reconnect, not the first connect
      $('#connBanner').hidden = true;
      toast('🟢 Back online');
      loadNotifications();
    }
    wasConnected = true;
  });
  socket.on('disconnect', () => { $('#connBanner').hidden = false; });
  socket.on('notif:new', (data) => {
    if (!data || !data.notification) return;
    state.notifications.unshift(data.notification);
    state.notifications = state.notifications.slice(0, 50);
    setNotifUnread(state.notifUnread + 1);
    renderNotifications();
  });
  socket.on('chat:history', (data) => { if (data.channelId === state.currentChannel) renderChat(data.messages); });
  socket.on('chat:message', (data) => {
    if (data.channelId !== state.currentChannel) return;
    const box = $('#chatMessages');
    box.insertAdjacentHTML('beforeend', chatMsgHtml(data.message));
    box.scrollTop = box.scrollHeight;
  });
  socket.on('chat:deleted', (data) => {
    const el = $('#msg-' + data.messageId);
    if (el) el.remove();
  });
  socket.on('chat:blocked', (data) => { if (data && data.error) toast(data.error); });
  socket.on('dm:new', (data) => {
    if (state.dmPartner === data.from.id && !$('#view-messages').hidden) {
      const box = $('#dmMessages');
      box.insertAdjacentHTML('beforeend', dmMsgHtml({ ...data.message, mine: false }));
      box.scrollTop = box.scrollHeight;
      api('/api/dms/' + data.from.id).catch(() => {}); // mark read
    } else {
      setDmUnread(state.dmUnread + 1);
      toast('✉️ ' + data.from.displayName + ': ' + data.message.text.slice(0, 60));
    }
    if (!$('#view-messages').hidden && state.dmPartner !== data.from.id) loadDmList();
  });
  socket.on('howl:update', (data) => {
    $('#howlTotal').textContent = data.total;
    $('#howlToday').textContent = data.today;
  });
  socket.on('howl:mine', (data) => {
    if (data.coins !== undefined) setCoins(data.coins);
    if (data.total !== undefined) $('#howlMine').textContent = data.total;
    if (data.streak !== undefined) $('#howlStreak').textContent = data.streak;
    badgeToasts(data.newBadges);
  });
  initLoungeSocket(socket);
  initPartySocket(socket);
  initClanSocket(socket);
}
$('#chatForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = $('#chatInput');
  if (!state.me) return toast('Sign in to chat.');
  if (!state.socket) return toast('Chat is connecting…');
  const text = input.value.trim();
  if (!text) return;
  state.socket.emit('chat:send', { channelId: state.currentChannel, text });
  input.value = '';
});

/* ---------------- v1.9.0 Autopilot UI ---------------- */
function isClipPost(p) {
  const clips = state.channels.find((c) => c.name === 'Clips & Videos');
  return !!(clips && p && p.channelId === clips.id);
}
function renderClipWeekCard() {
  const card = $('#clipWeekCard');
  if (!card) return;
  const cw = state.clipOfWeek;
  if (!cw || !cw.post) { card.hidden = true; return; }
  card.hidden = false;
  const author = cw.post.author ? cw.post.author.displayName : 'a wolf';
  $('#clipWeekBody').innerHTML = '👑 <b>' + esc(author) + '</b> · ' + cw.votes +
    ' vote' + (cw.votes === 1 ? '' : 's') + ' (' + esc(cw.weekKey) + ')<br>' +
    esc((cw.post.text || 'Watch the crowned clip in Hall of Fame.').slice(0, 90));
}
function renderStreakCard() {
  const el = $('#streakBody');
  if (!el) return;
  if (!state.me) { el.textContent = 'Sign in to start your streak.'; return; }
  const st = state.streak || { count: state.me.streak || 0, best: state.me.streakBest || 0, nextMilestone: null };
  el.innerHTML = '🔥 <b>' + st.count + '-day streak</b> · best ' + st.best + ' days' +
    (st.nextMilestone
      ? '<br><span class="muted">Next milestone: ' + st.nextMilestone.days + ' days → +' + st.nextMilestone.coins + ' 🪙</span>'
      : '<br><span class="muted">Every milestone claimed this run. Legend. 👑</span>');
}
const BOARD_DEFS = [
  ['weeklyPoints', '🌕 Top of the Pack — this week', 'pts'],
  ['coins', '🪙 Coin Hoards', '🪙'],
  ['questClaims', '🎯 Quest Claimers', 'claims'],
  ['duelWins', '⚔️ Arena Champions', 'wins'],
  ['streaks', '🔥 Longest Login Streaks', 'days'],
  ['triviaWins', '🧠 Daily Trivia Scholars', 'wins'],
];
async function loadLeaderboards() {
  try {
    const data = await api('/api/leaderboards');
    state.moon = data.moon || state.moon;
    state.clipOfWeek = data.clipOfWeek || state.clipOfWeek;
    renderClipWeekCard();
    const moonEl = $('#lbMoon');
    if (moonEl && data.moon) {
      moonEl.textContent = data.moon.bloodMoon
        ? '🩸🌕 BLOOD MOON NIGHT — Howl Wheel jackpot odds are doubled tonight!'
        : '🌙 Tonight: ' + data.moon.name + ' · next Blood Moon in ~' + data.moon.daysToFullMoon + ' days';
    }
    $('#leaderboardBoards').innerHTML = BOARD_DEFS.map(([key, title, unit]) => {
      const rows = (data.boards && data.boards[key]) || [];
      return '<div class="card"><h3>' + title + '</h3>' + (rows.length
        ? rows.map((r, i) => '<div class="lb-row' + (i < 3 ? ' podium podium-' + (i + 1) : '') + '"><span>' +
            (['👑', '🥈', '🥉'][i] || (i + 1) + '.') + ' ' + authorHtml(r.user) + '</span><b>' + r.value + ' ' + unit + '</b></div>').join('')
        : '<p class="muted">Nobody on this board yet — be the first wolf. 🐺</p>') + '</div>';
    }).join('');
  } catch (e) { toast(e.message); }
}

/* ---------------- navigation ---------------- */
$$('.side-nav button').forEach((b) => b.addEventListener('click', () => {
  $$('.side-nav button').forEach((x) => x.classList.toggle('active', x === b));
  $$('.view').forEach((v) => v.hidden = true);
  $('#view-' + b.dataset.nav).hidden = false;
  if (b.dataset.nav === 'pack') loadPack();
  if (b.dataset.nav === 'quests') loadPackQuests();
  if (b.dataset.nav === 'shop') loadShop();
  if (b.dataset.nav === 'leaderboard') loadLeaderboards();
  if (b.dataset.nav === 'arcade') loadArcade();
  if (b.dataset.nav === 'auction') loadAuctions();
  if (b.dataset.nav === 'lfg') loadLfg();
  if (b.dataset.nav === 'members') loadMembers();
  if (b.dataset.nav === 'pets') loadPets();
  if (b.dataset.nav === 'console') loadConsole();
  if (b.dataset.nav === 'messages') loadDmList();
  if (b.dataset.nav === 'saved') loadBookmarks();
  if (b.dataset.nav === 'watchparty') openParty();
  if (b.dataset.nav === 'battles') loadBattles();
  if (b.dataset.nav === 'ideas') loadIdeas();
  if (b.dataset.nav === 'kudoswall') loadKudosWall();
  if (b.dataset.nav === 'clans') loadClans();
  if (b.dataset.nav === 'founderden') loadFounderDen();
  if (b.dataset.nav === 'newyear') loadNewYear();
  if (b.dataset.nav === 'yearbook') loadYearbook();
}));

/* ---------------- pack view ---------------- */
function renderVibes() {
  const row = $('#vibeRow');
  row.innerHTML = '';
  for (const v of state.vibes) {
    const b = document.createElement('button');
    b.className = 'btn ghost';
    b.textContent = v;
    b.onclick = async () => {
      if (!state.me) return toast('Sign in to check in.');
      try {
        const data = await api('/api/vibe', { method: 'POST', body: { mood: v } });
        setCoins(data.coins);
        state.me.vibe = data.vibe;
        badgeToasts(data.newBadges);
        $('#vibeStatus').textContent = 'Today: ' + v + ' 🌙 (+3 Howl Coins)';
        toast('Vibe checked in: ' + v);
        if (data.streak) {
          state.me.streak = data.streak.streak;
          state.me.streakBest = data.streak.best;
          if (data.streak.bonus > 0) toast('🔥 ' + data.streak.milestone + '-day streak milestone: +' + data.streak.bonus + ' 🪙!');
        }
      } catch (e) { toast(e.message); }
    };
    row.appendChild(b);
  }
  if (state.me && state.me.vibe && state.me.vibe.date === new Date().toISOString().slice(0, 10)) {
    $('#vibeStatus').textContent = 'Today: ' + state.me.vibe.mood + ' 🌙';
  }
}

async function loadPack() {
  try {
    const lb = await api('/api/leaderboard');
    /* (26) podium treatment for the top 3 */
    $('#leaderboard').innerHTML = lb.top.length
      ? lb.top.map((r, i) => '<div class="lb-row' + (i < 3 ? ' podium podium-' + (i + 1) : '') + '"><span>' + (['👑', '🥈', '🥉'][i] || (i + 1) + '.') + ' ' + authorHtml(r.user) + '</span><b>' + r.weeklyPoints + ' pts</b></div>').join('')
      : '<p class="muted">No points yet this week — the moon is waiting.</p>';
  } catch (e) { /* ignore */ }
  if (!state.me) {
    $('#questList').innerHTML = '<p class="muted">Sign in to take on weekly quests.</p>';
    $('#myRank').innerHTML = '<p class="muted">Sign in to see your pack card.</p>';
    $('#badgeCase').innerHTML = '';
    return;
  }
  try {
    const q = await api('/api/quests');
    $('#questList').innerHTML = '';
    for (const quest of q.quests) {
      const pct = Math.max(0, Math.min(100, Math.round(quest.progress / quest.target * 100)));
      const row = document.createElement('div');
      row.className = 'quest' + (quest.complete || quest.claimed ? ' done' : '');
      row.innerHTML = '<div><div>' + quest.icon + ' ' + esc(quest.label) + '</div>' +
        '<div class="quest-bar"><div class="quest-fill" style="width:' + pct + '%"></div></div>' +
        '<span class="muted tiny">' + quest.progress + '/' + quest.target + ' · <span class="quest-pct">' + pct + '%</span> · reward ' + quest.reward + '🪙</span></div>';
      if (quest.claimed) row.innerHTML += '<span class="founder-badge">✓ Claimed</span>';
      else if (quest.complete) {
        const btn = document.createElement('button');
        btn.className = 'btn gold small';
        btn.textContent = 'Claim ' + quest.reward + '🪙';
        btn.onclick = async () => {
          try {
            const data = await api('/api/quests/claim', { method: 'POST', body: { questId: quest.id } });
            setCoins(data.coins);
            toast('Quest reward claimed: +' + data.reward + ' Howl Coins 🪙');
            loadPack();
          } catch (e) { toast(e.message); }
        };
        row.appendChild(btn);
      }
      $('#questList').appendChild(row);
    }
  } catch (e) { toast(e.message); }
  const me = state.me;
  /* (17) rank progress bar — points toward the next rank */
  let rankProgress = '';
  if (me.rank.next) {
    const floor = me.rank.id === 'wolf' ? 100 : 0;
    const pct = Math.max(0, Math.min(100, Math.round((me.points - floor) / (me.rank.next - floor) * 100)));
    rankProgress = '<div class="rank-progress"><div class="rank-progress-fill" style="width:' + pct + '%"></div></div>' +
      '<p class="muted tiny">' + me.points + ' / ' + me.rank.next + ' points to the next rank (' + pct + '%)</p>';
  }
  const nickLine = me.nickname
    ? '<p class="muted">🏷️ Your pack nickname: <b class="nickname">"' + esc(me.nickname) + '"</b> ' +
      (me.nicknameEquipped ? '· equipped — the pack sees it next to your name' : '· not equipped — wear it from Profile Glow-Up below') + '</p>'
    : '';
  $('#myRank').innerHTML = '<div class="rank-big">' + esc(me.rank.icon) + ' ' + esc(me.rank.name) + '</div>' + nickLine +
    '<p class="muted">' + me.points + ' lifetime points · ' + (me.weeklyPoints || 0) + ' this week · 🪙 ' + me.coins + ' Howl Coins' +
    (me.rank.next ? ' · next rank at ' + me.rank.next + ' points' : ' · top rank — lead the pack 👑') + '<br>' +
    '🔥 Login streak: <b>' + (me.streak || 0) + ' days</b> (best ' + (me.streakBest || 0) + ') · 🐺 ' + (me.howls ? me.howls.total : 0) + ' howls · 🌟 ' + (me.kudosReceived || 0) + ' kudos received</p>' +
    rankProgress +
    (me.createdAt ? '<p class="member-since">🐺 Pack member since ' + new Date(me.createdAt).toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</p>' : '');
  checkNewBadges(); // (28)
  $('#badgeCase').innerHTML = state.badgesMeta.map((b) => {
    const owned = me.badges.includes(b.id);
    return '<div class="badge-item' + (owned ? '' : ' locked') + '"><span class="b-icon">' + b.icon + '</span>' + esc(b.name) + '<br><span>' + esc(b.desc) + '</span></div>';
  }).join('');
  initProfileEdit();
  loadMyEmotes();
  renderEmoteBar();
  loadHowl();
}

/* ---------------- arcade ---------------- */
let sprintState = 'idle', sprintTimer = null, sprintStart = 0;
$('#sprintBox').addEventListener('click', async () => {
  const box = $('#sprintBox');
  if (!state.me) return toast('Sign in to sprint.');
  if (sprintState === 'idle') {
    sprintState = 'armed';
    box.className = 'sprint-box armed';
    box.textContent = 'Wait for gold…';
    $('#sprintStatus').textContent = '';
    sprintTimer = setTimeout(() => {
      sprintState = 'go';
      sprintStart = performance.now();
      box.className = 'sprint-box go';
      box.textContent = 'HOWL! CLICK!';
    }, 1200 + Math.random() * 3000);
  } else if (sprintState === 'armed') {
    clearTimeout(sprintTimer);
    sprintState = 'idle';
    box.className = 'sprint-box';
    box.textContent = 'Too soon! Click to try again';
  } else if (sprintState === 'go') {
    const ms = Math.round(performance.now() - sprintStart);
    sprintState = 'idle';
    box.className = 'sprint-box';
    box.textContent = ms + ' ms — click to run it again';
    try {
      const data = await api('/api/arcade/sprint', { method: 'POST', body: { ms } });
      $('#sprintStatus').textContent = data.isBest ? 'New personal best: ' + data.personalBest + ' ms ⚡' : 'Best: ' + data.personalBest + ' ms';
      loadArcadeBoard();
    } catch (e) { toast(e.message); }
  }
});
async function loadArcadeBoard() {
  const data = await api('/api/arcade/leaderboard');
  $('#sprintBoard').innerHTML = data.fastest.length
    ? data.fastest.map((r, i) => '<div class="lb-row"><span>' + (i + 1) + '. ' + authorHtml(r.user) + '</span><b>' + r.ms + ' ms</b></div>').join('')
    : '<p class="muted">No sprints yet. Set the pace.</p>';
}
/* The Howl Wheel: twelve segments rendered from the server's table
 * (bootstrap `wheel`), so the picture always matches the payout math.
 * The server draws the prize; the wheel then spins to land its pointer
 * on that exact segment. */
const WHEEL_FALLBACK = [5, 10, 0, 15, 5, 25, 10, 0, 20, 50, 30, 100];
const WHEEL_COLORS = ['#8f0420', '#1c0508', '#3a0a12', '#a30420', '#24060d', '#57030f',
  '#8f0420', '#12040a', '#6d0318', '#3d2a08', '#a30420', '#8a6a14'];
function renderWheel() {
  const wheel = $('#spinWheel');
  if (!wheel) return;
  const amounts = (state.wheel && state.wheel.length === 12) ? state.wheel : WHEEL_FALLBACK;
  const stops = amounts.map((a, i) =>
    WHEEL_COLORS[i] + ' ' + (i * 30) + 'deg ' + ((i + 1) * 30) + 'deg').join(', ');
  wheel.style.background = 'conic-gradient(' + stops + ')';
  wheel.querySelectorAll('.spin-seg-label').forEach((el) => el.remove());
  amounts.forEach((a, i) => {
    const label = document.createElement('span');
    label.className = 'spin-seg-label' + (a >= 100 ? ' jackpot' : a === 0 ? ' zero' : '');
    label.textContent = a === 0 ? '🌑' : a;
    /* segment center sits at i*30+15deg clockwise from the top */
    label.style.transform = 'rotate(' + (i * 30 + 15) + 'deg) translateY(-88px)';
    wheel.appendChild(label);
  });
}
function loadArcade() {
  loadArcadeBoard();
  loadGames();
  loadWinter(); // talent show results + hype/lucky sidebar
  renderWheel();
  const today = new Date().toISOString().slice(0, 10);
  const spun = state.me && state.me.lastSpinDate === today;
  $('#spinBtn').disabled = !!spun;
  $('#spinBtn').textContent = spun ? 'Already spun today 🌙' : 'Spin the Howl Wheel';
  const note = $('#bloodMoonNote');
  if (note) {
    note.textContent = state.moon && state.moon.bloodMoon
      ? '🩸🌕 BLOOD MOON NIGHT — jackpot odds DOUBLED (2% → 4%)!'
      : state.moon ? '🌙 ' + state.moon.name + ' tonight · Blood Moon (double jackpot odds) in ~' + state.moon.daysToFullMoon + ' days'
      : '';
  }
}
function setFlipCall(call) {
  state.flipCall = call;
  const h = $('#flipHeads'), t = $('#flipTails');
  if (h) h.classList.toggle('primary', call === 'heads');
  if (t) t.classList.toggle('primary', call === 'tails');
}
if ($('#flipHeads')) $('#flipHeads').addEventListener('click', () => setFlipCall('heads'));
if ($('#flipTails')) $('#flipTails').addEventListener('click', () => setFlipCall('tails'));
setFlipCall('heads');
if ($('#flipBtn')) $('#flipBtn').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in to flip.');
  const stake = parseInt($('#flipStake').value, 10) || 0;
  try {
    const data = await api('/api/arcade/coinflip', { method: 'POST', body: { call: state.flipCall, stake } });
    setCoins(data.coins);
    badgeToasts(data.newBadges);
    $('#flipResult').textContent = (data.result === 'heads' ? '🌕 HEADS!' : '🐺 TAILS!') +
      (data.won ? ' Called it — +' + data.payout + ' 🪙' : ' The moon had other plans. −' + data.stake + ' 🪙');
  } catch (e) { toast(e.message); }
});
$('#spinBtn').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in to spin.');
  const btn = $('#spinBtn');
  btn.disabled = true;
  try {
    const data = await api('/api/arcade/spin', { method: 'POST' });
    state.me.lastSpinDate = new Date().toISOString().slice(0, 10);
    /* Spin at least five full turns and settle with the drawn segment
     * centered under the pointer at the top. */
    const wheel = $('#spinWheel');
    const seg = Number.isInteger(data.segment) ? data.segment : 2;
    const current = parseFloat(wheel.dataset.deg || '0') || 0;
    const targetMod = ((-(seg * 30 + 15)) % 360 + 360) % 360;
    const base = Math.ceil((current + 1800) / 360) * 360;
    const deg = base + targetMod;
    wheel.dataset.deg = deg;
    wheel.style.transform = 'rotate(' + deg + 'deg)';
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      setCoins(data.coins);
      $('#spinResult').textContent = data.amount >= 100
        ? '🎡 JACKPOT! +' + data.amount + ' 🪙'
        : data.amount > 0 ? '+' + data.amount + ' 🪙' : '🌑 No coins — the moon keeps her secrets';
      btn.textContent = 'Already spun today 🌙';
      toast(data.amount >= 100
        ? '🎡 MOONSTRUCK! The Howl Wheel jackpot: ' + data.amount + ' Howl Coins!'
        : data.amount > 0 ? 'The wheel grants ' + data.amount + ' Howl Coins!' : 'No coins this time — tomorrow is another moon.');
      if (data.bloodMoon) toast('🩸 Spun under the Blood Moon — jackpot odds were doubled!');
      badgeToasts(data.newBadges);
    }, reduced ? 60 : 4500);
  } catch (e) {
    btn.disabled = false;
    toast(e.message);
  }
});

/* ---------------- Games & Economy (v1.11.0) ----------------
 * Lottery, slots, scratch, pet racing, boss, treasure in the Arcade;
 * Auction House in its own view. The server resolves everything —
 * this code only renders state and replays results. Animations check
 * prefers-reduced-motion and settle instantly when it's set. */
let gamesState = null;
function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
async function loadGames() {
  try {
    gamesState = await api('/api/games');
    renderGames();
  } catch (e) { /* arcade cards keep their loading text */ }
}
function renderGames() {
  if (!gamesState) return;
  renderLottery();
  renderSlotsMeta();
  renderScratch();
  renderRaceField();
  renderBoss();
  renderTreasureCard();
  placeTreasureChest(gamesState.treasure);
}
function renderLottery() {
  const el = $('#lotteryBody');
  if (!el || !gamesState) return;
  const l = gamesState.lottery;
  const last = l.last
    ? '<p class="muted tiny">Last draw (' + esc(l.last.weekKey) + '): ' +
      (l.last.winner ? '🏆 ' + authorHtml(l.last.winner) + ' took ' + l.last.pot + '🪙'
        : 'no winner — the pot slept') + ' · ' + l.last.tickets + ' tickets</p>'
    : '';
  if (l.drawn) {
    el.innerHTML = '<p>🎟️ This week\'s draw is in — pot was <b>' + l.pot + '🪙</b>. ' +
      'Fresh tickets go on sale Monday.</p>' + last;
    return;
  }
  el.innerHTML =
    '<p class="games-big">Pot: <b>' + l.pot + ' 🪙</b> <span class="muted">(' + l.seed +
    '🪙 bot seed + ' + l.ticketsSold + ' tickets sold)</span></p>' +
    '<p class="muted">Tickets ' + l.ticketPrice + '🪙 · max ' + l.maxTickets +
    ' per wolf · draw <b>' + esc(fmtLocal(l.drawAt)) + '</b>' +
    (state.me ? ' · you hold <b>' + l.myTickets + '</b>' : '') + '</p>' +
    (state.me
      ? '<div class="composer-row"><input type="number" id="lotteryCount" value="1" min="1" max="' +
        l.maxTickets + '" aria-label="Tickets"><button class="btn primary small" id="lotteryBuy">Buy tickets 🎟️</button></div>'
      : '<p class="muted">Sign in to buy tickets.</p>') + last;
  const btn = $('#lotteryBuy');
  if (btn) btn.onclick = async () => {
    try {
      const d = await api('/api/games/lottery/buy', {
        method: 'POST', body: { count: parseInt($('#lotteryCount').value, 10) || 0 },
      });
      setCoins(d.coins);
      badgeToasts(d.newBadges);
      gamesState = d.games;
      renderGames();
      toast('🎟️ Tickets in! You hold ' + d.myTickets + ' — pot is ' + d.pot + '🪙. Good luck Sunday!');
    } catch (e) { toast(e.message); }
  };
}
function renderSlotsMeta() {
  const el = $('#slotPaytable');
  if (!el || !gamesState) return;
  const s = gamesState.slots;
  el.innerHTML = '<p class="muted tiny">Paytable (× stake): any pair ' + s.pairMult + '× · ' +
    s.symbols.map((x) => x.icon + x.icon + x.icon + ' ' + x.triple + '×').join(' · ') +
    ' · max payout ' + s.maxPayout + '🪙' +
    (state.me ? ' · spins today ' + s.mySpinsToday + '/' + s.dailySpins +
      ' · wagered ' + s.myWageredToday + '/' + s.dailyWager + '🪙' : '') + '</p>';
}
if ($('#slotBtn')) $('#slotBtn').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in to pull the lever. 🎰');
  const btn = $('#slotBtn');
  const stake = parseInt($('#slotStake').value, 10) || 0;
  btn.disabled = true;
  try {
    const d = await api('/api/games/slots/spin', { method: 'POST', body: { stake } });
    const reels = $$('#slotReels span');
    const icons = (gamesState && gamesState.slots.symbols.map((x) => x.icon)) || ['🦴', '🐾', '🌙', '🔥', '🐺', '👑'];
    const settle = () => {
      reels.forEach((r, i) => { r.textContent = d.reelIcons[i]; r.classList.remove('spinning'); });
      setCoins(d.coins);
      badgeToasts(d.newBadges);
      $('#slotResult').textContent =
        d.kind === 'jackpot' ? '👑👑👑 CROWN JACKPOT! +' + d.payout + ' 🪙!'
        : d.kind === 'triple' ? '🎰 TRIPLE! ' + d.multiplier + '× — +' + d.payout + ' 🪙!'
        : d.kind === 'pair' ? '🎰 A pair — stake returned (' + d.payout + ' 🪙).'
        : '🎰 No match — the machine keeps ' + d.stake + ' 🪙. Spins left today: ' + d.spinsLeftToday;
      btn.disabled = false;
      loadGames();
    };
    if (reducedMotion()) { settle(); return; }
    reels.forEach((r) => r.classList.add('spinning'));
    const iv = setInterval(() => {
      reels.forEach((r) => { r.textContent = icons[Math.floor(Math.random() * icons.length)]; });
    }, 90);
    setTimeout(() => { clearInterval(iv); settle(); }, 1100);
  } catch (e) {
    btn.disabled = false;
    toast(e.message);
  }
});
function renderScratch() {
  const el = $('#scratchBody');
  if (!el || !gamesState) return;
  const s = gamesState.scratch;
  if (!state.me) {
    el.innerHTML = '<p class="muted">Sign in for a free scratch card every day — three matching symbols win up to 150🪙.</p>';
    return;
  }
  const canScratch = s.freeAvailable || s.cardsInStash > 0;
  el.innerHTML =
    '<div class="scratch-card" id="scratchFace"><span>🎫</span><span>🎫</span><span>🎫</span></div>' +
    '<p class="muted">' + (s.freeAvailable
      ? 'Your <b>free daily card</b> is ready!'
      : s.cardsInStash > 0
        ? 'Free card used · <b>' + s.cardsInStash + '</b> Moon Scratch Card(s) in your stash.'
        : 'Free card used and stash empty — extra cards are 10🪙 in the 🛒 Pack Shop.') +
    ' Scratched ' + s.usedToday + '/' + s.dailyCap + ' today.</p>' +
    '<button class="btn primary small" id="scratchBtn"' + (canScratch ? '' : ' disabled') + '>Scratch it 🎫</button>' +
    '<p class="muted" id="scratchResult"></p>';
  const btn = $('#scratchBtn');
  if (btn) btn.onclick = async () => {
    btn.disabled = true;
    try {
      const d = await api('/api/games/scratch', { method: 'POST' });
      const face = $('#scratchFace');
      if (face) {
        face.classList.add('revealed');
        face.innerHTML = d.symbols.map((x) => '<span>' + x + '</span>').join('');
      }
      setCoins(d.coins);
      badgeToasts(d.newBadges);
      const res = $('#scratchResult');
      if (res) res.textContent = d.amount > 0
        ? '🎉 Three of a kind — +' + d.amount + ' 🪙!'
        : 'No match — the moon keeps her coins. Tomorrow deals a fresh free card.';
      gamesState = d.games;
      setTimeout(renderGames, reducedMotion() ? 400 : 2600);
    } catch (e) {
      btn.disabled = false;
      toast(e.message);
    }
  };
}
function renderRaceField() {
  const el = $('#raceBody');
  if (!el || !gamesState) return;
  const r = gamesState.race;
  const rows = r.field.map((x) =>
    '<label class="race-racer"><input type="radio" name="raceBet" value="' + esc(x.id) + '"' +
    (state.me && x.ownerId === state.me.id ? ' checked' : '') + '> ' +
    '<span class="race-pet">' + x.emoji + ' <b>' + esc(x.petName) + '</b></span>' +
    '<span class="muted tiny">' + esc(x.ownerName) +
    (x.level ? ' · Lv ' + x.level + ' ' + esc(x.rarity) : ' · wild') +
    ' · ' + Math.round(x.winChance * 100) + '% · pays ' + x.multiplier + '×</span></label>').join('');
  el.innerHTML = rows +
    (state.me
      ? '<div class="composer-row"><input type="number" id="raceStake" value="10" min="0" max="' +
        r.maxStake + '" step="5" aria-label="Race bet (0 = just race)">' +
        '<button class="btn primary small" id="raceBtn"' + (r.cooldownMs > 0 ? ' disabled' : '') + '>🏁 Run the race</button></div>' +
        '<p class="muted tiny">Bet 0 to just enter your companion. ' +
        (r.cooldownMs > 0 ? 'Track reopens in ~' + Math.ceil(r.cooldownMs / 60000) + ' min. ' : '') +
        'Staked races today: ' + r.myBetsToday + '/' + r.dailyBets + ' · wagered ' +
        r.myWageredToday + '/' + r.dailyWager + '🪙</p>'
      : '<p class="muted">Sign in to enter your companion and bet.</p>');
  const btn = $('#raceBtn');
  if (btn) btn.onclick = runRaceUi;
}
async function runRaceUi() {
  const btn = $('#raceBtn');
  const picked = document.querySelector('input[name="raceBet"]:checked');
  const stake = parseInt($('#raceStake').value, 10) || 0;
  btn.disabled = true;
  try {
    const d = await api('/api/games/race/run', {
      method: 'POST', body: { stake, betOnId: picked ? picked.value : null },
    });
    gamesState = d.games;
    renderGames();
    animateRace(d);
    setCoins(d.coins);
    badgeToasts(d.newBadges);
  } catch (e) {
    btn.disabled = false;
    toast(e.message);
  }
}
function animateRace(d) {
  const track = $('#raceTrack');
  const result = $('#raceResult');
  if (!track) return;
  const maxScore = Math.max(...d.results.map((x) => x.score));
  track.innerHTML = d.results.map((x) =>
    '<div class="race-lane"><span class="race-lane-name">' + x.emoji + ' ' + esc(x.petName) + '</span>' +
    '<div class="race-lane-track"><span class="race-runner" data-place="' + x.place + '">🏃</span></div>' +
    '<span class="race-place">' + (x.place === 1 ? '🏆' : '#' + x.place) + '</span></div>').join('');
  const finish = () => {
    track.querySelectorAll('.race-runner').forEach((el) => {
      const r = d.results.find((x) => x.place === +el.dataset.place);
      el.style.left = 'calc(' + Math.round((r.score / maxScore) * 92) + '% )';
    });
    const winner = d.results[0];
    if (result) {
      result.textContent = '🏆 ' + winner.emoji + ' ' + winner.petName + ' (' + winner.ownerName + ') takes the race!' +
        (d.stake > 0
          ? (d.betWon ? ' Your bet pays +' + d.payout + ' 🪙!' : ' Your ' + d.stake + '🪙 bet stays with the track.')
          : '');
    }
  };
  if (reducedMotion()) { finish(); return; }
  requestAnimationFrame(() => setTimeout(finish, 60));
}
function renderBoss() {
  const el = $('#bossBody');
  if (!el || !gamesState) return;
  const b = gamesState.boss;
  const pct = Math.max(0, Math.round((b.hp / b.maxHp) * 100));
  const top = b.topDamage.length
    ? '<div class="boss-top">' + b.topDamage.map((r, i) =>
        '<div class="lb-row"><span>' + (i + 1) + '. ' + authorHtml(r.user) + '</span><b>' + r.damage + ' dmg</b></div>').join('') + '</div>'
    : '<p class="muted">No hits landed yet — be the first wolf to bite. 🐺</p>';
  el.innerHTML =
    '<p class="games-big">' + b.icon + ' <b>' + esc(b.name) + '</b></p>' +
    '<p class="muted">' + esc(b.flavor) + '</p>' +
    (b.defeated
      ? '<p>🏆 <b>SLAIN!</b> The pack split ' + b.rewardPool + '🪙 by damage dealt. A new boss stalks the forest Monday.</p>'
      : '<div class="boss-hpbar"><div class="boss-hpfill" style="width:' + pct + '%"></div></div>' +
        '<p class="muted"><b>' + b.hp + ' / ' + b.maxHp + ' HP</b> · slay it before Monday to split ' +
        b.rewardPool + '🪙 by damage · damage cap ' + b.dailyDamageCap + '/wolf/day</p>') +
    '<p class="muted tiny">Damage: post ' + b.damageTable.post + ' · comment ' + b.damageTable.comment +
    ' · chat ' + b.damageTable.chat + ' · duel ' + b.damageTable.duel +
    ' · quest claim ' + b.damageTable.questClaim +
    (state.me ? ' · your damage: <b>' + b.myDamage + '</b> (' + b.myDamageToday + ' today)' : '') + '</p>' + top;
}
function renderTreasureCard() {
  const el = $('#treasureBody');
  if (!el || !gamesState) return;
  const t = gamesState.treasure;
  el.innerHTML = t.claimed
    ? '<p>🧰 Today\'s chest (' + t.prize + '🪙) was claimed by ' +
      (t.claimedBy ? authorHtml(t.claimedBy) : 'a swift wolf') +
      '. A fresh chest hides tomorrow — watch The Lobby for the hint.</p>'
    : '<p>🧰 A chest worth <b>' + t.prize + '🪙</b> is hidden <b>' + esc(t.hint) +
      '</b> today. First wolf to spot and click it claims the coins!</p>' +
      (t.map ? '<p>🗺️ <b>Treasure map</b> ' + t.map.nodes.map((n, i) =>
        i <= t.map.stage ? n : '❔').join('—') + '</p>' +
        t.map.clues.map((c) => '<p class="muted">' + esc(c) + '</p>').join('') +
        (t.map.nextClueAt ? '<p class="muted tiny">Next clue unlocks ' + esc(t.map.nextClueAt) + '.</p>' : '') : '') +
      (state.me ? '' : '<p class="muted">Sign in to hunt.</p>');
}
/* The chest itself: a subtle button placed in the spot the server
 * chose (a channel feed or a den view). Clicking asks the server —
 * the prize and the one-winner rule live there, not here. */
let treasureSpot = null;
function placeTreasureChest(treasure) {
  if (treasure) treasureSpot = treasure.spot || null;
  let chest = $('#treasureChest');
  if (!treasureSpot || !state.me) {
    if (chest) chest.remove();
    return;
  }
  if (!chest) {
    chest = document.createElement('button');
    chest.id = 'treasureChest';
    chest.className = 'treasure-chest';
    chest.type = 'button';
    chest.textContent = '🧰';
    chest.title = 'Something glints here…';
    chest.setAttribute('aria-label', 'A hidden treasure chest');
    chest.onclick = claimTreasure;
  }
  const target = treasureSpot.kind === 'view'
    ? $('#view-' + treasureSpot.target)
    : $('#view-feed');
  if (target && chest.parentElement !== target) target.appendChild(chest);
  updateTreasureChestVisibility();
}
function updateTreasureChestVisibility() {
  const chest = $('#treasureChest');
  if (!chest || !treasureSpot) return;
  if (treasureSpot.kind === 'channel') {
    const ch = state.channels.find((c) => c.id === state.currentChannel);
    chest.hidden = !(ch && ch.name === treasureSpot.target);
  } else {
    chest.hidden = false;
  }
}
async function claimTreasure() {
  if (!treasureSpot) return;
  try {
    const d = await api('/api/games/treasure/claim', {
      method: 'POST', body: { spotId: treasureSpot.id },
    });
    setCoins(d.coins);
    badgeToasts(d.newBadges);
    toast('🧰 TREASURE FOUND! +' + d.prize + ' Howl Coins! 🌕');
    gamesState = d.games;
    treasureSpot = null;
    renderGames();
  } catch (e) {
    toast(e.message);
    loadGames();
  }
}


/* ---------------- Winter Howl (v1.14.0) ----------------
 * Sidebar card (hype / lucky / founder message), New Year view with
 * viewer-local countdown + resolution wall, talent results, yearbook. */
let winterTimer = null;
function fmtCountdown(ms) {
  if (ms <= 0) return '🎆 Happy New Year, pack!';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (d ? d + 'd ' : '') + h + 'h ' + m + 'm ' + sec + 's';
}
function renderWinter(w) {
  if (!w) return;
  state.winter = w;
  const el = $('#winterBody');
  if (el) {
    const hypePct = Math.min(100, Math.round((w.hype.points / w.hype.goal) * 100));
    el.innerHTML =
      '<p>👑 <b>Founder message:</b> “' + esc(w.founderMessage.text) + '”' +
      '<br><span class="muted tiny">auto-posted by Vantahowl Bot for BludHound420 (auto-approved)</span></p>' +
      '<p>🔥 <b>Hype meter:</b> ' + w.hype.points + '/' + w.hype.goal +
      (w.hype.onNow ? ' — <b>Game Night is ON</b>, post/chat to feed it!' :
        ' — fills Saturdays 8 PM CT (' + esc(fmtLocal(w.hype.nextAt)) + ' your time)') + '</p>' +
      '<div class="poll-bar" aria-hidden="true"><div class="poll-fill" style="width:' + hypePct + '%"></div></div>' +
      (w.lucky.active
        ? '<p>🍀 <b>Lucky Howl Hour is OPEN</b> until ' + esc(fmtLocal(w.lucky.endAt)) +
          (w.lucky.claimedByMe ? ' — you already caught +' + w.lucky.reward + '🪙' :
            ' — post or chat for +' + w.lucky.reward + '🪙!') + '</p>'
        : '<p class="muted">🍀 Lucky Howl Hour: a surprise 60-min bonus window opens daily — watch The Lobby.</p>') +
      (w.snowball.inSeason
        ? '<p class="muted">❄️ Snowball season! Type <b>/snowball @username</b> in chat.</p>' : '');
  }
  renderTalent(w.talent);
  renderNewYear(w);
}
async function loadWinter() {
  try {
    const d = await api('/api/winter');
    renderWinter(d.winter);
  } catch (e) { /* sidebar is decorative; never break the den */ }
}
function renderTalent(show) {
  const el = $('#talentBody');
  if (!el) return;
  if (!show || !show.entries || !show.entries.length) {
    el.innerHTML = '<p class="muted">🎤 No companions performed yet today — adopt one in 🐾 Pets and it auto-enters tomorrow\'s show. Podium pays 15/10/5🪙 + pet XP.</p>';
    return;
  }
  el.innerHTML = '<p>' + show.category.icon + ' <b>' + esc(show.category.name) + '</b> — ' +
    esc(show.category.flavor) + '<br><span class="muted tiny">' + show.totalEntries +
    ' companions auto-entered · results announced in The Lobby · new category daily</span></p>' +
    show.entries.map((e) =>
      '<p>' + (e.place === 1 ? '🏆' : '#' + e.place) + ' ' + e.emoji + ' <b>' + esc(e.petName) +
      '</b> Lv' + e.level + ' (@' + esc(e.username) + ') — ' + e.score + ' pts' +
      (e.prize ? ' · +' + e.prize + '🪙 +' + e.xp + ' XP' : '') + '</p>').join('');
}
function renderNewYear(w) {
  const title = $('#newYearTitle');
  const body = $('#newYearBody');
  const wall = $('#resolutionWall');
  const form = $('#resolutionForm');
  if (!body || !wall) return;
  const ny = w.newYear;
  /* Viewer-local New Year: Jan 1 00:00 on the viewer's own clock. */
  const now = new Date();
  let localTarget = new Date(now.getFullYear() + (now.getMonth() === 11 ? 1 : 1), 0, 1).getTime();
  if (localTarget <= Date.now()) localTarget = new Date(now.getFullYear() + 1, 0, 1).getTime();
  if (title) title.textContent = '🎆 New Year ' + ny.wallYear + ' — Pack Countdown';
  const tick = () => {
    const cd = $('#newYearCountdown');
    if (cd) cd.textContent = fmtCountdown(localTarget - Date.now());
  };
  body.innerHTML = '<p class="gn-side-count" id="newYearCountdown">…</p>' +
    '<p class="muted">Until Jan 1, ' + new Date(localTarget).getFullYear() +
    ' at midnight <b>your time</b> (' + esc(fmtLocal(localTarget)) + '). ' +
    (ny.phase === 'archive'
      ? 'The ' + ny.wallYear + ' resolution wall stays up all year — check in on your howl.'
      : 'Pin your resolution below and start the year howling.') + '</p>';
  tick();
  if (winterTimer) clearInterval(winterTimer);
  winterTimer = setInterval(tick, 1000);
  if (form) {
    form.innerHTML = state.me
      ? '<input type="text" id="resolutionInput" maxlength="160" placeholder="My ' + ny.wallYear +
        ' resolution is…" value="' + esc(ny.myResolution ? ny.myResolution.text : '') + '">' +
        '<button class="btn primary small" id="resolutionBtn">' +
        (ny.myResolution ? 'Update my resolution 📌' : 'Pin it (+' + ny.reward + '🪙) 📌') + '</button>'
      : '<p class="muted">Sign in to pin your resolution (+' + ny.reward + '🪙).</p>';
    const btn = $('#resolutionBtn');
    if (btn) btn.onclick = async () => {
      const text = $('#resolutionInput').value.trim();
      if (!text) return toast('Write your resolution first. 🎆');
      try {
        const d = await api('/api/winter/resolution', { method: 'POST', body: { text } });
        setCoins(d.coins);
        badgeToasts(d.newBadges);
        toast(d.paid ? '📌 Resolution pinned! +' + d.paid + '🪙' : '📌 Resolution updated!');
        renderWinter(d.winter);
      } catch (e) { toast(e.message); }
    };
  }
  wall.innerHTML = ny.resolutions.length
    ? ny.resolutions.map((r) =>
      '<p>📌 ' + authorHtml(r.author) + ' — “' + esc(r.text) + '”' +
      (r.mine ? ' <span class="muted tiny">(yours)</span>' : '') + '</p>').join('')
    : '<p class="muted">No resolutions pinned yet — be the first wolf on the wall. 🐺</p>';
}
async function loadNewYear() { await loadWinter(); }
async function loadYearbook() {
  const el = $('#yearbookBody');
  if (!el) return;
  try {
    const d = await api('/api/yearbook');
    const y = d.yearbook;
    const postLine = (p, i) => '<p>#' + (i + 1) + ' ' + authorHtml(p.author) + ' — “' +
      esc(String(p.text || '').slice(0, 140)) + '” <span class="muted tiny">(' + p.score + ' pack love)</span></p>';
    el.innerHTML =
      '<div class="card"><h3>📖 Pack Yearbook ' + y.year + '</h3>' +
      '<p class="muted">Auto-built from live den data every time you open it — zero manual uploads, ever.</p>' +
      '<p>🐺 ' + y.stats.members + ' wolves · 📝 ' + y.stats.postsTotal + ' posts (' +
      y.stats.postsThisYear + ' this year) · 🌕 ' + y.stats.howlsTotal + ' howls · 📺 ' +
      y.stats.channels + ' channels · 🎆 ' + y.stats.resolutions + ' resolutions for ' + y.resolutionYear + '</p></div>' +
      '<div class="card"><h3>🏆 Top Posts</h3>' +
      (y.topPosts.length ? y.topPosts.map(postLine).join('') : '<p class="muted">No posts yet — the yearbook is waiting for its first legend.</p>') + '</div>' +
      '<div class="card"><h3>🎬 Top Clips</h3>' +
      (y.topClips.length ? y.topClips.map(postLine).join('') : '<p class="muted">No clips crowned yet — drop one in Clips &amp; Videos!</p>') + '</div>' +
      '<div class="card"><h3>👑 Top Wolves</h3>' +
      y.topMembers.map((u, i) => '<p>#' + (i + 1) + ' ' + authorHtml(u) + '</p>').join('') + '</div>' +
      '<div class="card"><h3>🌱 Newest Packmates</h3>' +
      y.newestMembers.map((u) => '<p>' + authorHtml(u) + '</p>').join('') + '</div>';
  } catch (e) {
    el.innerHTML = '<div class="card"><p class="muted">Yearbook hiccup: ' + esc(e.message) + '</p></div>';
  }
}

/* ---------------- Auction House (v1.11.0) ---------------- */
async function loadAuctions() {
  try {
    renderAuctions(await api('/api/auctions'));
  } catch (e) { toast(e.message); }
}
function auctionTimeLeft(endsAt) {
  const ms = endsAt - Date.now();
  if (ms <= 0) return 'hammer falling…';
  const h = Math.floor(ms / 36e5), m = Math.floor(ms / 6e4) % 60;
  return h >= 24 ? Math.floor(h / 24) + 'd ' + (h % 24) + 'h left'
    : h > 0 ? h + 'h ' + m + 'm left' : m + 'm left';
}
function renderAuctions(data) {
  const bal = $('#auctionBalance');
  if (bal) {
    bal.innerHTML = state.me
      ? 'Your stash: <b>' + data.coins + ' 🪙</b> Howl Coins'
      : '👀 Browsing is free — <b>sign in</b> to bid.';
    if (state.me && typeof data.coins === 'number') setCoins(data.coins);
  }
  const sell = $('#auctionSell');
  if (sell) {
    if (!state.me) sell.innerHTML = '';
    else if (!data.myListable.length) {
      sell.innerHTML = '<p class="muted">You own no shop unlocks to auction yet — the 🛒 Pack Shop awaits.</p>';
    } else {
      sell.innerHTML =
        '<div class="composer-row auction-sell-row">' +
        '<select id="auctionItem" aria-label="Item to auction">' +
        data.myListable.map((i) => '<option value="' + esc(i.id) + '">' + i.icon + ' ' +
          esc(i.name) + ' (shop ' + i.price + '🪙)</option>').join('') + '</select>' +
        '<input type="number" id="auctionStart" value="50" min="' + data.minStart + '" max="' +
        data.maxStart + '" step="5" aria-label="Starting bid">' +
        '<select id="auctionHours" aria-label="Duration">' +
        data.durations.map((d) => '<option value="' + d.hours + '"' +
          (d.hours === 24 ? ' selected' : '') + '>' + esc(d.label) + '</option>').join('') + '</select>' +
        '<button class="btn primary small" id="auctionListBtn">List it 🔨</button></div>' +
        '<p class="muted tiny">Listing escrows the item (unequipped) until the hammer falls or you cancel bid-free.</p>';
      $('#auctionListBtn').onclick = async () => {
        try {
          await api('/api/auctions', {
            method: 'POST',
            body: {
              itemId: $('#auctionItem').value,
              startingBid: parseInt($('#auctionStart').value, 10) || 0,
              hours: parseInt($('#auctionHours').value, 10) || 24,
            },
          });
          toast('🔨 Listed! May the bidding be ever in your favor.');
          loadAuctions();
        } catch (e) { toast(e.message); }
      };
    }
  }
  const list = $('#auctionList');
  if (list) {
    list.innerHTML = data.auctions.length ? '' :
      '<div class="card"><p class="muted">No live auctions — the hammer rests. List something shiny! 🔨</p></div>';
    for (const a of data.auctions) {
      const card = document.createElement('div');
      card.className = 'card auction-card';
      card.innerHTML =
        '<div class="auction-head"><span class="auction-item">' +
        (a.item ? a.item.icon + ' <b>' + esc(a.item.name) + '</b>' : esc(a.itemId)) + '</span>' +
        '<span class="muted tiny">⏳ ' + auctionTimeLeft(a.endsAt) + ' · ends ' + esc(fmtLocal(a.endsAt)) + '</span></div>' +
        (a.item ? '<p class="muted">' + esc(a.item.desc) + '</p>' : '') +
        '<p class="muted">Seller: ' + (a.seller ? authorHtml(a.seller) : 'a departed wolf') +
        ' · ' + (a.highBid > 0
          ? 'high bid <b>' + a.highBid + '🪙</b> by ' + (a.highBidder ? authorHtml(a.highBidder) : '?') +
            ' (' + a.bids + ' bid' + (a.bids === 1 ? '' : 's') + ')'
          : 'starting at <b>' + a.startingBid + '🪙</b> · no bids yet') + '</p>';
      const actions = document.createElement('div');
      actions.className = 'composer-row';
      if (state.me && a.mine) {
        const note = document.createElement('span');
        note.className = 'muted tiny';
        note.textContent = a.highBid > 0 ? 'Your auction — bids are in! 🔨' : 'Your auction — no bids yet.';
        actions.appendChild(note);
        if (!a.highBid) {
          const cancel = document.createElement('button');
          cancel.className = 'btn ghost small';
          cancel.textContent = 'Cancel listing';
          cancel.onclick = async () => {
            try {
              await api('/api/auctions/' + a.id + '/cancel', { method: 'POST' });
              toast('Listing cancelled — item back in your stash.');
              loadAuctions();
            } catch (e) { toast(e.message); }
          };
          actions.appendChild(cancel);
        }
      } else if (state.me && a.leading) {
        actions.innerHTML = '<span class="founder-badge">👑 You hold the high bid</span>';
      } else if (state.me) {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = a.minNextBid;
        input.max = data.maxBid;
        input.step = 5;
        input.value = a.minNextBid;
        input.setAttribute('aria-label', 'Your bid');
        const bid = document.createElement('button');
        bid.className = 'btn primary small';
        bid.textContent = 'Bid (min ' + a.minNextBid + '🪙)';
        bid.onclick = async () => {
          try {
            const d = await api('/api/auctions/' + a.id + '/bid', {
              method: 'POST', body: { amount: parseInt(input.value, 10) || 0 },
            });
            setCoins(d.coins);
            toast('🔨 Bid escrowed — you hold the high bid!');
            loadAuctions();
          } catch (e) { toast(e.message); }
        };
        actions.append(input, bid);
      } else {
        actions.innerHTML = '<span class="muted tiny">Sign in to bid.</span>';
      }
      card.appendChild(actions);
      list.appendChild(card);
    }
  }
  const recent = $('#auctionRecent');
  if (recent) {
    recent.innerHTML = data.recent.length
      ? data.recent.map((a) =>
          '<div class="lb-row"><span>' + (a.item ? a.item.icon + ' ' + esc(a.item.name) : esc(a.itemId)) +
          '</span><b>' + (a.status === 'cancelled' ? 'cancelled'
            : a.highBid > 0 ? a.highBid + '🪙' : 'no bids') + '</b></div>').join('')
      : '<p class="muted">Nothing settled yet.</p>';
  }
}

/* ---------------- LFG ---------------- */
async function loadLfg() {
  const data = await api('/api/lfg');
  const list = $('#lfgList');
  list.innerHTML = data.lfg.length ? '' : '<div class="card"><p class="muted">The board is quiet. Post a squad call and rally the pack.</p></div>';
  for (const l of data.lfg) {
    const el = document.createElement('div');
    el.className = 'card lfg-card' + (l.filled ? ' filled' : '');
    const hours = Math.max(0, Math.round((l.expiresAt - Date.now()) / 36e5));
    el.innerHTML = '<div class="post-head"><div>' + authorHtml(l.author) + '</div><span class="post-time">' + hours + 'h left</span></div>' +
      '<div class="post-text">🎮 <b>' + esc(l.game) + '</b> — ' + esc(l.text) + '</div>' +
      (l.filled ? '<span class="founder-badge">✓ Squad filled</span>' : '');
    if (!l.filled && state.me && l.author && state.me.id === l.author.id) {
      const btn = document.createElement('button');
      btn.className = 'btn gold small';
      btn.textContent = 'Mark filled';
      btn.onclick = async () => { try { await api('/api/lfg/' + l.id + '/filled', { method: 'POST' }); loadLfg(); } catch (e) { toast(e.message); } };
      el.appendChild(btn);
    }
    list.appendChild(el);
  }
}
$('#lfgBtn').addEventListener('click', async () => {
  try {
    const data = await api('/api/lfg', { method: 'POST', body: { game: $('#lfgGame').value, text: $('#lfgText').value } });
    $('#lfgGame').value = ''; $('#lfgText').value = '';
    badgeToasts(data.newBadges);
    loadLfg();
  } catch (e) { toast(e.message); }
});

/* ---------------- the Pack Howl ---------------- */
async function loadHowl() {
  try {
    const data = await api('/api/howl');
    $('#howlTotal').textContent = data.total;
    $('#howlToday').textContent = data.today;
    if (data.mine) {
      $('#howlMine').textContent = data.mine.total;
      $('#howlStreak').textContent = data.mine.streak;
    }
  } catch (e) { /* howl is decorative until signed in */ }
}
$('#howlBtn').addEventListener('click', () => {
  if (!state.me) return toast('Sign in to howl with the pack.');
  if (!state.socket) return toast('Connecting… try again in a second.');
  state.socket.emit('howl:press');
  const btn = $('#howlBtn');
  btn.classList.remove('howled'); void btn.offsetWidth; btn.classList.add('howled');
});

/* ---------------- direct messages ---------------- */
function dmMsgHtml(m) {
  return '<div class="dm-msg' + (m.mine ? ' mine' : '') + '">' + richText(m.text) +
    '<span class="post-time">' + fmtTime(m.createdAt) + '</span></div>';
}
async function loadDmList() {
  const box = $('#dmList');
  if (!state.me) { box.innerHTML = '<p class="muted">Sign in to message the pack.</p>'; return; }
  try {
    const data = await api('/api/dms');
    setDmUnread(data.unread);
    box.innerHTML = data.conversations.length ? '' : '<p class="muted">No conversations yet — open a member profile and hit Message.</p>';
    for (const c of data.conversations) {
      const row = document.createElement('div');
      row.className = 'member-row';
      row.innerHTML = '<span>' + authorHtml(c.user) + (c.last ? '<br><span class="muted">' + (c.last.mine ? 'You: ' : '') + esc(c.last.text.slice(0, 60)) + '</span>' : '') + '</span>' +
        (c.unread ? '<span class="nav-badge">' + c.unread + '</span>' : '');
      const btn = document.createElement('button');
      btn.className = 'btn ghost small';
      btn.textContent = 'Open';
      btn.onclick = () => openDmThread(c.user.id);
      row.appendChild(btn);
      box.appendChild(row);
    }
  } catch (e) { toast(e.message); }
}
async function openDmThread(userId) {
  try {
    const data = await api('/api/dms/' + userId);
    state.dmPartner = userId;
    $('#dmThreadCard').hidden = false;
    $('#dmThreadTitle').innerHTML = '✉️ ' + authorHtml(data.user);
    const box = $('#dmMessages');
    box.innerHTML = data.messages.map(dmMsgHtml).join('') || '<p class="muted">No messages yet — say hey 🐺</p>';
    box.scrollTop = box.scrollHeight;
    const me = await api('/api/me');
    setDmUnread(me.dmUnread);
  } catch (e) { toast(e.message); }
}
$('#dmForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = $('#dmInput');
  if (!state.dmPartner || !input.value.trim()) return;
  try {
    const data = await api('/api/dms/' + state.dmPartner, { method: 'POST', body: { text: input.value } });
    input.value = '';
    const box = $('#dmMessages');
    box.insertAdjacentHTML('beforeend', dmMsgHtml(data.message));
    box.scrollTop = box.scrollHeight;
    loadDmList();
  } catch (e) { toast(e.message); }
});

/* ---------------- watch party ---------------- */
const wp = { localTime: 0, localStamp: 0, listening: false };
function wpCommand(func, args) {
  const frame = $('#wpFrame');
  if (!frame || !frame.contentWindow) return;
  frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args: args || [] }), '*');
}
function wpLocalPosition() {
  const s = state.party.state;
  if (!s) return 0;
  return wp.localTime + (s.playing ? (Date.now() - wp.localStamp) / 1000 : 0);
}
function renderWatchQueue() {
  const box = $('#wpQueue');
  if (!box) return;
  const q = state.party.queue || [];
  box.innerHTML = q.length ? q.map((item, i) =>
    '<div class="lb-row wp-queue-row"><span>' + (i === 0 ? '▶️ ' : '') +
    '<b>' + esc(item.title) + '</b> <span class="muted tiny">queued by ' +
    esc(item.addedBy ? item.addedBy.displayName : '?') + '</span></span>' +
    '<span><button class="btn ' + (item.myVote ? 'gold' : 'ghost') + ' small" data-wpq-vote="' + esc(item.id) + '">▲ ' + item.votes + '</button> ' +
    ((item.mine || state.party.canHost)
      ? '<button class="btn ghost small" data-wpq-del="' + esc(item.id) + '">✕</button>' : '') +
    '</span></div>').join('')
    : '<p class="muted">Queue is empty — drop the first pick. 🍿</p>';
  box.querySelectorAll('[data-wpq-vote]').forEach((b) => b.onclick = async () => {
    try { applyPartyPayload(await api('/api/party/queue/' + b.dataset.wpqVote + '/vote', { method: 'POST' })); }
    catch (e) { toast(e.message); }
  });
  box.querySelectorAll('[data-wpq-del]').forEach((b) => b.onclick = async () => {
    try { applyPartyPayload(await api('/api/party/queue/' + b.dataset.wpqDel, { method: 'DELETE' })); }
    catch (e) { toast(e.message); }
  });
  const skipBtn = $('#wpSkip');
  if (skipBtn) {
    skipBtn.textContent = (state.party.mySkipVote ? '✓ ' : '⏭ ') +
      'Vote to skip (' + state.party.skipVotes + '/' + state.party.skipNeeded + ')';
    skipBtn.disabled = !state.party.state;
  }
  const nextBtn = $('#wpNext');
  if (nextBtn) nextBtn.hidden = !(state.party.canHost && state.party.state);
  const note = $('#wpSkipNote');
  if (note) note.textContent = state.party.state
    ? state.party.skipNeeded + ' skip votes roll the queue — or the host hits Next.'
    : 'Queue a video to start the party.';
}
function applyPartyPayload(d) {
  if (!d) return;
  if (d.state !== undefined) state.party.state = d.state;
  if (typeof d.canHost === 'boolean') state.party.canHost = d.canHost;
  if (Array.isArray(d.queue)) state.party.queue = d.queue;
  if (typeof d.skipVotes === 'number') state.party.skipVotes = d.skipVotes;
  if (typeof d.skipNeeded === 'number') state.party.skipNeeded = d.skipNeeded;
  if (typeof d.mySkipVote === 'boolean') state.party.mySkipVote = d.mySkipVote;
  wpApplyState();
}
function wpApplyState() {
  renderWatchQueue();
  const s = state.party.state;
  const wrap = $('#wpPlayerWrap');
  if (!s) {
    $('#wpNow').textContent = 'Nothing is playing yet.';
    wrap.hidden = true;
    $('#wpControls').hidden = true;
    return;
  }
  $('#wpNow').innerHTML = '🎬 <b>' + esc(s.title) + '</b> · hosted by ' + esc(s.hostName) +
    (s.playing ? ' · ▶ playing' : ' · ⏸ paused');
  $('#wpHostNote').textContent = state.party.canHost ? 'You have the remote 🎛️' : 'The host has the remote — sit back and enjoy 🍿';
  $('#wpControls').hidden = !state.party.canHost;
  const frame = $('#wpFrame');
  const wantSrc = 'https://www.youtube-nocookie.com/embed/' + s.videoId + '?enablejsapi=1&rel=0';
  if (!frame.src || !frame.src.includes(s.videoId)) {
    wrap.hidden = false;
    frame.src = wantSrc;
    wp.localTime = s.position; wp.localStamp = Date.now();
    setTimeout(() => {
      frame.contentWindow && frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 'wp' }), '*');
      if (s.playing) wpCommand('playVideo'); else wpCommand('pauseVideo');
      wpCommand('seekTo', [s.position, true]);
    }, 900);
    return;
  }
  // Same video: correct drift and play state.
  const drift = s.position - wpLocalPosition();
  if (Math.abs(drift) > 2.5) wpCommand('seekTo', [s.position, true]);
  wpCommand(s.playing ? 'playVideo' : 'pauseVideo');
}
function openParty() {
  if (!state.me) { toast('Sign in to join the Watch Party.'); return; }
  if (state.socket) state.socket.emit('party:join');
  api('/api/party').then(applyPartyPayload).catch(() => {});
}
function initPartySocket(socket) {
  socket.on('party:state', (data) => {
    if (Array.isArray(data.chat)) {
      $('#wpChat').innerHTML = data.chat.map((m) => '<div class="chat-msg">' + authorHtml(m.author) + '<br>' + richText(m.text) + '</div>').join('');
    }
    applyPartyPayload(data);
  });
  socket.on('party:chat', (data) => {
    const box = $('#wpChat');
    box.insertAdjacentHTML('beforeend', '<div class="chat-msg">' + authorHtml(data.message.author) + '<br>' + richText(data.message.text) + '</div>');
    box.scrollTop = box.scrollHeight;
  });
}
window.addEventListener('message', (e) => {
  if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin || 'http://x').hostname)) return;
  let data = null;
  try { data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (err) { return; }
  if (!data) return;
  if (data.event === 'infoDelivery' && data.info) {
    if (typeof data.info.currentTime === 'number') { wp.localTime = data.info.currentTime; wp.localStamp = Date.now(); }
    if (data.info.playerState === 0 && state.party.canHost && state.party.state) {
      /* Video ended on the host's player — roll the queue for everyone. */
      state.socket && state.socket.emit('party:ended');
    }
    if (typeof data.info.playerState === 'number' && state.party.canHost && state.party.state) {
      // Host drove the player directly — relay it so the pack follows.
      if (data.info.playerState === 1 && !state.party.state.playing) {
        state.socket && state.socket.emit('party:control', { action: 'play', position: Math.round(wp.localTime) });
      } else if (data.info.playerState === 2 && state.party.state.playing) {
        state.socket && state.socket.emit('party:control', { action: 'pause', position: Math.round(wp.localTime) });
      }
    }
  }
});
$('#wpSet').addEventListener('click', () => {
  if (!state.me) return toast('Sign in first.');
  if (!state.socket) return toast('Connecting…');
  state.socket.emit('party:set', { youtube: $('#wpUrl').value, title: $('#wpTitle').value });
  $('#wpUrl').value = ''; $('#wpTitle').value = '';
  toast('Setting the party video… if a host already picked one, theirs stays. 🎬');
});
$('#wpQueueAdd').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in first.');
  try {
    const d = await api('/api/party/queue', {
      method: 'POST',
      body: { youtube: $('#wpQueueUrl').value, title: $('#wpQueueTitle').value },
    });
    $('#wpQueueUrl').value = ''; $('#wpQueueTitle').value = '';
    applyPartyPayload(d);
    badgeToasts(d.newBadges);
    toast(d.started ? '🎬 Your pick is on the party screen!' : '🍿 Queued — votes decide what plays next.');
  } catch (e) { toast(e.message); }
});
$('#wpSkip').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in first.');
  try {
    const d = await api('/api/party/skip', { method: 'POST' });
    applyPartyPayload(d);
    if (d.skipped) toast('⏭ Skip carried — next video!');
  } catch (e) { toast(e.message); }
});
$('#wpNext').addEventListener('click', async () => {
  try { applyPartyPayload(await api('/api/party/next', { method: 'POST' })); }
  catch (e) { toast(e.message); }
});
$('#wpPlay').addEventListener('click', () => state.socket && state.socket.emit('party:control', { action: 'play', position: Math.round(wpLocalPosition()) }));
$('#wpPause').addEventListener('click', () => state.socket && state.socket.emit('party:control', { action: 'pause', position: Math.round(wpLocalPosition()) }));
$('#wpBack').addEventListener('click', () => state.socket && state.socket.emit('party:control', { action: 'seek', position: Math.max(0, Math.round(wpLocalPosition()) - 10) }));
$('#wpFwd').addEventListener('click', () => state.socket && state.socket.emit('party:control', { action: 'seek', position: Math.round(wpLocalPosition()) + 10 }));
$('#wpChatForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = $('#wpChatInput');
  if (!state.socket || !input.value.trim()) return;
  state.socket.emit('party:chat', { text: input.value });
  input.value = '';
});

/* ---------------- Community (v1.13.0) ----------------
 * Weekly Pack Poll card, Kudos Wall, Clan Houses, Founder's Den.
 * Watch Party queue wiring lives with the party code above. */
function renderWeeklyPoll(poll) {
  const body = $('#weeklyPollBody');
  if (!body) return;
  if (!poll) { body.innerHTML = '<p class="muted tiny">No poll this week.</p>'; return; }
  state.weeklyPoll = poll;
  body.innerHTML =
    '<p class="wpoll-q">' + esc(poll.question) + '</p>' +
    poll.options.map((o) =>
      '<button class="btn ghost poll-opt-btn" data-wpoll="' + esc(o.id) + '"' +
      (poll.myVote ? ' disabled' : '') + '>' +
      (poll.myVote === o.id ? '✓ ' : '') + esc(o.text) + ' — ' + o.pct + '% (' + o.count + ')</button>' +
      '<div class="poll-bar"><div class="poll-fill" style="width:' + o.pct + '%"></div></div>').join('') +
    '<p class="muted tiny">' + poll.totalVotes + ' votes · ' +
    (poll.myVote ? 'your vote is locked in 🐺' : 'vote once for +' + poll.reward + '🪙') +
    '<br>Closes ' + fmtLocal(poll.closesAt) + ' (Sunday night)</p>';
  body.querySelectorAll('[data-wpoll]').forEach((b) => b.onclick = async () => {
    if (!state.me) return toast('Sign in to vote in the Weekly Pack Poll.');
    try {
      const d = await api('/api/weekly-poll/vote', { method: 'POST', body: { optionId: b.dataset.wpoll } });
      renderWeeklyPoll(d.poll);
      if (d.paid) { setCoins(d.coins); toast('📊 Vote counted: +' + d.paid + '🪙'); }
      badgeToasts(d.newBadges);
    } catch (e) {
      toast(e.message);
      try { renderWeeklyPoll((await api('/api/weekly-poll')).poll); } catch (err) { /* keep card */ }
    }
  });
}
async function loadWeeklyPoll() {
  try { renderWeeklyPoll((await api('/api/weekly-poll')).poll); } catch (e) { /* card stays */ }
}

/* Kudos Wall */
async function loadKudosWall() {
  const list = $('#kudosWallList');
  try {
    const [data, members] = await Promise.all([
      api('/api/kudos-wall'),
      state.me ? api('/api/members') : Promise.resolve({ members: [] }),
    ]);
    const note = $('#kudosLeftNote');
    if (note) {
      note.textContent = state.me
        ? '🌟 You have ' + data.kudosLeft + ' of ' + data.weeklyLimit + ' kudos left this week.'
        : 'Sign in to pin a shoutout.';
    }
    const sel = $('#shoutTarget');
    if (sel && state.me) {
      sel.innerHTML = members.members
        .filter((m) => m.id !== state.me.id)
        .map((m) => '<option value="' + esc(m.id) + '">' + esc(m.displayName) + ' (@' + esc(m.username) + ')</option>').join('');
    }
    list.innerHTML = data.wall.length ? data.wall.map((sh) =>
      '<article class="card post shout-card"><div class="post-head"><div>' +
      authorHtml(sh.from) + ' <span class="muted">🌟 shouted out</span> ' + authorHtml(sh.to) +
      '</div>' + timeHtml(sh.createdAt) + '</div>' +
      '<div class="post-text">' + richText(sh.text) + '</div>' +
      ((sh.mine || (state.me && (state.me.role === 'founder' || state.me.role === 'moderator')))
        ? '<div class="post-actions"><button class="btn ghost small" data-shout-del="' + esc(sh.id) + '">🗑️ Remove</button></div>' : '') +
      '</article>').join('')
      : '<div class="card"><p class="muted">The wall is bare — pin the first shoutout, pack. 🌟</p></div>';
    list.querySelectorAll('[data-shout-del]').forEach((b) => b.onclick = async () => {
      try { await api('/api/kudos-wall/' + b.dataset.shoutDel, { method: 'DELETE' }); loadKudosWall(); }
      catch (e) { toast(e.message); }
    });
  } catch (e) { toast(e.message); }
}
$('#shoutBtn').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in to pin a shoutout.');
  const toUserId = $('#shoutTarget').value;
  const text = $('#shoutText').value.trim();
  if (!toUserId) return toast('Pick a packmate first.');
  if (!text) return toast('Write the shoutout first.');
  try {
    const d = await api('/api/kudos-wall', { method: 'POST', body: { toUserId, text } });
    $('#shoutText').value = '';
    if (state.me) state.me.kudosLeft = d.kudosLeft;
    badgeToasts(d.newBadges);
    toast('🌟 Shoutout pinned to the Kudos Wall!');
    loadKudosWall();
  } catch (e) { toast(e.message); }
});

/* Clan Houses */
let clanData = null;
function clanCardHtml(c) {
  const roster = c.members.map((m) =>
    '<span class="clan-member">' + authorHtml(m) +
    (c.owner && m.id === c.owner.id ? ' <span class="founder-badge">👑 House lead</span>' : '') + '</span>').join('');
  return '<article class="card clan-card" style="border-top:4px solid ' + esc(c.color) + '">' +
    '<div class="post-head"><div><b class="clan-name" style="color:' + esc(c.color) + '">' +
    esc(c.emoji) + ' ' + esc(c.name) + '</b> <span class="muted tiny">' +
    c.memberCount + '/' + c.maxMembers + ' wolves · score ' + c.score + '</span></div></div>' +
    (c.motto ? '<p class="muted clan-motto">“' + esc(c.motto) + '”</p>' : '') +
    '<p class="muted tiny">🪙 ' + c.coins + ' coins · 🎯 ' + c.weeklyPoints +
    ' weekly pts · 📜 ' + c.questClaims + ' quest claims</p>' +
    '<div class="clan-roster">' + roster + '</div>' +
    '<div class="post-actions">' +
    (!c.mine && state.me && !(clanData && clanData.myClanId)
      ? '<button class="btn primary small" data-clan-join="' + esc(c.id) + '"' + (c.full ? ' disabled' : '') + '>' +
        (c.full ? 'House full' : 'Join house') + '</button>' : '') +
    (c.mine ? '<button class="btn ghost small" data-clan-leave="' + esc(c.id) + '">Leave house</button>' : '') +
    (c.isOwner || (state.me && (state.me.role === 'founder' || state.me.role === 'moderator'))
      ? '<button class="btn ghost small" data-clan-disband="' + esc(c.id) + '">Disband</button>' : '') +
    '</div></article>';
}
async function loadClans() {
  try {
    clanData = await api('/api/clans');
    const emojiSel = $('#clanEmoji');
    if (emojiSel && !emojiSel.options.length) {
      emojiSel.innerHTML = clanData.emojis.map((e) => '<option>' + esc(e) + '</option>').join('');
      $('#clanColor').innerHTML = clanData.colors.map((c) =>
        '<option value="' + esc(c) + '" style="color:' + esc(c) + '">● ' + esc(c) + '</option>').join('');
    }
    const mine = clanData.clans.find((c) => c.id === clanData.myClanId);
    $('#clanMine').innerHTML = mine
      ? '<p class="muted">🏰 You run with <b style="color:' + esc(mine.color) + '">' +
        esc(mine.emoji) + ' ' + esc(mine.name) + '</b>' +
        (mine.isOwner ? ' — you lead this house.' : '') + '</p>'
      : '<p class="muted tiny">' + (state.me ? 'No house yet — found one or join below.' : 'Sign in to found or join a house.') + '</p>';
    $('#clanCreate').hidden = !state.me || !!mine;
    $('#clanList').innerHTML = clanData.clans.length
      ? clanData.clans.map(clanCardHtml).join('')
      : '<p class="muted">No Clan Houses stand yet — found the first one, wolf. 🏰</p>';
    const chatCard = $('#clanChatCard');
    if (mine && state.me) {
      chatCard.hidden = false;
      $('#clanChatTitle').textContent = '💬 ' + mine.emoji + ' ' + mine.name + ' — Clan Chat';
      loadClanChat(mine.id);
      if (state.socket) state.socket.emit('clan:join', mine.id);
    } else chatCard.hidden = true;
    const list = $('#clanList');
    list.querySelectorAll('[data-clan-join]').forEach((b) => b.onclick = async () => {
      try {
        const d = await api('/api/clans/' + b.dataset.clanJoin + '/join', { method: 'POST' });
        badgeToasts(d.newBadges); toast('🏰 Welcome to the house!'); loadClans();
      } catch (e) { toast(e.message); }
    });
    list.querySelectorAll('[data-clan-leave]').forEach((b) => b.onclick = async () => {
      try { await api('/api/clans/' + b.dataset.clanLeave + '/leave', { method: 'POST' }); toast('You left the house. 🐺'); loadClans(); }
      catch (e) { toast(e.message); }
    });
    list.querySelectorAll('[data-clan-disband]').forEach((b) => b.onclick = async () => {
      try { await api('/api/clans/' + b.dataset.clanDisband, { method: 'DELETE' }); toast('House disbanded.'); loadClans(); }
      catch (e) { toast(e.message); }
    });
  } catch (e) { toast(e.message); }
}
$('#clanCreateBtn').addEventListener('click', async () => {
  if (!state.me) return toast('Sign in to found a Clan House.');
  try {
    const d = await api('/api/clans', {
      method: 'POST',
      body: {
        name: $('#clanName').value, motto: $('#clanMotto').value,
        emoji: $('#clanEmoji').value, color: $('#clanColor').value,
      },
    });
    badgeToasts(d.newBadges);
    toast('🏰 ' + d.clan.name + ' stands! Howl it up.');
    loadClans();
  } catch (e) { toast(e.message); }
});
function clanMsgHtml(m) {
  return '<div class="chat-msg">' + authorHtml(m.author) + '<br>' + richText(m.text) + '</div>';
}
async function loadClanChat(clanId) {
  try {
    const data = await api('/api/clans/' + clanId + '/messages');
    const box = $('#clanChat');
    box.innerHTML = data.messages.length
      ? data.messages.map(clanMsgHtml).join('')
      : '<p class="muted tiny">Quiet in the house — say the first howl.</p>';
    box.scrollTop = box.scrollHeight;
  } catch (e) { /* members only */ }
}
$('#clanChatForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const input = $('#clanChatInput');
  const text = input.value.trim();
  if (!text || !clanData || !clanData.myClanId) return;
  try {
    await api('/api/clans/' + clanData.myClanId + '/messages', { method: 'POST', body: { text } });
    input.value = '';
    /* Live copy arrives over the socket; reload as a safety net. */
    if (!state.socket) loadClanChat(clanData.myClanId);
  } catch (e) { toast(e.message); }
});
function initClanSocket(socket) {
  socket.on('clan:history', (data) => {
    if (!clanData || data.clanId !== clanData.myClanId) return;
    const box = $('#clanChat');
    if (box) {
      box.innerHTML = data.messages.map(clanMsgHtml).join('');
      box.scrollTop = box.scrollHeight;
    }
  });
  socket.on('clan:message', (data) => {
    if (!clanData || data.clanId !== clanData.myClanId) return;
    const box = $('#clanChat');
    if (!box || $('#view-clans').hidden) return;
    box.insertAdjacentHTML('beforeend', clanMsgHtml(data.message));
    box.scrollTop = box.scrollHeight;
  });
}

/* Founder's Den — read-only, auto-pulled. */
async function loadFounderDen() {
  const body = $('#founderDenBody');
  try {
    const d = await api('/api/founder-den');
    const f = d.founder;
    const gn = d.gameNight || {};
    body.innerHTML =
      '<div class="card founder-hero">' + (f ? bannerHtml(f) : '') +
      '<h3>👑 Founder\'s Den</h3>' +
      (f ? '<div class="profile-head">' + avatarHtml(f, 'avatar-lg') +
        '<div class="profile-head-text">' + authorHtml(f) +
        (f.bio ? '<p class="profile-bio">' + esc(f.bio) + '</p>' : '<p class="muted">Founder of Vantahowl. One pack. One howl. 🐺🌕</p>') +
        '</div></div>' : '<p class="muted">The Founder is out hunting.</p>') +
      '<p class="' + (d.live && d.live.show ? 'founder-live' : 'muted') + '">' +
      (d.live && d.live.show
        ? '🔴 LIVE NOW' + (d.live.title ? ' — ' + esc(d.live.title) : '') +
          ' · <a href="' + esc(d.live.url) + '" target="_blank" rel="noopener">watch on Kick</a>'
        : '🌙 Not live right now — Game Night is Saturdays 8 PM CT.') + '</p>' +
      '<div class="social-links">' + d.socials.map((s) =>
        '<a class="social-link" href="' + esc(s.url) + '" target="_blank" rel="noopener">' +
        esc(s.label) + ' · ' + esc(s.handle) + '</a>').join('') + '</div></div>' +
      '<div class="card"><h3>📅 Stream Schedule</h3>' +
      '<p>🎮 <b>Next Game Night:</b> ' + (gn.at ? fmtLocal(gn.at) : 'Saturday 8 PM CT') +
      ' <span class="muted tiny">(shown in your timezone' + (gn.onNow ? ' · happening now!' : '') + ')</span></p>' +
      d.schedule.map((s) => '<div class="event-row"><div><b>' + esc(s.label) + '</b><br>' +
        '<span class="muted">' + esc(s.detail) + '</span></div></div>').join('') + '</div>' +
      '<div class="card"><h3>🐺 Explore the Den</h3><div class="post-actions">' +
      '<button class="btn ghost small" data-den-nav="watchparty">🎬 Watch Party</button>' +
      '<button class="btn ghost small" data-den-nav="clans">🏰 Clan Houses</button>' +
      '<button class="btn ghost small" data-den-nav="kudoswall">🌟 Kudos Wall</button>' +
      '<button class="btn ghost small" data-den-nav="leaderboard">🏆 Leaderboard</button>' +
      '<button class="btn ghost small" data-den-nav="arcade">🕹️ Arcade</button>' +
      '<button class="btn ghost small" data-den-nav="shop">🛒 Pack Shop</button>' +
      '</div></div>' +
      '<div class="card"><h3>🎬 Latest Clips &amp; Videos</h3>' +
      '<p class="muted tiny">Pulled automatically from 🎬 Clips &amp; Videos — post there and you might land here.</p></div>' +
      '<div id="founderClips"></div>' +
      '<div class="card"><h3>👑 Latest from the Founder</h3></div>' +
      '<div id="founderPosts"></div>';
    const clipsBox = $('#founderClips');
    clipsBox.innerHTML = d.latestClips.length ? '' :
      '<div class="card"><p class="muted">No clips yet — the next banger could be yours. 🎬</p></div>';
    for (const p of d.latestClips) clipsBox.appendChild(postEl(p));
    const postsBox = $('#founderPosts');
    postsBox.innerHTML = d.founderPosts.length ? '' :
      '<div class="card"><p class="muted">Quiet from the Founder lately — catch Game Night Saturday. 🐺</p></div>';
    for (const p of d.founderPosts) postsBox.appendChild(postEl(p));
    bindPostEvents(clipsBox);
    bindPostEvents(postsBox);
    body.querySelectorAll('[data-den-nav]').forEach((b) => b.onclick = () => {
      const nav = document.querySelector('[data-nav="' + b.dataset.denNav + '"]');
      if (nav) nav.click();
    });
  } catch (e) { toast(e.message); }
}

/* ---------------- clip battles ---------------- */
async function loadBattles() {
  const list = $('#battleList');
  try {
    const data = await api('/api/battles');
    list.innerHTML = data.battles.length ? '' : '<div class="card"><p class="muted">No battles yet. When two clips enter, one clip leaves with the crown 👑</p></div>';
    for (const b of data.battles) list.appendChild(battleEl(b));
    const createCard = $('#battleCreateCard');
    if (state.me && state.me.role === 'founder') {
      createCard.hidden = false;
      const clips = state.channels.find((c) => c.name === 'Clips & Videos');
      if (clips) {
        const feed = await api('/api/channels/' + clips.id + '/feed');
        const clipPosts = feed.posts.filter((p) => p.youtubeId);
        const opts = clipPosts.map((p) => '<option value="' + p.id + '">' + esc((p.author ? p.author.displayName : '?') + ' — ' + (p.text || 'clip').slice(0, 40)) + '</option>').join('');
        $('#battleA').innerHTML = opts;
        $('#battleB').innerHTML = opts;
      }
    } else {
      createCard.hidden = true;
    }
  } catch (e) { toast(e.message); }
}
function battleEl(b) {
  const el = document.createElement('div');
  el.className = 'card';
  const side = (s, label) => {
    const p = s.post;
    const isWinner = b.status === 'closed' && b.winnerPostId === s.postId;
    return '<div class="battle-side' + (isWinner ? ' winner' : '') + '">' +
      '<div class="spotlight-tag">' + label + (isWinner ? ' · 👑 WINNER' : '') + '</div>' +
      (p && p.youtubeId ? ytFacade(p.youtubeId) : '') +
      '<p>' + (p ? authorHtml(p.author) + ' — ' + richText(p.text || '') : 'Clip removed') + '</p>' +
      '<p><b>' + s.votes + ' votes</b></p>' +
      (b.status === 'open' && state.me ? '<button class="btn ' + (b.myVote === s.postId ? 'gold' : 'primary') + ' small" data-battle-vote="' + b.id + '" data-post="' + s.postId + '">' + (b.myVote === s.postId ? '✓ Your pick' : 'Vote') + '</button>' : '') +
      '</div>';
  };
  el.innerHTML = '<h3>⚔️ Round ' + b.round + ' — ' + (b.status === 'open' ? 'VOTING OPEN' : 'CLOSED') + ' · prize ' + b.prize + ' 🪙</h3>' +
    '<div class="battle-grid">' + side(b.a, 'CLIP A') + side(b.b, 'CLIP B') + '</div>' +
    (b.status === 'open' && state.me && state.me.role === 'founder'
      ? '<button class="btn gold small" data-battle-close="' + b.id + '">Close &amp; crown the winner</button>' : '');
  el.querySelectorAll('[data-battle-vote]').forEach((btn) => btn.onclick = async () => {
    try { await api('/api/battles/' + btn.dataset.battleVote + '/vote', { method: 'POST', body: { postId: btn.dataset.post } }); loadBattles(); } catch (e) { toast(e.message); }
  });
  el.querySelectorAll('[data-battle-close]').forEach((btn) => btn.onclick = async () => {
    try {
      const d = await api('/api/battles/' + btn.dataset.battleClose + '/close', { method: 'POST', body: {} });
      toast('👑 Winner crowned! Prize paid: ' + d.battle.prize + ' 🪙');
      loadBattles();
    } catch (e) { toast(e.message + ' (Tip: on a tie, the Founder picks — try again and it will still need a pick.)'); }
  });
  return el;
}
$('#battleCreate').addEventListener('click', async () => {
  try {
    await api('/api/battles', {
      method: 'POST',
      body: { postAId: $('#battleA').value, postBId: $('#battleB').value, prize: parseInt($('#battlePrize').value, 10) || 25 },
    });
    toast('Battle started! ⚔️');
    loadBattles();
  } catch (e) { toast(e.message); }
});

/* ---------------- suggestion box ---------------- */
async function loadIdeas() {
  $('#ideaFormCard').hidden = !state.me;
  const list = $('#ideaList');
  try {
    const data = await api('/api/suggestions');
    list.innerHTML = data.suggestions.length ? '' : '<div class="card"><p class="muted">The box is empty. Be the first to shape Vantahowl. 💡</p></div>';
    for (const s of data.suggestions) {
      const el = document.createElement('div');
      el.className = 'card idea-row';
      const chip = { open: '🆕 Open', planned: '🛠️ Planned', done: '✅ Done', dismissed: '🗄️ Dismissed' }[s.status] || s.status;
      el.innerHTML = '<div class="post-head"><div>' + authorHtml(s.author) + '</div><span class="idea-chip">' + chip + '</span></div>' +
        '<div class="post-text">' + richText(s.text) + '</div>';
      const actions = document.createElement('div');
      actions.className = 'post-actions';
      if (state.me) {
        const vote = document.createElement('button');
        vote.className = 'btn ' + (s.mine ? 'gold' : 'ghost') + ' small';
        vote.textContent = '▲ ' + s.votes;
        vote.onclick = async () => { try { await api('/api/suggestions/' + s.id + '/vote', { method: 'POST' }); loadIdeas(); } catch (e) { toast(e.message); } };
        actions.appendChild(vote);
      } else {
        actions.innerHTML = '<span class="muted">▲ ' + s.votes + '</span>';
      }
      if (state.me && state.me.role === 'founder') {
        for (const st of ['planned', 'done', 'dismissed', 'open']) {
          if (st === s.status) continue;
          const b = document.createElement('button');
          b.className = 'btn ghost small';
          b.textContent = 'Mark ' + st;
          b.onclick = async () => { try { await api('/api/admin/suggestions/' + s.id, { method: 'PATCH', body: { status: st } }); loadIdeas(); } catch (e) { toast(e.message); } };
          actions.appendChild(b);
        }
      }
      el.appendChild(actions);
      list.appendChild(el);
    }
  } catch (e) { toast(e.message); }
}
$('#ideaBtn').addEventListener('click', async () => {
  try {
    await api('/api/suggestions', { method: 'POST', body: { text: $('#ideaText').value } });
    $('#ideaText').value = '';
    toast('Idea dropped in the box 💡');
    loadIdeas();
  } catch (e) { toast(e.message); }
});

/* ---------------- emotes ---------------- */
function renderEmoteBar() {
  const bar = $('#emoteBar');
  bar.innerHTML = state.emotes.map((e) =>
    '<button class="emote-btn" data-emote=":' + esc(e.name) + ':" title=":' + esc(e.name) + ':"><img class="emote-img" src="' + esc(e.image) + '" alt=":' + esc(e.name) + ':"></button>').join('');
  bar.querySelectorAll('[data-emote]').forEach((b) => b.onclick = () => {
    const input = $('#chatInput');
    input.value = (input.value + ' ' + b.dataset.emote + ' ').slice(0, 500);
    input.focus();
  });
  const gallery = $('#emoteGallery');
  if (gallery) {
    gallery.innerHTML = state.emotes.map((e) =>
      '<span class="emote-chip"><img class="emote-img" src="' + esc(e.image) + '" alt=""> :' + esc(e.name) + ':</span>').join('') ||
      '<span class="muted">No approved emotes yet.</span>';
  }
}
async function uploadImageFile(file) {
  const fd = new FormData();
  fd.append('image', file);
  const res = await fetch('/api/upload', { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': state.csrf }, body: fd });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.url;
}
$('#emoteFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    state.emoteUploadUrl = await uploadImageFile(file);
    $('#emoteFileName').textContent = '✓ ' + file.name;
  } catch (e) { toast(e.message); }
});
$('#emoteSubmit').addEventListener('click', async () => {
  if (!state.emoteUploadUrl) return toast('Pick an image first.');
  try {
    await api('/api/emotes', { method: 'POST', body: { name: $('#emoteName').value, image: state.emoteUploadUrl } });
    $('#emoteName').value = ''; $('#emoteFileName').textContent = ''; state.emoteUploadUrl = null;
    toast('Emote submitted — a mod will review it 😀');
    loadPack();
  } catch (e) { toast(e.message); }
});
async function loadMyEmotes() {
  if (!state.me) return;
  try {
    const data = await api('/api/emotes');
    $('#emoteMine').innerHTML = data.mine.length
      ? '<h4>Your submissions</h4>' + data.mine.map((e) =>
          '<span class="emote-chip"><img class="emote-img" src="' + esc(e.image) + '" alt=""> :' + esc(e.name) + ': · ' + esc(e.status) + '</span>').join('')
      : '';
  } catch (e) { /* optional */ }
}

/* ---------------- profile glow-up editing ---------------- */
function renderNicknameRow() {
  if (!state.me) return;
  const nameEl = $('#peNickname'), stateEl = $('#peNicknameState'), btn = $('#peNicknameToggle');
  if (!nameEl || !btn) return;
  nameEl.textContent = state.me.nickname ? '"' + state.me.nickname + '"' : '(none yet)';
  stateEl.textContent = state.me.nicknameEquipped ? '· equipped' : '· not equipped';
  btn.textContent = state.me.nicknameEquipped ? 'Unequip nickname' : 'Equip nickname';
  btn.disabled = !state.me.nickname;
  const styleSel = $('#peNicknameStyle');
  if (styleSel) styleSel.value = state.me.nicknameStyle || 'auto';
  const rerollBtn = $('#peNicknameReroll');
  if (rerollBtn) rerollBtn.disabled = !state.me.nickname;
}
/* Persistent inline feedback for the nickname controls. A refusal must
 * never be a toast-only dead end that vanishes in four seconds and
 * leaves the member thinking the site just "wouldn't let them" — the
 * reason stays printed right under the controls until the next action. */
function nicknameMsg(text, isError) {
  const el = $('#peNicknameMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (text ? (isError ? ' err' : ' ok') : '');
  el.hidden = !text;
}
/* Set the exact custom nickname typed in the box. Shared by the Set
 * button, the Enter key, and the profile Save button (a name typed in
 * the box is part of the form — Save must never silently drop it).
 * opts.reload=false skips the loadPack() refresh so a caller mid-save
 * does not have its other form fields reset. Returns true on success. */
async function setCustomNickname(opts) {
  if (!state.me) return false;
  const input = $('#peNicknameCustom');
  const name = (input.value || '').trim();
  if (!name) {
    nicknameMsg('Type the nickname you want first.', true);
    toast('Type the nickname you want first');
    return false;
  }
  try {
    const data = await api('/api/me/nickname/reroll', { method: 'POST', body: { nickname: name } });
    state.me = data.user;
    input.value = '';
    renderNicknameRow();
    nicknameMsg('🏷️ Your pack nickname is now "' + data.nickname + '" — equipped, showing next to your name.');
    toast('🏷️ Your pack nickname is now "' + data.nickname + '"');
    if (!opts || opts.reload !== false) loadPack();
    return true;
  } catch (e) {
    nicknameMsg(e.message, true);
    toast(e.message);
    return false;
  }
}
$('#peNicknameToggle').addEventListener('click', async () => {
  if (!state.me || !state.me.nickname) return;
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { nicknameEquipped: !state.me.nicknameEquipped } });
    state.me = data.user;
    renderNicknameRow();
    nicknameMsg(state.me.nicknameEquipped
      ? '🏷️ Nickname equipped — the pack sees "' + state.me.nickname + '" next to your name.'
      : '🏷️ Nickname unequipped — only you can see it now.');
    toast(state.me.nicknameEquipped ? '🏷️ Nickname equipped: "' + state.me.nickname + '"' : '🏷️ Nickname unequipped');
    loadPack();
  } catch (e) { nicknameMsg(e.message, true); toast(e.message); }
});
$('#peNicknameReroll').addEventListener('click', async () => {
  if (!state.me) return;
  try {
    const styleSel = $('#peNicknameStyle');
    const data = await api('/api/me/nickname/reroll', {
      method: 'POST',
      body: styleSel ? { style: styleSel.value } : {},
    });
    state.me = data.user;
    renderNicknameRow();
    nicknameMsg('🎲 New pack nickname: "' + data.nickname + '"');
    toast('🎲 New pack nickname: "' + data.nickname + '"');
    loadPack();
  } catch (e) { nicknameMsg(e.message, true); toast(e.message); }
});
$('#peNicknameSet').addEventListener('click', setCustomNickname);
$('#peNicknameCustom').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); setCustomNickname(); }
});
function renderAvatarPreview() {
  const prev = $('#peAvatarPreview');
  if (!prev) return;
  const previewUser = Object.assign({}, state.me || {}, { avatar: state.avatarUrl || '' });
  prev.innerHTML = avatarHtml(previewUser, 'avatar-lg');
}
function updateBioCount() {
  const el = $('#peBioCount');
  if (el) el.textContent = ($('#peBio').value || '').length;
}
/* Theme picker (v1.10.0): accent swatches + vibe/cursor selects.
 * Picks preview instantly via applyMemberTheme; Save profile persists
 * them server-side (PATCH /api/me { theme }). */
function renderThemePicker() {
  const box = $('#peThemeAccents');
  if (!box || !state.me) return;
  const saved = state.me.theme || { accent: 'crimson', vibe: 'seasonal', cursor: 'embers' };
  state.themePick = { ...saved };
  const seasonal = seasonalThemeNow();
  const note = $('#peSeasonalNow');
  if (note) note.textContent = 'Right now: ' + seasonal.icon + ' ' + seasonal.name + ' · ' + dayPhaseNow().icon + ' ' + dayPhaseNow().name + ' forest (your local time).';
  box.innerHTML = '';
  for (const a of themeAccents()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'theme-swatch' + (a.id === state.themePick.accent ? ' selected' : '');
    b.style.background = a.color;
    b.title = a.name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', a.id === state.themePick.accent ? 'true' : 'false');
    b.setAttribute('aria-label', a.name);
    b.onclick = () => {
      state.themePick.accent = a.id;
      applyMemberTheme(state.themePick);
      renderThemePickerSelection();
    };
    b.dataset.accent = a.id;
    box.appendChild(b);
  }
  const vibes = (state.themes && state.themes.vibes) || [{ id: 'seasonal', name: '🌲 Seasonal (auto)', desc: '' }];
  const vibeSel = $('#peThemeVibe');
  vibeSel.innerHTML = vibes.map((v) => '<option value="' + esc(v.id) + '">' + esc(v.name) + '</option>').join('');
  vibeSel.value = state.themePick.vibe;
  const paintVibeDesc = () => {
    const v = vibes.find((x) => x.id === vibeSel.value);
    $('#peThemeVibeDesc').textContent = v ? v.desc : '';
  };
  paintVibeDesc();
  vibeSel.onchange = () => {
    state.themePick.vibe = vibeSel.value;
    applyMemberTheme(state.themePick);
    paintVibeDesc();
  };
  const cursorSel = $('#peThemeCursor');
  cursorSel.value = state.themePick.cursor;
  cursorSel.onchange = () => {
    state.themePick.cursor = cursorSel.value;
    applyMemberTheme(state.themePick);
  };
}
function renderThemePickerSelection() {
  $$('#peThemeAccents .theme-swatch').forEach((b) => {
    const on = state.themePick && b.dataset.accent === state.themePick.accent;
    b.classList.toggle('selected', !!on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}
function initProfileEdit() {
  const card = $('#profileEditCard');
  if (!state.me) { card.hidden = true; $('#emoteCard').hidden = true; return; }
  card.hidden = false;
  $('#emoteCard').hidden = false;
  $('#peDisplay').value = state.me.displayName;
  renderNicknameRow();
  $('#peStatus').value = state.me.statusLine || '';
  $('#peBio').value = state.me.bio || '';
  updateBioCount();
  $('#pePronouns').value = state.me.pronouns || '';
  $('#peLocation').value = state.me.location || '';
  $('#peFavGame').value = state.me.favoriteGame || '';
  $('#pePlatform').value = state.me.platform || '';
  const links = state.me.links || {};
  $('#peLinkKick').value = links.kick || '';
  $('#peLinkYoutube').value = links.youtube || '';
  $('#peLinkTwitch').value = links.twitch || '';
  $('#peLinkInstagram').value = links.instagram || '';
  $('#peLinkTiktok').value = links.tiktok || '';
  $('#peLinkX').value = links.x || '';
  const tags = state.me.gamertags || {};
  $('#peTagSteam').value = tags.steam || '';
  $('#peTagXbox').value = tags.xbox || '';
  $('#peTagPsn').value = tags.psn || '';
  $('#peTagNintendo').value = tags.nintendo || '';
  $('#peTagEpic').value = tags.epic || '';
  $('#peTagDiscord').value = tags.discord || '';
  $('#pePlaying').value = state.me.nowPlaying || '';
  $('#peAccent').value = state.me.accent || '#E1062C';
  state.avatarUrl = state.me.avatar || '';
  $('#peAvatarName').textContent = state.me.avatar ? 'Profile picture set ✓' : '';
  renderAvatarPreview();
  state.bannerUrl = state.me.banner || '';
  $('#peBannerName').textContent = state.me.banner ? 'Banner set ✓' : '';
  renderThemePicker();
}
$('#peBio').addEventListener('input', updateBioCount);
$('#peAvatarFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    state.avatarUrl = await uploadImageFile(file);
    $('#peAvatarName').textContent = '✓ ' + file.name;
    renderAvatarPreview();
  } catch (e) { toast(e.message); }
});
$('#peAvatarClear').addEventListener('click', () => {
  state.avatarUrl = '';
  $('#peAvatarName').textContent = 'Profile picture will be cleared on save';
  renderAvatarPreview();
});
$('#peBannerFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  try {
    state.bannerUrl = await uploadImageFile(file);
    $('#peBannerName').textContent = '✓ ' + file.name;
  } catch (e) { toast(e.message); }
});
$('#peBannerClear').addEventListener('click', () => {
  state.bannerUrl = '';
  $('#peBannerName').textContent = 'Banner will be cleared on save';
});
$('#peSave').addEventListener('click', async () => {
  /* A name typed in the custom nickname box is part of this form — apply
   * it as part of Save, never silently drop it. If the name is refused,
   * stop here with the reason showing instead of claiming a clean save
   * while the nickname stays unchanged. */
  if (($('#peNicknameCustom').value || '').trim()) {
    const nickOk = await setCustomNickname({ reload: false });
    if (!nickOk) return;
  }
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: {
        displayName: $('#peDisplay').value, statusLine: $('#peStatus').value,
        bio: $('#peBio').value, pronouns: $('#pePronouns').value,
        location: $('#peLocation').value, favoriteGame: $('#peFavGame').value,
        platform: $('#pePlatform').value,
        links: {
          kick: $('#peLinkKick').value, youtube: $('#peLinkYoutube').value,
          twitch: $('#peLinkTwitch').value, instagram: $('#peLinkInstagram').value,
          tiktok: $('#peLinkTiktok').value, x: $('#peLinkX').value,
        },
        gamertags: {
          steam: $('#peTagSteam').value, xbox: $('#peTagXbox').value,
          psn: $('#peTagPsn').value, nintendo: $('#peTagNintendo').value,
          epic: $('#peTagEpic').value, discord: $('#peTagDiscord').value,
        },
        nowPlaying: $('#pePlaying').value, accent: $('#peAccent').value,
        theme: state.themePick || undefined,
        nicknameStyle: $('#peNicknameStyle').value,
        banner: state.bannerUrl, avatar: state.avatarUrl,
      },
    });
    state.me = data.user;
    applyMemberTheme(state.me.theme);
    badgeToasts(data.newBadges);
    renderHeader();
    toast('Profile glowing ✨');
    loadPack();
  } catch (e) { toast(e.message); }
});

/* ---------------- lounge (WebRTC mesh, BETA) ---------------- */
const lounge = { joined: false, stream: null, mode: null, muted: false, cameraOff: false, pcs: new Map(), presence: new Map() };
/* Per-peer WebRTC bookkeeping: who offered, ICE candidates that arrived too
   early, whether an ICE restart was already tried, disconnect grace timer. */
const peerMeta = new Map();
const LOUNGE_ICE = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};
const modeIcon = (m) => (m === 'voice' ? '🎤' : '📹');

/* Who's-around-the-campfire presence chips. */
function renderLoungePresence() {
  const bar = $('#loungePresence');
  if (!bar) return;
  const folks = [];
  if (lounge.joined) folks.push({ name: 'You', self: true, role: state.me ? state.me.role : 'member', mode: lounge.mode });
  for (const p of lounge.presence.values()) folks.push({ name: p.name, self: false, role: p.role, mode: p.mode });
  /* (22) warm empty state while the clearing is quiet */
  const empty = $('#loungeEmpty');
  if (empty) empty.hidden = folks.length > 0;
  if (!folks.length) {
    bar.innerHTML = '<span class="muted">No one is hanging out yet — be the first to light the fire. 🔥</span>';
    return;
  }
  bar.innerHTML = folks.map((p) =>
    '<span class="presence-chip' + (p.self ? ' self' : '') + (p.role === 'founder' ? ' founder' : '') + '"><span class="presence-ava">' +
    esc((p.name || '?').trim().charAt(0).toUpperCase() || '?') + '</span>' + esc(p.name) +
    (p.mode ? ' <span class="presence-mode" title="' + (p.mode === 'voice' ? 'Voice only' : 'Video') + '">' + modeIcon(p.mode) + '</span>' : '') + '</span>').join('');
}

/* Speaking glow: watch a stream's real audio level, light the tile while it's loud. */
const speakingWatchers = new Map();
function watchSpeaking(key, stream, tileEl) {
  try {
    if (!stream || !tileEl || !stream.getAudioTracks || !stream.getAudioTracks().length) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    unwatchSpeaking(key);
    const ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 256;
    src.connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    const iv = setInterval(() => {
      an.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      tileEl.classList.toggle('speaking', sum / data.length > 16);
    }, 180);
    speakingWatchers.set(key, { iv, ctx });
  } catch (e) { /* glow is a garnish — never break the lounge for it */ }
}
function unwatchSpeaking(key) {
  const w = speakingWatchers.get(key);
  if (!w) return;
  clearInterval(w.iv);
  if (w.ctx && w.ctx.close) w.ctx.close().catch(() => {});
  speakingWatchers.delete(key);
}

/* ICE candidates that arrive before the remote description land in a
   per-peer queue instead of being dropped; flushed right after
   setRemoteDescription succeeds. */
async function flushPendingIce(socketId) {
  const pc = lounge.pcs.get(socketId);
  const meta = peerMeta.get(socketId);
  if (!pc || !meta) return;
  const queued = meta.pendingIce.splice(0);
  for (const c of queued) {
    try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (e) { /* stale candidate */ }
  }
}
async function queueIce(socketId, candidate) {
  const pc = lounge.pcs.get(socketId);
  const meta = peerMeta.get(socketId);
  if (!pc || !candidate) return;
  if (pc.remoteDescription && pc.remoteDescription.type) {
    try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (e) { /* late candidate */ }
  } else if (meta) {
    meta.pendingIce.push(candidate);
  }
}
/* One ICE restart attempt per peer: the original offerer re-offers with
   iceRestart; the answerer asks the offerer to do it instead. */
async function restartPeer(socketId) {
  const pc = lounge.pcs.get(socketId);
  const meta = peerMeta.get(socketId);
  if (!pc || !meta || !state.socket) return;
  if (meta.offered) {
    try {
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      state.socket.emit('rtc:offer', { to: socketId, sdp: offer });
    } catch (e) { closePeer(socketId); }
  } else {
    state.socket.emit('rtc:restart-request', { to: socketId });
  }
}

function initLoungeSocket(socket) {
  socket.on('lounge:peers', async (data) => {
    $('#loungeStatus').textContent = data.peers.length ? 'In the lounge: ' + data.peers.map((p) => p.displayName + ' ' + modeIcon(p.mode || 'video')).join(', ') : 'You are the first one here — the pack will follow.';
    lounge.presence.clear();
    for (const p of data.peers) lounge.presence.set(p.socketId, { name: p.displayName, role: p.role, mode: p.mode || 'video' });
    renderLoungePresence();
  });
  socket.on('lounge:peer-joined', async (peer) => {
    lounge.presence.set(peer.socketId, { name: peer.displayName, role: peer.role, mode: peer.mode || 'video' });
    renderLoungePresence();
    if (!lounge.joined) return;
    $('#loungeStatus').textContent = peer.displayName + ' padded in 🐾 ' + modeIcon(peer.mode || 'video');
    const pc = makePeer(peer.socketId, peer.displayName);
    const meta = peerMeta.get(peer.socketId);
    if (meta) meta.offered = true;
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    state.socket.emit('rtc:offer', { to: peer.socketId, sdp: offer });
  });
  socket.on('rtc:offer', async (data) => {
    if (!lounge.joined) return;
    /* Reuse the existing peer connection when one is live — a fresh offer on
       it is a renegotiation / ICE restart, not a new call. */
    let pc = lounge.pcs.get(data.from);
    if (!pc) pc = makePeer(data.from, data.username || 'Packmate');
    const meta = peerMeta.get(data.from);
    if (meta) meta.offered = false;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      await flushPendingIce(data.from);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      state.socket.emit('rtc:answer', { to: data.from, sdp: answer });
    } catch (e) { /* glare / restart race — the next offer settles it */ }
  });
  socket.on('rtc:answer', async (data) => {
    const pc = lounge.pcs.get(data.from);
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      await flushPendingIce(data.from);
    } catch (e) { /* stale answer */ }
  });
  socket.on('rtc:ice', async (data) => {
    if (data.candidate) queueIce(data.from, data.candidate);
  });
  socket.on('rtc:restart-request', async (data) => {
    const pc = lounge.pcs.get(data.from);
    const meta = peerMeta.get(data.from);
    if (!pc || !meta || !meta.offered || meta.restartTried) return;
    meta.restartTried = true;
    restartPeer(data.from);
  });
  socket.on('lounge:peer-left', (data) => {
    lounge.presence.delete(data.socketId);
    renderLoungePresence();
    closePeer(data.socketId);
  });
}
function makePeer(socketId, name) {
  closePeer(socketId);
  const pc = new RTCPeerConnection(LOUNGE_ICE);
  const meta = { offered: false, pendingIce: [], restartTried: false, dcTimer: null };
  peerMeta.set(socketId, meta);
  lounge.pcs.set(socketId, pc);
  if (lounge.stream) lounge.stream.getTracks().forEach((t) => pc.addTrack(t, lounge.stream));
  pc.onicecandidate = (ev) => { if (ev.candidate) state.socket.emit('rtc:ice', { to: socketId, candidate: ev.candidate }); };
  pc.ontrack = (ev) => {
    let tile = $('#tile-' + socketId);
    const peerInfo = lounge.presence.get(socketId);
    const dispName = (peerInfo && peerInfo.name) || name;
    if (!tile) {
      tile = document.createElement('div');
      tile.className = 'video-tile';
      tile.id = 'tile-' + socketId;
      tile.innerHTML = '<video autoplay playsinline></video>' +
        '<div class="video-placeholder">' + avatarHtml({ displayName: dispName }, 'avatar-lg') + '</div>' +
        '<span class="video-mode-badge" hidden>🎤</span>' +
        '<span class="video-name">' + esc(dispName) + '</span>';
      $('#videoGrid').appendChild(tile);
      /* Voice-only peers start in placeholder mode — no black video box. */
      if (peerInfo && peerInfo.mode === 'voice') {
        tile.classList.add('voice-only');
        tile.querySelector('.video-mode-badge').hidden = false;
      }
    }
    const stream = ev.streams[0];
    const videoEl = tile.querySelector('video');
    if (stream && videoEl.srcObject !== stream) videoEl.srcObject = stream;
    /* (23) the Founder's tile carries the gold treatment */
    if (peerInfo && peerInfo.role === 'founder') tile.classList.add('founder');
    const badge = tile.querySelector('.video-mode-badge');
    if (ev.track.kind === 'video') {
      tile.classList.remove('voice-only');
      if (badge) badge.hidden = true;
      /* Camera toggled off remotely reads as a muted/ended video track:
         fall back to the avatar tile until frames flow again. */
      ev.track.onmute = () => { tile.classList.add('voice-only'); if (badge) badge.hidden = false; };
      ev.track.onunmute = () => { tile.classList.remove('voice-only'); if (badge) badge.hidden = true; };
      ev.track.onended = () => { tile.classList.add('voice-only'); if (badge) badge.hidden = false; };
    } else if (ev.track.kind === 'audio') {
      /* Audio arrived and the stream carries no video at all → voice-only. */
      if (stream && stream.getVideoTracks && !stream.getVideoTracks().length) {
        tile.classList.add('voice-only');
        if (badge) badge.hidden = false;
      }
    }
    if (stream && !speakingWatchers.has(socketId)) watchSpeaking(socketId, stream, tile);
  };
  pc.onconnectionstatechange = () => {
    const st = pc.connectionState;
    if (st === 'connected' || st === 'completed') {
      meta.restartTried = false;
      if (meta.dcTimer) { clearTimeout(meta.dcTimer); meta.dcTimer = null; }
    } else if (st === 'disconnected') {
      /* 'disconnected' is often a passing network hiccup — give it ~5s. */
      if (!meta.dcTimer) {
        meta.dcTimer = setTimeout(() => {
          meta.dcTimer = null;
          if (lounge.pcs.get(socketId) === pc &&
              (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')) {
            closePeer(socketId);
          }
        }, 5000);
      }
    } else if (st === 'failed') {
      if (meta.dcTimer) { clearTimeout(meta.dcTimer); meta.dcTimer = null; }
      if (!meta.restartTried) {
        meta.restartTried = true;
        restartPeer(socketId);
      } else {
        closePeer(socketId);
      }
    } else if (st === 'closed') {
      closePeer(socketId);
    }
  };
  return pc;
}
function closePeer(socketId) {
  unwatchSpeaking(socketId);
  const meta = peerMeta.get(socketId);
  if (meta) {
    if (meta.dcTimer) clearTimeout(meta.dcTimer);
    peerMeta.delete(socketId);
  }
  const pc = lounge.pcs.get(socketId);
  if (pc) { try { pc.close(); } catch (e) { /* already closed */ } lounge.pcs.delete(socketId); }
  const tile = $('#tile-' + socketId);
  if (tile) tile.remove();
}
/* Friendly, specific getUserMedia failure messages. */
function gumErrorToast(e, wantVideo) {
  const name = e && e.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return toast('🚫 Permission blocked — tap Allow when your browser asks for the mic/camera. If it never asked, tap the lock / site-settings icon in the address bar, allow mic & camera for this site, then try again.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return toast(wantVideo
      ? '🔍 No camera or mic found on this device. If you have a mic, Join Voice Only will still get you in. 🎤'
      : '🔍 No mic found on this device — plug one in (or unmute it in your system settings) and try again.');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return toast('📵 Your camera/mic is busy in another app or tab right now. Close that, then try joining again.');
  }
  return toast('Camera/mic could not be started — check your browser permissions and try again.');
}

function showLocalPlaceholder() {
  const ph = $('#localPlaceholder');
  ph.innerHTML = avatarHtml(state.me, 'avatar-lg');
  ph.hidden = false;
  $('#localVideo').hidden = true;
  $('#localModeBadge').hidden = false;
  $('#localTile').classList.add('voice-only');
}
function showLocalVideo() {
  $('#localPlaceholder').hidden = true;
  $('#localVideo').hidden = false;
  $('#localModeBadge').hidden = true;
  $('#localTile').classList.remove('voice-only');
}

async function joinLounge(mode) {
  if (!state.me) return toast('Sign in to join the lounge.');
  if (!state.socket) return toast('Connecting… try again in a second.');
  if (lounge.joined) return;
  let stream = null;
  let joinedMode = mode;
  if (mode === 'video') {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    } catch (e1) {
      /* Camera denied / missing / busy must not lock the pack member out:
         fall back to mic-only so they can still hang out. */
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        joinedMode = 'voice';
        toast('📷 Camera didn\'t start — you\'re in voice-only instead. 🎤');
      } catch (e2) {
        return gumErrorToast(e2, true);
      }
    }
  } else {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (e) {
      return gumErrorToast(e, false);
    }
  }
  if (!stream) return;
  lounge.stream = stream;
  lounge.mode = joinedMode;
  lounge.muted = false;
  lounge.cameraOff = false;
  $('#localVideo').srcObject = joinedMode === 'video' ? stream : null;
  $('#localTile').hidden = false;
  $('#localTile').classList.toggle('founder', state.me.role === 'founder'); // (23)
  if (joinedMode === 'video') showLocalVideo(); else showLocalPlaceholder();
  lounge.joined = true;
  $('#loungeJoin').hidden = true;
  $('#loungeJoinVoice').hidden = true;
  $('#loungeLeave').hidden = false;
  const muteBtn = $('#loungeMute');
  muteBtn.hidden = false;
  muteBtn.textContent = '🎤 Mute';
  muteBtn.classList.remove('active-toggle');
  const camBtn = $('#loungeCamera');
  camBtn.hidden = joinedMode !== 'video';
  camBtn.textContent = '📹 Camera Off';
  camBtn.classList.remove('active-toggle');
  state.socket.emit('lounge:join', { mode: joinedMode });
  $('#loungeStatus').textContent = joinedMode === 'video' ? 'You are in the lounge 📹' : 'You are in the lounge — voice only 🎤';
  renderLoungePresence();
  watchSpeaking('local', stream, $('#localTile'));
}
$('#loungeJoin').addEventListener('click', () => joinLounge('video'));
$('#loungeJoinVoice').addEventListener('click', () => joinLounge('voice'));
$('#loungeMute').addEventListener('click', () => {
  if (!lounge.stream) return;
  const track = lounge.stream.getAudioTracks()[0];
  if (!track) return;
  lounge.muted = !lounge.muted;
  track.enabled = !lounge.muted;
  const btn = $('#loungeMute');
  btn.textContent = lounge.muted ? '🔇 Unmute' : '🎤 Mute';
  btn.classList.toggle('active-toggle', lounge.muted);
});
$('#loungeCamera').addEventListener('click', () => {
  if (!lounge.stream) return;
  const track = lounge.stream.getVideoTracks()[0];
  if (!track) return;
  lounge.cameraOff = !lounge.cameraOff;
  track.enabled = !lounge.cameraOff;
  const btn = $('#loungeCamera');
  btn.textContent = lounge.cameraOff ? '📷 Camera On' : '📹 Camera Off';
  btn.classList.toggle('active-toggle', lounge.cameraOff);
  if (lounge.cameraOff) showLocalPlaceholder(); else showLocalVideo();
});
$('#loungeLeave').addEventListener('click', () => {
  lounge.joined = false;
  lounge.mode = null;
  lounge.muted = false;
  lounge.cameraOff = false;
  if (state.socket) state.socket.emit('lounge:leave');
  for (const id of [...lounge.pcs.keys()]) closePeer(id);
  unwatchSpeaking('local');
  $('#localTile').classList.remove('speaking');
  if (lounge.stream) lounge.stream.getTracks().forEach((t) => t.stop());
  lounge.stream = null;
  lounge.presence.clear();
  renderLoungePresence();
  $('#localVideo').srcObject = null;
  $('#localPlaceholder').hidden = true;
  $('#localModeBadge').hidden = true;
  $('#localTile').classList.remove('voice-only');
  $('#localTile').hidden = true;
  $('#loungeJoin').hidden = false;
  $('#loungeJoinVoice').hidden = false;
  $('#loungeLeave').hidden = true;
  $('#loungeMute').hidden = true;
  $('#loungeCamera').hidden = true;
  $('#loungeStatus').textContent = '';
});

/* ---------------- members ---------------- */
function renderOnlineCount(n) {
  const el = $('#onlineCount');
  if (el && typeof n === 'number') el.textContent = '🟢 ' + n + ' online now';
}
async function loadMembers() {
  const data = await api('/api/members');
  renderOnlineCount(data.onlineCount);
  const list = $('#memberList');
  list.innerHTML = '';
  for (const m of data.members) {
    const row = document.createElement('div');
    row.className = 'member-row';
    /* (15) online dot + (19) pack member since */
    row.innerHTML = '<span><span class="online-dot' + (m.online ? '' : ' off') + '" title="' + (m.online ? 'Online now' : 'Offline') + '"></span>' +
      authorHtml(m) + (m.pet ? ' <span class="member-pet' + auraClass(m.pet.aura) + '" title="' + esc(m.pet.name) + ' · Lv ' + m.pet.level + (m.pet.evolution ? ' · ' + esc(m.pet.evolution.title) : '') + '">' + m.pet.emoji + (m.pet.evolution && m.pet.evolution.tier >= 2 ? m.pet.evolution.flair : '') + '</span>' : '') +
      (m.statusLine ? ' <span class="muted">— ' + esc(m.statusLine) + '</span>' : '') +
      (m.createdAt ? ' <span class="member-since">· since ' + new Date(m.createdAt).toLocaleDateString([], { month: 'short', year: 'numeric' }) + '</span>' : '') + '</span>';
    const btn = document.createElement('button');
    btn.className = 'btn ghost small';
    btn.textContent = 'Profile';
    btn.onclick = () => showProfile(m.id);
    row.appendChild(btn);
    list.appendChild(row);
  }
}
async function showProfile(userId) {
  try {
    const data = await api('/api/users/' + userId);
    const u = data.user;
    $('#profileCard').hidden = false;
    $('#profileName').innerHTML = authorHtml(u);
    const s = u.stats || {};
    $('#profileBody').innerHTML =
      bannerHtml(u) +
      '<div class="profile-head">' + avatarHtml(u, 'avatar-lg') +
      '<div class="profile-head-text"><p class="muted">' + esc(u.statusLine || '') + '</p>' +
      (u.pronouns ? '<p class="muted profile-pronouns">' + esc(u.pronouns) + '</p>' : '') + '</div></div>' +
      (u.bio ? '<p class="profile-bio">' + esc(u.bio) + '</p>' : '') +
      profileDetailsHtml(u) +
      socialLinksHtml(u) +
      gamertagsHtml(u) +
      (u.nowPlaying ? '<p class="now-playing-big">🎮 Now playing: ' + esc(u.nowPlaying) + '</p>' : '') +
      (u.nickname ? '<p class="muted">🏷️ Pack nickname: <b class="nickname">"' + esc(u.nickname) + '"</b>' + (u.nicknameEquipped ? '' : ' (not equipped)') + '</p>' : '') +
      (u.clan ? '<p>🏰 Clan House: <b style="color:' + esc(u.clan.color) + '">' + esc(u.clan.emoji) + ' ' + esc(u.clan.name) + '</b></p>' : '') +
      (u.pet ? '<p>🐾 Companion: <span class="pet-aura-wrap' + auraClass(u.pet.aura) + '">' + u.pet.emoji + '</span> <b>' + esc(u.pet.name) + '</b> · Lv ' + u.pet.level + (u.pet.evolution ? ' · ' + u.pet.evolution.flair + ' ' + esc(u.pet.evolution.evolvedName || u.pet.evolution.title) : '') + '</p>' : '') +
      (u.createdAt ? '<p class="member-since">🐺 Pack member since ' + new Date(u.createdAt).toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</p>' : '') +
      '<p>Posts: ' + (s.posts || 0) + ' · Comments: ' + (s.comments || 0) + ' · Chat: ' + (s.chats || 0) + ' · Gifts sent: ' + (s.giftsSent || 0) + '</p>' +
      '<p>🌟 Kudos received: <b>' + (u.kudosReceived || 0) + '</b> · Kudos given: ' + (s.kudosGiven || 0) + '</p>' +
      '<div class="badge-case">' + state.badgesMeta.filter((b) => u.badges.includes(b.id)).map((b) => '<div class="badge-item"><span class="b-icon">' + b.icon + '</span>' + esc(b.name) + '</div>').join('') + '</div>' +
      (state.me && state.me.id !== u.id ? '<div class="post-actions">' +
        '<button class="btn primary small" id="dmBtn">✉️ Message</button>' +
        '<button class="btn gold small" id="kudosBtn">🌟 Kudos (' + (state.me.kudosLeft != null ? state.me.kudosLeft : 3) + ' left)</button>' +
        state.gifts.map((g) => '<button class="gift-btn" data-direct-gift="' + g.emoji + '" data-user="' + u.id + '">' + g.emoji + ' ' + g.price + '🪙</button>').join('') +
        '<button class="btn ghost small" id="blockBtn">🚫 Block</button></div>' : '');
    bindGamertagCopy($('#profileBody'));
    $$('#profileBody [data-direct-gift]').forEach((b) => b.onclick = async () => {
      try {
        const d = await api('/api/gifts', { method: 'POST', body: { gift: b.dataset.directGift, toUserId: b.dataset.user } });
        setCoins(d.myCoins);
        badgeToasts(d.newBadges);
        toast('Gift sent! 🎁');
      } catch (e) { toast(e.message); }
    });
    const dmBtn = $('#dmBtn');
    if (dmBtn) dmBtn.onclick = () => {
      $('#profileCard').hidden = true;
      document.querySelector('[data-nav="messages"]').click();
      openDmThread(u.id);
    };
    const kudosBtn = $('#kudosBtn');
    if (kudosBtn) kudosBtn.onclick = async () => {
      try {
        const d = await api('/api/users/' + u.id + '/kudos', { method: 'POST' });
        if (state.me) state.me.kudosLeft = d.kudosLeft;
        badgeToasts(d.newBadges);
        toast('🌟 Kudos sent! ' + u.displayName + ' now has ' + d.kudosReceived + '.');
        showProfile(u.id);
      } catch (e) { toast(e.message); }
    };
    const blockBtn = $('#blockBtn');
    if (blockBtn) blockBtn.onclick = async () => {
      try { await api('/api/blocks', { method: 'POST', body: { userId: u.id } }); toast('Blocked — their posts and chat are hidden for you.'); loadFeed(); } catch (e) { toast(e.message); }
    };
  } catch (e) { toast(e.message); }
}

/* ---------------- pack companions (pets) ---------------- */
const PET_ACTIONS = [
  { action: 'feed', label: '🍖 Feed' },
  { action: 'play', label: '🎾 Play' },
  { action: 'pet', label: '🤲 Pet' },
];
function fmtCooldown(ms) {
  if (!ms || ms <= 0) return '';
  const mins = Math.ceil(ms / 60000);
  if (mins < 60) return mins + 'm';
  const h = Math.floor(mins / 60), m = mins % 60;
  return m ? h + 'h ' + m + 'm' : h + 'h';
}
function rarityChip(rarity) {
  return '<span class="rarity-chip rarity-' + esc(rarity) + '">' + esc(rarity) + '</span>';
}
async function loadPets() {
  const main = $('#petMain');
  const board = $('#petBoard');
  if (!state.me) {
    main.innerHTML = '<p class="muted">Sign in to adopt a companion. 🐾</p>';
    board.innerHTML = '<p class="muted">Sign in to see the pack\'s companions.</p>';
    $('#duelMain').innerHTML = '<p class="muted">Sign in to enter the arena. ⚔️</p>';
    return;
  }
  loadDuels();
  try {
    const data = await api('/api/pets/catalog');
    renderPetMain(data);
  } catch (e) { toast(e.message); }
  try {
    const lb = await api('/api/pets/leaderboard');
    renderPetBoard(lb.top || []);
  } catch (e) { /* the board is a bonus; the pet card matters more */ }
}
function renderPetBoard(top) {
  const board = $('#petBoard');
  if (!top.length) {
    board.innerHTML = '<p class="muted">No companions yet — yours could be the first legend. 🏆</p>';
    return;
  }
  board.innerHTML = top.map((r, i) =>
    '<div class="pet-board-row"><span class="pet-board-rank">' + (i + 1) + '.</span> ' +
    '<span class="pet-board-emoji' + auraClass(r.aura) + '">' + r.emoji + '</span> <b>' + esc(r.petName) + '</b> ' +
    '<span class="muted">with ' + esc(r.displayName) + ' (@' + esc(r.username) + ')</span>' +
    '<span class="pet-board-lv">Lv ' + r.level + ' · ' + r.xp + ' XP</span></div>'
  ).join('');
}
function renderPetMain(data) {
  const main = $('#petMain');
  const mine = data.mine;
  if (!mine) {
    main.innerHTML =
      '<p>Every wolf needs a sidekick. Name your companion, then pick a species:</p>' +
      '<div class="composer-row"><input type="text" id="petNameInput" maxlength="20" placeholder="Companion name (optional — defaults to the species)"></div>' +
      '<div class="pet-grid">' + data.pets.map((p) =>
        '<div class="pet-card">' +
        '<div class="pet-emoji">' + p.emoji + '</div>' +
        '<div class="pet-name">' + esc(p.name) + '</div>' +
        rarityChip(p.rarity) +
        '<p class="pet-blurb muted">' + esc(p.blurb) + '</p>' +
        '<button class="btn primary small" data-adopt="' + esc(p.id) + '">Adopt</button>' +
        '</div>').join('') + '</div>';
    $$('#petMain [data-adopt]').forEach((b) => b.onclick = async () => {
      const name = ($('#petNameInput').value || '').trim();
      try {
        const d = await api('/api/pets/adopt', { method: 'POST', body: { typeId: b.dataset.adopt, name } });
        if (state.me) state.me.pet = { typeId: d.pet.typeId, name: d.pet.name, emoji: d.pet.emoji, level: d.pet.level };
        badgeToasts(d.newBadges);
        toast(d.pet.emoji + ' ' + d.pet.name + ' joined your den!');
        loadPets();
      } catch (e) { toast(e.message); }
    });
    return;
  }
  const pct = Math.round(Math.max(0, Math.min(1, mine.progress || 0)) * 100);
  main.innerHTML =
    '<div class="my-pet">' +
    '<div class="my-pet-emoji' + auraClass(mine.aura) + '">' + mine.emoji + '</div>' +
    '<div class="my-pet-info">' +
    '<div class="my-pet-name"><b>' + esc(mine.name) + '</b> ' + rarityChip(mine.rarity) + '</div>' +
    '<p class="muted">' + esc(mine.species) + ' · Level ' + mine.level + ' · Mood: ' + esc(mine.mood) + '</p>' +
    (mine.evolution
      ? '<p class="pet-evolution">' + mine.evolution.flair + ' <b>' +
        esc(mine.evolution.evolvedName || mine.evolution.title) + '</b>' +
        (mine.evolution.evolvedName ? ' <span class="muted">(evolved ' + esc(mine.species) + ')</span>' : '') +
        (mine.evolution.nextAt
          ? ' <span class="muted">· evolves to ' + esc(mine.evolution.nextTitle) + ' at Lv ' + mine.evolution.nextAt + '</span>'
          : ' <span class="muted">· final form 👑</span>') + '</p>'
      : '') +
    '<div class="rank-progress"><div class="rank-progress-fill" style="width:' + pct + '%"></div></div>' +
    '<p class="muted">' + mine.xp + ' XP · ' + (mine.nextLevelXp - mine.xp) + ' XP to level ' + (mine.level + 1) + '</p>' +
    '<div class="post-actions">' + PET_ACTIONS.map((a) => {
      const left = mine.cooldowns ? mine.cooldowns[a.action] : 0;
      const cd = fmtCooldown(left);
      return '<button class="btn ghost small" data-interact="' + a.action + '"' + (cd ? ' disabled' : '') + '>' +
        a.label + (cd ? ' (' + cd + ')' : '') + '</button>';
    }).join('') +
    '<button class="btn ghost small" id="petReleaseBtn">Release</button></div>' +
    '<p class="muted">Your companion also gains XP while you hang out: +3 per post, +1 per chat message (chat capped daily).</p>' +
    '</div></div>';
  $$('#petMain [data-interact]').forEach((b) => b.onclick = async () => {
    try {
      const d = await api('/api/pets/interact', { method: 'POST', body: { action: b.dataset.interact } });
      if (state.me && state.me.pet) state.me.pet.level = d.pet.level;
      badgeToasts(d.newBadges);
      toast(d.pet.emoji + ' +' + d.gained + ' XP — ' + d.pet.name + ' is ' + d.pet.mood + ' (Lv ' + d.pet.level + ')');
      loadPets();
    } catch (e) { toast(e.message); }
  });
  const rel = $('#petReleaseBtn');
  if (rel) rel.onclick = async () => {
    if (!confirm('Release ' + mine.name + ' back to the forest? You can adopt a new companion after.')) return;
    try {
      await api('/api/pets/release', { method: 'POST', body: {} });
      if (state.me) state.me.pet = null;
      toast(mine.emoji + ' ' + mine.name + ' trots back into the trees. 🌲');
      loadPets();
    } catch (e) { toast(e.message); }
  };
}


/* ---------------- Companion Duels ---------------- */
async function loadDuels() {
  const main = $('#duelMain');
  if (!main || !state.me) return;
  try {
    const data = await api('/api/duels');
    renderDuels(data);
  } catch (e) {
    main.innerHTML = '<p class="muted">The arena is quiet right now — try again in a moment.</p>';
  }
}
function renderDuels(data) {
  const main = $('#duelMain');
  const hist = $('#duelHistory');
  if (!data.myPet) {
    main.innerHTML = '<p class="muted">Adopt a companion above first — then bring them to the arena. 🐾</p>';
  } else if (!data.opponents.length) {
    main.innerHTML = '<p class="muted">No other companions in the den yet. When a packmate adopts one, the arena opens. ⚔️</p>';
  } else {
    const cd = fmtCooldown(data.cooldownMs);
    const status = cd
      ? '⏳ Your companion is resting — next duel in ' + cd + '.'
      : data.duelsLeftToday <= 0
        ? '🌙 Daily duel cap reached — the arena reopens tomorrow.'
        : '⚔️ Ready to duel — ' + data.duelsLeftToday + ' left today · your power ' + data.myPower +
          ' · record ' + data.record.won + 'W / ' + (data.record.played - data.record.won) + 'L';
    main.innerHTML = '<p class="muted">' + esc(status) + '</p>' +
      '<div class="duel-opponents">' + data.opponents.map((o) =>
        '<div class="duel-card">' +
        '<div class="duel-pet' + auraClass(o.pet.aura) + '">' + o.pet.emoji + '</div>' +
        '<div class="duel-name">' + esc(o.pet.name) + ' ' + rarityChip(o.pet.rarity) + '</div>' +
        '<p class="muted">Lv ' + o.pet.level + ' ' + esc(o.pet.species) + ' with ' +
        esc(o.user.displayName) + ' (@' + esc(o.user.username) + ')</p>' +
        '<p>Power <b>' + o.power + '</b> · your win chance <span class="duel-odds">' + o.winChance + '%</span></p>' +
        '<div class="duel-wager-row">' +
        '<input type="number" min="' + data.minWager + '" max="' + data.maxWager + '" value="10" data-wager="' + esc(o.user.id) + '" aria-label="Wager in Howl Coins">' +
        '<button class="btn primary small" data-duel="' + esc(o.user.id) + '"' +
        ((cd || data.duelsLeftToday <= 0) ? ' disabled' : '') + '>⚔️ Duel</button>' +
        '</div></div>').join('') + '</div>';
    $$('#duelMain [data-duel]').forEach((b) => b.onclick = async () => {
      const input = document.querySelector('[data-wager="' + b.dataset.duel + '"]');
      const wager = parseInt(input && input.value, 10);
      b.disabled = true;
      try {
        const d = await api('/api/duels/challenge', {
          method: 'POST', body: { opponentId: b.dataset.duel, wager },
        });
        setCoins(d.coins);
        badgeToasts(d.newBadges);
        const mine = d.myPet, theirs = d.opponent.pet;
        $('#duelResult').innerHTML =
          '<div class="duel-result' + (d.win ? ' win' : '') + '">' +
          '<div class="duel-vs"><span class="pet-aura-wrap' + auraClass(mine.aura) + '">' + mine.emoji + '</span> ⚔️ <span class="pet-aura-wrap' + auraClass(theirs.aura) + '">' + theirs.emoji + '</span></div>' +
          '<p><b>' + esc(mine.name) + '</b> vs <b>' + esc(theirs.name) + '</b> (' +
          esc(d.opponent.user.displayName) + ') — your odds were ' + d.chance + '%</p>' +
          '<p>' + (d.win
            ? '🏆 <b>' + esc(mine.name) + ' wins!</b> The house returns ' + d.payout + ' 🪙 on your ' + d.wager + ' wager.'
            : '💀 <b>' + esc(theirs.name) + ' holds the den.</b> Your ' + d.wager + ' 🪙 stays with the house — good sport, +' + '3 XP.') +
          '</p></div>';
        toast(d.win ? '⚔️ Duel won! +' + (d.payout - d.wager) + ' Howl Coins profit.' : '⚔️ Duel lost — your companion fought bravely.');
        loadDuels();
        loadPetsBoardOnly();
      } catch (e) {
        b.disabled = false;
        toast(e.message);
      }
    });
  }
  if (hist) {
    hist.innerHTML = data.history && data.history.length
      ? '<h4>Recent duels</h4>' + data.history.map((h) =>
        '<div class="duel-history-row"><span>' +
        (h.mine
          ? (h.win ? '🏆 You beat ' : '💀 You lost to ') + esc(h.opponent ? h.opponent.displayName : 'a packmate')
          : (h.win ? '💀 ' : '🏆 ') + esc(h.opponent ? h.opponent.displayName : 'A packmate') +
            (h.win ? ' beat your companion' : ' lost to your companion')) +
        '</span><span class="muted">' + h.wager + ' 🪙 wager</span></div>').join('')
      : '';
  }
}
async function loadPetsBoardOnly() {
  try {
    const lb = await api('/api/pets/leaderboard');
    renderPetBoard(lb.top || []);
  } catch (e) { /* board refresh is a bonus */ }
}

/* ---------------- console ---------------- */
function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
async function loadConsole() {
  if (!state.me) return;
  const isFounder = state.me.role === 'founder';
  $('#settingsCard').hidden = !isFounder;
  $('#channelAdminCard').hidden = !isFounder;
  $('#secLogCard').hidden = !isFounder;
  $('#guardianCard').hidden = !isFounder;
  if (isFounder) {
    loadGuardian();
    try {
      const data = await api('/api/admin/settings');
      const s = data.settings;
      $('#setSiteName').value = s.siteName;
      $('#setAnnouncement').value = s.announcement || '';
      $('#setSignupsOpen').checked = !!s.signupsOpen;
      $('#setProfanity').checked = !!s.profanityMask;
      $('#setLiveManual').checked = !!s.liveManual;
      $('#setLiveTitle').value = s.liveTitle || '';
      renderEventAdmin();
      loadEmoteAdmin();
      $('#setGnLabel').value = s.gameNight ? s.gameNight.label : '';
      $('#setGnAt').value = s.gameNight ? toLocalInput(s.gameNight.at) : '';
      $('#setSodTitle').value = s.songOfDay ? s.songOfDay.title : '';
      $('#setSodUrl').value = s.songOfDay ? 'https://www.youtube.com/watch?v=' + s.songOfDay.youtubeId : '';
    } catch (e) { toast(e.message); }
    renderChannelAdmin();
    try {
      const users = await api('/api/admin/users');
      const box = $('#adminUserList');
      box.innerHTML = '';
      for (const u of users.users) {
        const row = document.createElement('div');
        row.className = 'admin-row';
        row.innerHTML = '<span>' + authorHtml(u) + (u.banned ? ' <b style="color:#ff5f7a">BANNED</b>' : '') + ' <span class="muted">🪙' + u.coins + ' · ' + u.points + ' pts</span></span>';
        if (u.role !== 'founder') {
          const roleBtn = document.createElement('button');
          roleBtn.className = 'btn ghost small';
          roleBtn.textContent = u.role === 'moderator' ? 'Demote to member' : 'Make moderator';
          roleBtn.onclick = async () => {
            try { await api('/api/admin/users/' + u.id + '/role', { method: 'PATCH', body: { role: u.role === 'moderator' ? 'member' : 'moderator' } }); loadConsole(); } catch (e) { toast(e.message); }
          };
          const banBtn = document.createElement('button');
          banBtn.className = 'btn ghost small';
          banBtn.textContent = u.banned ? 'Unban' : 'Ban';
          banBtn.onclick = async () => {
            try { await api('/api/admin/users/' + u.id + '/ban', { method: 'PATCH', body: { banned: !u.banned } }); loadConsole(); } catch (e) { toast(e.message); }
          };
          const wrap = document.createElement('span');
          wrap.append(roleBtn, banBtn);
          if (u.role !== 'bot') {
            const nickBtn = document.createElement('button');
            nickBtn.className = 'btn ghost small';
            nickBtn.textContent = '✨ Pretty nickname';
            nickBtn.title = 'Gift this member a new, prettier pack nickname (auto-equipped)';
            nickBtn.onclick = async () => {
              try {
                const r = await api('/api/admin/users/' + u.id + '/nickname', { method: 'PATCH', body: { pretty: true } });
                toast('✨ ' + u.username + ' is now "' + r.nickname + '"');
                loadConsole();
              } catch (e) { toast(e.message); }
            };
            wrap.append(nickBtn);
          }
          row.appendChild(wrap);
        }
        box.appendChild(row);
      }
    } catch (e) { toast(e.message); }
    try {
      const log = await api('/api/admin/security-log');
      $('#secLog').innerHTML = log.log.map((e) => '<div class="tiny muted">' + esc(e.at) + ' — <b>' + esc(e.event) + '</b> ' + esc(e.detail) + '</div>').join('') || '<p class="muted">No events yet.</p>';
    } catch (e) { /* founder only */ }
  }
  try {
    const data = await api('/api/admin/reports');
    const box = $('#reportList');
    box.innerHTML = data.reports.length ? '' : '<p class="muted">No reports. The pack is behaving. 🐺</p>';
    for (const r of data.reports) {
      const row = document.createElement('div');
      row.className = 'report-row';
      row.innerHTML = '<span>🚩 <b>' + esc(r.targetType) + '</b> · ' + esc(r.reason || '(no reason)') + ' <span class="muted">by ' + esc(r.reporter ? r.reporter.displayName : '?') + ' · ' + esc(r.status) + '</span></span>';
      if (r.status === 'open') {
        const wrap = document.createElement('span');
        const del = document.createElement('button');
        del.className = 'btn ghost small'; del.textContent = 'Delete content';
        del.onclick = async () => { try { await api('/api/admin/reports/' + r.id + '/delete-content', { method: 'POST' }); loadConsole(); loadFeed(); } catch (e) { toast(e.message); } };
        const dis = document.createElement('button');
        dis.className = 'btn ghost small'; dis.textContent = 'Dismiss';
        dis.onclick = async () => { try { await api('/api/admin/reports/' + r.id + '/dismiss', { method: 'POST' }); loadConsole(); } catch (e) { toast(e.message); } };
        wrap.append(del, dis);
        row.appendChild(wrap);
      }
      box.appendChild(row);
    }
  } catch (e) { /* mods+ only */ }
  loadModQueue();
}
function renderChannelAdmin() {
  const box = $('#channelAdminList');
  box.innerHTML = '';
  // Re-bootstrap: the founder sees every channel here, including hidden ones.
  fetch('/api/bootstrap', { credentials: 'same-origin' }).then((r) => r.json()).then((data) => {
    for (const c of data.channels) {
      const row = document.createElement('div');
      row.className = 'admin-row';
      row.innerHTML = '<span>' + esc(c.emoji) + ' <b>' + esc(c.name) + '</b>' + (c.hidden ? ' <span class="muted">(hidden)</span>' : '') + (c.gate === '21+' ? ' <span class="muted">(21+)</span>' : '') + '</span>';
      const wrap = document.createElement('span');
      const gate = document.createElement('button');
      gate.className = 'btn ghost small'; gate.textContent = c.gate === '21+' ? 'Remove 21+ gate' : 'Make 21+';
      gate.onclick = async () => {
        try { await api('/api/admin/channels/' + c.id, { method: 'PATCH', body: { gate: c.gate === '21+' ? null : '21+' } }); refreshChannels(); renderChannelAdmin(); } catch (e) { toast(e.message); }
      };
      wrap.appendChild(gate);
      const rename = document.createElement('button');
      rename.className = 'btn ghost small'; rename.textContent = 'Rename';
      rename.onclick = async () => {
        const name = prompt('New name for this channel:', c.name);
        if (!name) return;
        try { await api('/api/admin/channels/' + c.id, { method: 'PATCH', body: { name } }); refreshChannels(); renderChannelAdmin(); } catch (e) { toast(e.message); }
      };
      const hide = document.createElement('button');
      hide.className = 'btn ghost small'; hide.textContent = c.hidden ? 'Unhide' : 'Hide';
      hide.onclick = async () => {
        try { await api('/api/admin/channels/' + c.id, { method: 'PATCH', body: { hidden: !c.hidden } }); refreshChannels(); renderChannelAdmin(); } catch (e) { toast(e.message); }
      };
      const del = document.createElement('button');
      del.className = 'btn ghost small'; del.textContent = 'Delete';
      del.onclick = async () => {
        if (!confirm('Delete channel "' + c.name + '" and all its posts?')) return;
        try { await api('/api/admin/channels/' + c.id, { method: 'DELETE' }); refreshChannels(); renderChannelAdmin(); } catch (e) { toast(e.message); }
      };
      wrap.append(rename, hide, del);
      row.appendChild(wrap);
      box.appendChild(row);
    }
  });
}
async function refreshChannels() {
  const data = await api('/api/bootstrap');
  state.channels = data.channels;
  if (!state.channels.some((c) => c.id === state.currentChannel)) {
    state.currentChannel = state.channels.length ? state.channels[0].id : null;
  }
  renderChannels();
  if (state.currentChannel) loadFeed();
}
$('#chanCreate').addEventListener('click', async () => {
  try {
    await api('/api/admin/channels', { method: 'POST', body: { name: $('#newChanName').value, emoji: $('#newChanEmoji').value, topic: $('#newChanTopic').value } });
    $('#newChanName').value = ''; $('#newChanEmoji').value = ''; $('#newChanTopic').value = '';
    refreshChannels(); renderChannelAdmin();
    toast('Channel created 📺');
  } catch (e) { toast(e.message); }
});
$('#settingsSave').addEventListener('click', async () => {
  const gnAt = $('#setGnAt').value;
  const sodUrl = $('#setSodUrl').value.trim();
  const body = {
    siteName: $('#setSiteName').value,
    announcement: $('#setAnnouncement').value,
    signupsOpen: $('#setSignupsOpen').checked,
    profanityMask: $('#setProfanity').checked,
    liveManual: $('#setLiveManual').checked,
    liveTitle: $('#setLiveTitle').value,
    gameNight: gnAt ? { label: $('#setGnLabel').value, at: new Date(gnAt).toISOString() } : null,
    songOfDay: sodUrl ? { title: $('#setSodTitle').value, youtube: sodUrl } : null,
  };
  try {
    const data = await api('/api/admin/settings', { method: 'PATCH', body });
    state.settings = { ...state.settings, ...data.settings };
    applySettings();
    const bootData = await api('/api/bootstrap');
    state.live = bootData.live;
    applyLive();
    toast('Settings saved 👑');
  } catch (e) { toast(e.message); }
});
$('#liveCheckBtn').addEventListener('click', async () => {
  try {
    const data = await api('/api/admin/live-check', { method: 'POST' });
    state.live = data.live;
    applyLive();
    $('#liveStatus').textContent = data.live.checkedAt
      ? 'Last check: ' + new Date(data.live.checkedAt).toLocaleTimeString() + ' — ' +
        (data.live.ok ? (data.live.isLive ? 'Kick says LIVE 🔴' : 'Kick reachable, not live') : 'Kick API did not answer (manual toggle still works)')
      : 'No check yet.';
  } catch (e) { toast(e.message); }
});

/* Console: events admin */
async function renderEventAdmin() {
  const box = $('#eventAdminList');
  try {
    const data = await api('/api/events');
    box.innerHTML = data.events.length ? '' : '<p class="muted">No events yet.</p>';
    for (const e of data.events) {
      const row = document.createElement('div');
      row.className = 'admin-row';
      row.innerHTML = '<span><b>' + esc(e.title) + '</b> <span class="muted">' + esc(e.kind) + ' · ' +
        fmtLocal(e.at) + ' · ' + e.going + ' going</span></span>';
      const del = document.createElement('button');
      del.className = 'btn ghost small';
      del.textContent = 'Delete';
      del.onclick = async () => { try { await api('/api/events/' + e.id, { method: 'DELETE' }); renderEventAdmin(); } catch (err) { toast(err.message); } };
      row.appendChild(del);
      box.appendChild(row);
    }
  } catch (e) { /* founder only */ }
}
$('#evCreate').addEventListener('click', async () => {
  const at = $('#evAt').value;
  if (!at) return toast('Pick a date and time.');
  try {
    await api('/api/events', {
      method: 'POST',
      body: { title: $('#evTitle').value, kind: $('#evKind').value, at: new Date(at).toISOString(), description: $('#evDesc').value },
    });
    $('#evTitle').value = ''; $('#evDesc').value = ''; $('#evAt').value = '';
    toast('Event created 📅');
    renderEventAdmin();
  } catch (e) { toast(e.message); }
});

/* Console: emote approval queue */
async function loadEmoteAdmin() {
  const box = $('#emoteAdminList');
  try {
    const data = await api('/api/admin/emotes');
    const pending = (data.emotes || []).filter((e) => e.status === 'pending');
    box.innerHTML = pending.length ? '' : '<p class="muted">No emotes waiting. 😴</p>';
    for (const e of pending) {
      const row = document.createElement('div');
      row.className = 'admin-row';
      row.innerHTML = '<span><img class="emote-img" src="' + esc(e.image) + '" alt=""> <b>:' + esc(e.name) + ':</b> <span class="muted">by ' + esc(e.submitter ? e.submitter.displayName : '?') + '</span></span>';
      const wrap = document.createElement('span');
      const ok = document.createElement('button');
      ok.className = 'btn gold small'; ok.textContent = 'Approve';
      ok.onclick = async () => {
        try {
          await api('/api/admin/emotes/' + e.id + '/approve', { method: 'POST' });
          const bootData = await api('/api/bootstrap');
          state.emotes = bootData.emotes || [];
          renderEmoteBar();
          loadEmoteAdmin();
          toast('Emote approved 😀');
        } catch (err) { toast(err.message); }
      };
      const no = document.createElement('button');
      no.className = 'btn ghost small'; no.textContent = 'Reject';
      no.onclick = async () => { try { await api('/api/emotes/' + e.id, { method: 'DELETE' }); loadEmoteAdmin(); } catch (err) { toast(err.message); } };
      wrap.append(ok, no);
      row.appendChild(wrap);
      box.appendChild(row);
    }
  } catch (e) { /* staff only */ }
}
/* Console: Pack Guardian (AI Mod) — settings (Founder) + unified mod queue (staff) */
async function loadGuardian() {
  try {
    const data = await api('/api/admin/automod');
    const s = data.automod;
    $('#guardianWordCount').textContent = data.wordlistSize;
    $('#amEnabled').checked = !!s.enabled;
    $('#amMode').value = s.mode;
    $('#amProfanity').checked = !!s.profanity;
    $('#amLinkGuard').checked = !!s.linkGuard;
    $('#amFloodGuard').checked = !!s.floodGuard;
    $('#amAutoEmotes').checked = !!s.autoApproveEmotes;
    const wb = $('#amWelcomeBot'); if (wb) wb.checked = s.welcomeBot !== false;
    const mb = $('#amMottoBot'); if (mb) mb.checked = s.mottoBot !== false;
    const rb = $('#amReleasesBot'); if (rb) rb.checked = s.releasesBot !== false;
    const wqb = $('#amWeeklyQuestBot'); if (wqb) wqb.checked = s.weeklyQuestBot !== false;
    for (const [id, key] of [['#amDailyTriviaBot', 'dailyTriviaBot'], ['#amHowlBot', 'howlBot'],
      ['#amSpotlightBot', 'spotlightBot'], ['#amRecapBot', 'recapBot'],
      ['#amAnniversaryBot', 'anniversaryBot'], ['#amClipWeekBot', 'clipWeekBot'],
      ['#amBloodMoonBot', 'bloodMoonBot'], ['#amLotteryBot', 'lotteryBot'],
      ['#amBossBot', 'bossBot'], ['#amTreasureBot', 'treasureBot'],
      ['#amAuctionBot', 'auctionBot'], ['#amQuoteBot', 'quoteBot'],
      ['#amGamingHistoryBot', 'gamingHistoryBot'], ['#amWeatherBot', 'weatherBot'],
      ['#amWelcomeQuests', 'welcomeQuests'], ['#amInactiveNudgeBot', 'inactiveNudgeBot'],
      ['#amWeeklyPollBot', 'weeklyPollBot'], ['#amNewYearBot', 'newYearBot'],
      ['#amTalentShowBot', 'talentShowBot'], ['#amHypeBot', 'hypeBot'],
      ['#amLuckyHowlBot', 'luckyHowlBot'], ['#amFounderMessageBot', 'founderMessageBot']]) {
      const el = $(id); if (el) el.checked = s[key] !== false;
    }
    const act = $('#botActivity');
    if (act && data.botStats) {
      act.textContent = '🤖 Bot activity: ' + (data.botStats.welcomes || 0) + ' welcomes sent · ' +
        (data.botStats.mottoPosts || 0) + ' motto posts · ' +
        (data.botStats.weeklyQuestPosts || 0) + ' weekly quests pinned · ' +
        (data.botStats.triviaPosts || 0) + ' daily trivia · ' +
        (data.botStats.howlPosts || 0) + ' howls of the day · ' +
        (data.botStats.spotlightPosts || 0) + ' spotlights · ' +
        (data.botStats.recapPosts || 0) + ' recaps · ' +
        (data.botStats.clipCrowns || 0) + ' clips crowned · ' +
        (data.botStats.bloodMoonPosts || 0) + ' blood moons · ' +
        (data.botStats.quotePosts || 0) + ' quotes · ' +
        (data.botStats.historyPosts || 0) + ' gaming-history posts · ' +
        (data.botStats.weatherPosts || 0) + ' weather howls · ' +
        (data.botStats.inactiveNudges || 0) + ' inactive nudges · ' +
        (data.botStats.welcomeChainsCompleted || 0) + ' welcome chains completed · ' +
        (data.botStats.pollPosts || 0) + ' weekly polls announced · ' +
        (data.botStats.talentPosts || 0) + ' talent shows · ' +
        (data.botStats.founderMsgPosts || 0) + ' founder messages · ' +
        (data.botStats.luckyPosts || 0) + ' lucky hours · ' +
        (data.botStats.hypePosts || 0) + ' hype howls';
    }
  } catch (e) { /* founder only */ }
}
$('#guardianSave').addEventListener('click', async () => {
  try {
    await api('/api/admin/automod', {
      method: 'PUT',
      body: {
        enabled: $('#amEnabled').checked,
        mode: $('#amMode').value,
        profanity: $('#amProfanity').checked,
        linkGuard: $('#amLinkGuard').checked,
        floodGuard: $('#amFloodGuard').checked,
        autoApproveEmotes: $('#amAutoEmotes').checked,
        welcomeBot: $('#amWelcomeBot') ? $('#amWelcomeBot').checked : true,
        mottoBot: $('#amMottoBot') ? $('#amMottoBot').checked : true,
        releasesBot: $('#amReleasesBot') ? $('#amReleasesBot').checked : true,
        weeklyQuestBot: $('#amWeeklyQuestBot') ? $('#amWeeklyQuestBot').checked : true,
        dailyTriviaBot: $('#amDailyTriviaBot') ? $('#amDailyTriviaBot').checked : true,
        howlBot: $('#amHowlBot') ? $('#amHowlBot').checked : true,
        spotlightBot: $('#amSpotlightBot') ? $('#amSpotlightBot').checked : true,
        recapBot: $('#amRecapBot') ? $('#amRecapBot').checked : true,
        anniversaryBot: $('#amAnniversaryBot') ? $('#amAnniversaryBot').checked : true,
        clipWeekBot: $('#amClipWeekBot') ? $('#amClipWeekBot').checked : true,
        bloodMoonBot: $('#amBloodMoonBot') ? $('#amBloodMoonBot').checked : true,
        lotteryBot: $('#amLotteryBot') ? $('#amLotteryBot').checked : true,
        bossBot: $('#amBossBot') ? $('#amBossBot').checked : true,
        treasureBot: $('#amTreasureBot') ? $('#amTreasureBot').checked : true,
        auctionBot: $('#amAuctionBot') ? $('#amAuctionBot').checked : true,
        quoteBot: $('#amQuoteBot') ? $('#amQuoteBot').checked : true,
        gamingHistoryBot: $('#amGamingHistoryBot') ? $('#amGamingHistoryBot').checked : true,
        weatherBot: $('#amWeatherBot') ? $('#amWeatherBot').checked : true,
        welcomeQuests: $('#amWelcomeQuests') ? $('#amWelcomeQuests').checked : true,
        inactiveNudgeBot: $('#amInactiveNudgeBot') ? $('#amInactiveNudgeBot').checked : true,
        weeklyPollBot: $('#amWeeklyPollBot') ? $('#amWeeklyPollBot').checked : true,
        newYearBot: $('#amNewYearBot') ? $('#amNewYearBot').checked : true,
        talentShowBot: $('#amTalentShowBot') ? $('#amTalentShowBot').checked : true,
        hypeBot: $('#amHypeBot') ? $('#amHypeBot').checked : true,
        luckyHowlBot: $('#amLuckyHowlBot') ? $('#amLuckyHowlBot').checked : true,
        founderMessageBot: $('#amFounderMessageBot') ? $('#amFounderMessageBot').checked : true,
      },
    });
    toast('Pack Guardian settings saved 🛡️');
    loadModQueue();
  } catch (e) { toast(e.message); }
});

const QUEUE_KIND_ICONS = { post: '📝', comment: '💬', chat: '🗨️', emote: '😀', report: '🚩' };
function verdictChip(item) {
  if (item.source === 'guardian') {
    const cls = item.score >= 75 ? 'vq-high' : item.score >= 40 ? 'vq-mid' : 'vq-low';
    return '<span class="verdict-chip ' + cls + '">🛡️ Risk ' + item.score + '</span>';
  }
  if (item.ai) {
    const bad = item.ai.verdict === 'remove' || item.ai.verdict === 'reject';
    const label = item.kind === 'emote'
      ? (item.ai.verdict === 'approve' ? 'APPROVE' : 'REJECT')
      : item.ai.verdict.toUpperCase();
    return '<span class="verdict-chip ' + (bad ? 'vq-high' : 'vq-low') + '">🛡️ Guardian: ' + label +
      ' · ' + esc(item.ai.confidence) + ' confidence</span>';
  }
  return '';
}
async function loadModQueue() {
  const box = $('#modQueueList');
  if (!box) return;
  try {
    const data = await api('/api/mod/queue');
    const st = data.stats || { pending: 0, flagged: 0, blocked: 0 };
    $('#modQueueCount').textContent = st.pending ? '— ' + st.pending + ' waiting' : '';
    const statsEl = $('#guardianStats');
    if (statsEl) {
      statsEl.textContent = '🛡️ ' + st.pending + ' waiting · ' + st.flagged + ' flagged all-time · ' +
        st.blocked + ' blocked in Strict mode';
    }
    const pending = data.items.filter((i) => i.status === 'pending');
    const resolved = data.items.filter((i) => i.status !== 'pending').slice(0, 10);
    box.innerHTML = '';
    if (!pending.length && !resolved.length) {
      box.innerHTML = '<p class="muted">🛡️ All clear — the Guardian has nothing waiting.</p>';
      return;
    }
    for (const item of pending.concat(resolved)) {
      const row = document.createElement('div');
      row.className = 'report-row modq-row';
      const reasons = (item.reasons || []).map(esc).join(' · ');
      let head = '<span>' + (QUEUE_KIND_ICONS[item.kind] || '🛡️') + ' <b>' + esc(item.kind) + '</b> ' +
        verdictChip(item) + '<br><span class="modq-summary">' + esc(item.summary || '') + '</span>' +
        '<br><span class="muted">by ' + esc(item.author ? item.author.displayName : 'unknown') +
        (item.kind === 'report' && item.reporter ? ' · reported by ' + esc(item.reporter.displayName) : '') +
        ' · ' + new Date(item.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '</span>' +
        (reasons ? '<br><span class="muted tiny">' + reasons + '</span>' : '');
      if (item.status !== 'pending') {
        head += '<br><span class="muted tiny">— ' + esc(item.status) + '</span>';
      }
      row.innerHTML = head + '</span>';
      if (item.status === 'pending') {
        const wrap = document.createElement('span');
        const mkBtn = (label, cls, fn) => {
          const b = document.createElement('button');
          b.className = 'btn ' + cls + ' small'; b.textContent = label;
          b.onclick = async () => { try { await fn(); } catch (e) { toast(e.message); } };
          return b;
        };
        if (item.source === 'guardian') {
          wrap.append(
            mkBtn('Dismiss — keep content', 'ghost', async () => {
              await api('/api/mod/queue/' + item.id + '/resolve', { method: 'POST', body: { action: 'dismiss' } });
              toast('Dismissed — content stays 🛡️'); loadModQueue();
            }),
            mkBtn('Remove content', 'gold', async () => {
              await api('/api/mod/queue/' + item.id + '/resolve', { method: 'POST', body: { action: 'remove' } });
              toast('Content removed 🛡️'); loadModQueue(); loadFeed();
            }));
        } else if (item.source === 'emote') {
          wrap.append(
            mkBtn('Approve emote', 'gold', async () => {
              await api('/api/admin/emotes/' + item.refId + '/approve', { method: 'POST' });
              const bootData = await api('/api/bootstrap');
              state.emotes = bootData.emotes || [];
              renderEmoteBar();
              toast('Emote approved 😀'); loadModQueue(); loadEmoteAdmin();
            }),
            mkBtn('Reject emote', 'ghost', async () => {
              await api('/api/emotes/' + item.refId, { method: 'DELETE' });
              toast('Emote rejected'); loadModQueue(); loadEmoteAdmin();
            }));
        } else if (item.source === 'report') {
          wrap.append(
            mkBtn('Delete content', 'gold', async () => {
              await api('/api/admin/reports/' + item.refId + '/delete-content', { method: 'POST' });
              toast('Reported content deleted 🛡️'); loadConsole(); loadFeed();
            }),
            mkBtn('Dismiss report', 'ghost', async () => {
              await api('/api/admin/reports/' + item.refId + '/dismiss', { method: 'POST' });
              toast('Report dismissed'); loadConsole();
            }));
        }
        row.appendChild(wrap);
      }
      box.appendChild(row);
    }
  } catch (e) { /* staff only */ }
}

$('#gnClear').addEventListener('click', () => { $('#setGnAt').value = ''; $('#setGnLabel').value = ''; });
$('#sodClear').addEventListener('click', () => { $('#setSodUrl').value = ''; $('#setSodTitle').value = ''; });

/* ---------------- auth ---------------- */
function openAuth() { $('#authModal').hidden = false; }
function closeAuth() { $('#authModal').hidden = true; }
$('#navAuthBtn').addEventListener('click', openAuth);
$('#authClose').addEventListener('click', closeAuth);
$('#authModal').addEventListener('click', (e) => { if (e.target === $('#authModal')) closeAuth(); });
$('#tabLogin').addEventListener('click', () => {
  $('#tabLogin').classList.add('active'); $('#tabSignup').classList.remove('active');
  $('#loginForm').hidden = false; $('#signupForm').hidden = true;
});
$('#tabSignup').addEventListener('click', () => {
  $('#tabSignup').classList.add('active'); $('#tabLogin').classList.remove('active');
  $('#signupForm').hidden = false; $('#loginForm').hidden = true;
});
function afterAuth(data) {
  state.me = data.user;
  applyMemberTheme(state.me && state.me.theme);
  state.csrf = data.csrfToken;
  closeAuth();
  checkNewBadges(); // (28)
  renderHeader();
  connectSocket();
  loadNotifications();
  renderVibes();
  loadFeed();
  toast('Welcome to Vantahowl, ' + data.user.displayName + ' 🐺');
  if (data.streak && data.streak.streak > 1) {
    toast('🔥 Login streak: ' + data.streak.streak + ' days' +
      (data.streak.bonus > 0 ? ' — milestone bonus +' + data.streak.bonus + ' 🪙!' : ''));
    if (data.streak.bonus > 0) setCoins(data.user.coins);
  }
  // Refresh per-user bits (emotes, live state, DM unread) without a second socket.
  api('/api/bootstrap').then((b) => {
    state.emotes = b.emotes || [];
    state.live = b.live || null;
    applyLive();
    setDmUnread(b.dmUnread || 0);
    renderEmoteBar();
    loadHowl();
  }).catch(() => {});
}
$('#loginForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('#loginErr').textContent = '';
  try {
    const data = await api('/api/login', { method: 'POST', body: { username: $('#loginUser').value, password: $('#loginPass').value } });
    afterAuth(data);
  } catch (e) { $('#loginErr').textContent = e.message; }
});
$('#signupForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('#signupErr').textContent = '';
  try {
    const data = await api('/api/signup', {
      method: 'POST',
      body: {
        username: $('#suUser').value, displayName: $('#suDisplay').value, password: $('#suPass').value, dob: $('#suDob').value,
        gender: $('#suGender').value || null, nicknameStyle: $('#suNickStyle').value || 'auto',
      },
    });
    if (data.user.role === 'founder') toast('👑 Founder claimed! +25 Howl Coins');
    afterAuth(data);
  } catch (e) { $('#signupErr').textContent = e.message; }
});
$('#logoutBtn').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch (e) { /* session may be gone */ }
  location.reload();
});

/* ============================================================
   THE 41-UPDATE PACK — global polish wiring
   ============================================================ */
/* Cursor trails (v1.10.0): paw prints / embers / off, chosen in the
 * profile editor and persisted server-side (window.__cursorTrailMode,
 * set by applyMemberTheme). Fine pointers only — touch never spawns a
 * trail — reduced-motion always wins, ambience Off silences it, and
 * live nodes are capped so it can never hurt performance. */
(function cursorTrail() {
  if (!matchMedia('(pointer: fine)').matches) return;
  let last = 0, live = 0, step = 0;
  addEventListener('pointermove', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    const mode = window.__cursorTrailMode || 'embers';
    if (mode === 'off' || live >= 24) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.body && document.body.dataset.ambience === 'off') return;
    const now = performance.now();
    if (now - last < (mode === 'paw' ? 110 : 45)) return;
    last = now;
    const d = document.createElement('span');
    if (mode === 'paw') {
      step += 1;
      d.className = 'trail-paw' + (step % 2 ? ' paw-left' : ' paw-right');
      d.textContent = '🐾';
      d.style.left = (e.clientX - 7) + 'px';
      d.style.top = (e.clientY + 6) + 'px';
    } else {
      d.className = 'trail-dot';
      d.style.left = (e.clientX - 3) + 'px';
      d.style.top = (e.clientY - 3) + 'px';
    }
    live += 1;
    document.body.appendChild(d);
    setTimeout(() => { d.remove(); live -= 1; }, mode === 'paw' ? 1100 : 850);
  }, { passive: true });
})();

/* (1) ambience density select */
(function initAmbience() {
  const sel = $('#ambienceSel');
  if (!sel) return;
  let v = 'low';
  try { v = localStorage.getItem('vh_ambience') || 'low'; } catch (e) { /* private mode */ }
  sel.value = ['off', 'low', 'high'].includes(v) ? v : 'low';
  if (document.body) document.body.dataset.ambience = sel.value;
  sel.addEventListener('change', () => {
    if (document.body) document.body.dataset.ambience = sel.value;
    try { localStorage.setItem('vh_ambience', sel.value); } catch (e) { /* private mode */ }
    if (window.__skyResize) window.__skyResize();
  });
})();

/* (38) Pack Rules toggle */
$('#rulesBtn').addEventListener('click', () => { const p = $('#rulesPanel'); p.hidden = !p.hidden; });

/* (29) back-to-top */
addEventListener('scroll', () => { $('#backTop').hidden = window.scrollY < 600; }, { passive: true });
$('#backTop').addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));

/* (13) new-posts pill */
$('#newPostsPill').addEventListener('click', () => {
  $('#newPostsPill').hidden = true;
  const list = $('#feedList');
  if (list) list.scrollIntoView({ behavior: 'smooth' });
});

/* (32) Game Night countdown — next Saturday 8:00 PM CT, always on */
function nextGameNight() {
  const now = new Date();
  const ctNow = new Date(now.toLocaleString('en-US', { timeZone: 'America/Chicago' }));
  const offset = ctNow.getTime() - now.getTime();
  const target = new Date(ctNow);
  target.setHours(20, 0, 0, 0);
  let add = (6 - ctNow.getDay() + 7) % 7; // days until Saturday
  if (add === 0 && ctNow.getTime() >= target.getTime()) {
    if (ctNow.getTime() - target.getTime() < 3 * 36e5) return { on: true };
    add = 7;
  }
  target.setDate(target.getDate() + add);
  return { at: target.getTime() - offset, on: false };
}
let gnSideShownAt = 0;
function tickGnSide() {
  const el = $('#gnSideCount');
  if (!el) return;
  const gn = nextGameNight();
  const box = $('#gnSide');
  /* The same Saturday 8 PM CT instant, shown on the viewer's own clock. */
  const timeEl = $('#gnSideTime');
  if (timeEl && gn.at && gn.at !== gnSideShownAt) {
    gnSideShownAt = gn.at;
    timeEl.textContent = '🕗 ' + fmtLocal(gn.at);
  }
  if (gn.on) { el.textContent = '🔴 ON NOW — join the pack!'; if (box) box.classList.add('on'); return; }
  if (box) box.classList.remove('on');
  const diff = gn.at - Date.now();
  const d = Math.floor(diff / 864e5), h = Math.floor(diff / 36e5) % 24, m = Math.floor(diff / 6e4) % 60, s = Math.floor(diff / 1e3) % 60;
  el.textContent = 'in ' + (d ? d + 'd ' : '') + h + 'h ' + m + 'm ' + s + 's';
}
function fmtCountdown(ms) {
  if (ms <= 0) return 'now';
  const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24,
    m = Math.floor(ms / 6e4) % 60, sec = Math.floor(ms / 1e3) % 60;
  if (d > 0) return 'in ' + d + 'd ' + h + 'h';
  if (h > 0) return 'in ' + h + 'h ' + m + 'm';
  return 'in ' + m + 'm ' + sec + 's';
}
/* Auto countdown board (v1.12.0): Blood Moon, Weekly Quest reset,
 * lottery draw and boss reset under the Game Night countdown. Times
 * are absolute instants from the server, shown viewer-local on hover. */
function renderCountdownBoard() {
  const board = $('#countdownBoard');
  if (!board || !Array.isArray(state.countdowns)) return;
  const rows = state.countdowns.filter((c) => c.id !== 'game-night');
  board.innerHTML = rows.map((c) =>
    '<div class="cd-row' + (c.onNow ? ' on' : '') + '" title="' + esc(fmtLocal(c.at)) + '">' +
    '<span class="cd-label">' + esc(c.icon) + ' ' + esc(c.label) + '</span>' +
    '<span class="cd-when">' + (c.onNow && c.id === 'blood-moon'
      ? '🩸 ON NOW · ends ' + fmtCountdown(c.at - Date.now()).replace(/^in /, '')
      : fmtCountdown(c.at - Date.now())) + '</span></div>').join('');
}
tickGnSide();
renderCountdownBoard();
setInterval(() => { tickGnSide(); renderCountdownBoard(); }, 1000);

/* ---------------- Welcome quest chain (v1.12.0) ----------------
 * Fresh joins are auto-enrolled; the card rides the Den Feed until
 * the chain is done. Veterans are never spammed — their card lives
 * only in Pack Quests with an opt-in button. Steps pay automatically. */
function welcomeCardHtml(wc, opts) {
  const steps = wc.steps.map((st) =>
    '<div class="welcome-step' + (st.done ? ' done' : '') + '">' +
    '<span>' + (st.done ? '✅' : st.icon) + '</span>' +
    '<span class="welcome-step-label"><b>' + esc(st.label) + '</b> — ' + esc(st.desc) + '</span>' +
    '<span class="welcome-step-coins">' + st.coins + '🪙</span></div>').join('');
  let foot = '';
  if (!wc.enrolled) {
    foot = '<p class="muted tiny">Joined before welcome quests existed? Opt in — steps you have already done in your pack life count right away.</p>' +
      '<button class="btn gold small" data-welcome-claim>Start my welcome quests (' + wc.totalCoins + '🪙)</button>';
  } else if (wc.completed) {
    foot = '<span class="founder-badge">✅ First Trail complete — you run with the pack 🐺</span>';
  } else {
    foot = '<p class="muted tiny">' + wc.doneCount + '/' + wc.totalSteps +
      ' done · finish all five for a +' + wc.bonus + '🪙 bonus. Coins pay themselves as you go.</p>';
  }
  return '<div class="card welcome-card"><h3>🧭 Welcome Quests — your first trail</h3>' +
    '<div class="welcome-steps">' + steps + '</div>' + foot + '</div>';
}
function renderWelcomeChain() {
  const wc = state.welcomeChain;
  const feedSlot = $('#welcomeSlot');
  const questSlot = $('#welcomeQuestSlot');
  if (!wc || !state.me) {
    if (feedSlot) feedSlot.innerHTML = '';
    if (questSlot) questSlot.innerHTML = '';
    return;
  }
  /* Feed card only for enrolled wolves still on the trail. */
  if (feedSlot) feedSlot.innerHTML = wc.enrolled && !wc.completed ? welcomeCardHtml(wc) : '';
  if (questSlot) questSlot.innerHTML = welcomeCardHtml(wc);
  $$('[data-welcome-claim]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const data = await api('/api/welcome-chain/claim', { method: 'POST', body: {} });
        state.welcomeChain = data.welcomeChain;
        if (typeof data.coins === 'number') setCoins(data.coins);
        badgeToasts(data.newBadges);
        toast(data.paid > 0
          ? '🧭 Welcome quests started — +' + data.paid + '🪙 for steps already done!'
          : '🧭 Welcome quests started — good hunting!');
        renderWelcomeChain();
      } catch (e) { toast(e.message); }
    };
  });
}

/* (16) pack member + online counts */
async function loadPackCounts() {
  try {
    const data = await api('/api/members');
    const online = data.members.filter((m) => m.online).length;
    $('#packCounts').hidden = false;
    $('#packCountText').textContent = '🐺 ' + data.members.length + ' pack members · 🟢 ' + online + ' online now';
  } catch (e) { /* counts are garnish */ }
}

/* ---------------- The Weekly Quest (Quest Board, v1.7.0) ----------------
 * One automatic quest a week, pinned by the bot. The same card renders
 * in 🎯 Pack Quests and pinned atop the 📜 Quest Board channel. The
 * quest itself is public; progress + claiming need a signed-in wolf. */
function weeklyQuestCountdown(endsAt) {
  const ms = Math.max(0, endsAt - Date.now());
  const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60;
  if (d > 0) return d + 'd ' + h + 'h left';
  if (h > 0) return h + 'h ' + m + 'm left';
  return m + 'm left';
}
function renderWeeklyQuest(box, data) {
  if (!box || !data || !data.quest) return;
  const q = data.quest;
  const me = data.me;
  const pct = me ? Math.max(0, Math.min(100, Math.round(me.progress / q.target * 100))) : 0;
  box.innerHTML =
    '<div class="wq-head"><span class="wq-icon">' + esc(q.icon) + '</span>' +
    '<div><div class="wq-title">' + esc(q.title) + '</div>' +
    '<div class="muted tiny">📜 This week\'s quest · resets Monday · ⏳ ' + weeklyQuestCountdown(data.endsAt) + '</div></div></div>' +
    '<p class="wq-desc">' + esc(q.desc) + '</p>' +
    '<div class="wq-goal">🎯 ' + esc(q.goal) + ' · 🏆 ' + q.coins + '🪙 + ' + q.points + ' pts</div>' +
    (me
      ? '<div class="quest-bar wq-bar"><div class="quest-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="muted tiny">' + me.progress + '/' + q.target + ' · <span class="quest-pct">' + pct + '%</span></div>'
      : '<p class="muted tiny">Sign in to track your progress and claim the reward. 🐺</p>');
  if (me && me.claimed) {
    box.innerHTML += '<span class="founder-badge">✅ Claimed — see you Monday</span>';
  } else if (me && me.complete) {
    const btn = document.createElement('button');
    btn.className = 'btn gold small wq-claim';
    btn.textContent = 'Claim ' + q.coins + '🪙';
    btn.onclick = () => claimWeeklyQuest(box);
    box.appendChild(btn);
  }
}
async function claimWeeklyQuest(box) {
  try {
    const data = await api('/api/weekly-quest/claim', { method: 'POST', body: {} });
    setCoins(data.coins);
    badgeToasts(data.newBadges);
    toast('📜 Weekly Quest claimed: +' + data.reward + ' Howl Coins 🪙');
    renderWeeklyQuest(box, data.weeklyQuest);
    loadWeeklyQuestCard(); // keep the Pack Quests card in sync too
  } catch (e) { toast(e.message); }
}
async function loadWeeklyQuestCard() {
  const box = $('#weeklyQuestCard');
  if (!box) return;
  try {
    renderWeeklyQuest(box, await api('/api/weekly-quest'));
  } catch (e) { /* the card retries next visit */ }
}
/* Pinned atop the Quest Board channel, Tavern-Hearth style. */
function inQuestBoard() {
  const ch = state.channels.find((c) => c.id === state.currentChannel);
  return !!ch && ch.name === 'Quest Board';
}
async function updateQuestBoardPin(ch) {
  const box = $('#questBoardPin');
  if (!box) return;
  if (!ch || ch.name !== 'Quest Board') { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  try {
    const data = await api('/api/weekly-quest');
    if (inQuestBoard()) renderWeeklyQuest(box, data);
  } catch (e) { /* pin stays empty; the bot post below carries the quest */ }
}

/* ---------------- Pack Quests (daily missions) ---------------- */
function packQuestRow(quest, onClaim) {
  const pct = Math.max(0, Math.min(100, Math.round(quest.progress / quest.target * 100)));
  const row = document.createElement('div');
  row.className = 'quest' + (quest.complete || quest.claimed ? ' done' : '');
  row.innerHTML = '<div><div>' + quest.icon + ' ' + esc(quest.label) + '</div>' +
    '<div class="quest-bar"><div class="quest-fill" style="width:' + pct + '%"></div></div>' +
    '<span class="muted tiny">' + quest.progress + '/' + quest.target + ' · <span class="quest-pct">' + pct + '%</span> · reward ' + quest.coins + '🪙 + ' + quest.points + ' pts</span></div>';
  if (quest.claimed) row.innerHTML += '<span class="founder-badge">✅ Claimed</span>';
  else if (quest.complete) {
    const btn = document.createElement('button');
    btn.className = 'btn gold small';
    btn.textContent = 'Claim ' + quest.coins + '🪙';
    btn.onclick = () => onClaim(quest);
    row.appendChild(btn);
  }
  return row;
}

async function loadPackQuests() {
  loadWeeklyQuestCard(); // public quest — shows signed-in or not
  if (!state.me) {
    $('#packQuestList').innerHTML = '<p class="muted">Sign in to take on daily missions.</p>';
    $('#packQuestWeekly').innerHTML = '';
    return;
  }
  try {
    const q = await api('/api/pack-quests');
    const claim = async (quest) => {
      try {
        const data = await api('/api/pack-quests/claim', { method: 'POST', body: { questId: quest.id } });
        setCoins(data.coins);
        badgeToasts(data.newBadges);
        toast('Quest reward claimed: +' + data.reward + ' Howl Coins 🪙');
        loadPackQuests();
      } catch (e) { toast(e.message); }
    };
    $('#packQuestList').innerHTML = '';
    for (const quest of q.quests) $('#packQuestList').appendChild(packQuestRow(quest, claim));
    $('#packQuestWeekly').innerHTML = '';
    $('#packQuestWeekly').appendChild(packQuestRow(q.weekly, claim));
  } catch (e) { toast(e.message); }
}
setInterval(loadPackCounts, 60000);

/* ---------------- The Pack Shop (v1.8.0) ---------------- */
async function loadShop() {
  const main = $('#shopMain');
  if (!main) return;
  try {
    renderShop(await api('/api/shop'));
  } catch (e) { toast(e.message); }
}
function renderShop(data) {
  const main = $('#shopMain');
  const bal = $('#shopBalance');
  if (!data.me) {
    bal.innerHTML = '👀 Browsing is free — <b>sign in</b> to spend Howl Coins.';
  } else {
    bal.innerHTML = 'Your stash: <b>' + data.me.coins + ' 🪙</b> Howl Coins';
    setCoins(data.me.coins);
  }
  main.innerHTML = '';
  for (const cat of data.categories) {
    const items = data.items.filter((i) => i.category === cat.id);
    if (!items.length) continue;
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>' + esc(cat.label) + '</h3>';
    const grid = document.createElement('div');
    grid.className = 'shop-grid';
    for (const item of items) grid.appendChild(shopItemCard(item, data));
    card.appendChild(grid);
    main.appendChild(card);
  }
}
function shopItemCard(item, data) {
  const me = data.me;
  const el = document.createElement('div');
  el.className = 'shop-item' + (item.equipped ? ' equipped' : '');
  let state = '';
  if (item.kind === 'unlock' && item.owned) state = item.equipped ? '✅ Equipped' : '🎒 Owned';
  else if (item.kind === 'consumable' && item.count > 0) state = '🎒 In your stash ×' + item.count;
  const preview = item.slot === 'banner'
    ? '<div class="profile-banner-design shop-banner-preview banner-' + esc(item.id) + '" aria-hidden="true"></div>'
    : item.slot === 'frame'
      ? '<div class="shop-frame-preview"><span class="avatar avatar-lg frame-' + esc(item.id) + ' avatar-fallback">🐺</span></div>'
      : '';
  el.innerHTML =
    preview +
    '<div class="shop-icon">' + item.icon + '</div>' +
    '<div class="shop-name">' + esc(item.name) + '</div>' +
    '<p class="shop-desc muted">' + esc(item.desc) + '</p>' +
    '<div class="shop-price">' + item.price + ' 🪙</div>' +
    (state ? '<div class="shop-state">' + state + '</div>' : '');
  const actions = document.createElement('div');
  actions.className = 'shop-actions';
  const btn = (label, cls, fn, disabled) => {
    const b = document.createElement('button');
    b.className = 'btn ' + cls + ' small';
    b.textContent = label;
    b.disabled = !!disabled;
    b.onclick = fn;
    actions.appendChild(b);
    return b;
  };
  if (!me) {
    btn('Sign in to buy', 'ghost', () => toast('Sign in to spend Howl Coins. 🐺'));
  } else {
    const afford = me.coins >= item.price;
    if (!(item.kind === 'unlock' && item.owned)) {
      btn('Buy ' + item.price + '🪙', 'primary', () => shopBuy(item), !afford);
      btn('🎁 Gift', 'ghost', () => shopGift(item), !afford);
      if (!afford) {
        const note = document.createElement('span');
        note.className = 'muted tiny';
        note.textContent = 'Need ' + (item.price - me.coins) + ' more 🪙';
        actions.appendChild(note);
      }
    }
    if (item.slot && item.owned && !item.equipped) {
      btn('Equip', 'gold', () => shopEquip(item.id, null));
    }
    if (item.slot && item.equipped) {
      btn('Unequip', 'ghost', () => shopEquip(null, item.slot));
    }
    if (item.kind === 'consumable' && item.count > 0) {
      btn('Use', 'gold', () => shopUse(item));
    }
    if (item.id === 'custom-title' && item.owned) {
      const row = document.createElement('div');
      row.className = 'shop-title-row';
      row.innerHTML = '<input type="text" maxlength="24" placeholder="Your title (24 chars)" value="' +
        esc(me.title || '') + '">';
      const save = document.createElement('button');
      save.className = 'btn gold small';
      save.textContent = 'Set title';
      save.onclick = async () => {
        try {
          const d = await api('/api/shop/title', { method: 'POST', body: { title: row.querySelector('input').value } });
          if (state.me) state.me.cosmetics = d.user.cosmetics;
          toast(d.title ? '📛 Title set: ' + d.title : '📛 Title cleared.');
          renderShop(d.shop);
        } catch (e) { toast(e.message); }
      };
      row.appendChild(save);
      el.appendChild(actions);
      el.appendChild(row);
      return el;
    }
  }
  el.appendChild(actions);
  return el;
}
async function shopBuy(item) {
  if (!confirm('Buy ' + item.icon + ' ' + item.name + ' for ' + item.price + ' Howl Coins?')) return;
  try {
    const d = await api('/api/shop/buy', { method: 'POST', body: { itemId: item.id } });
    setCoins(d.coins);
    badgeToasts(d.newBadges);
    toast(item.icon + ' ' + item.name + ' is yours!');
    renderShop(d.shop);
  } catch (e) { toast(e.message); }
}
async function shopGift(item) {
  const who = prompt('Gift ' + item.icon + ' ' + item.name + ' (' + item.price + '🪙) to which pack member? Enter their @username:');
  if (!who || !who.trim()) return;
  try {
    const d = await api('/api/shop/buy', {
      method: 'POST', body: { itemId: item.id, toUsername: who.trim().replace(/^@/, '') },
    });
    setCoins(d.coins);
    badgeToasts(d.newBadges);
    toast('🎁 ' + item.name + ' gifted to ' + d.to + '!');
    renderShop(d.shop);
  } catch (e) { toast(e.message); }
}
async function shopEquip(itemId, slot) {
  try {
    const d = await api('/api/shop/equip', { method: 'POST', body: { itemId, slot } });
    if (state.me) {
      state.me.cosmetics = d.user.cosmetics;
      if (state.me.pet) state.me.pet.aura = d.user.pet ? d.user.pet.aura : null;
    }
    badgeToasts(d.newBadges);
    toast(itemId ? '✨ Equipped!' : 'Unequipped.');
    renderShop(d.shop);
  } catch (e) { toast(e.message); }
}
async function shopUse(item) {
  const body = { itemId: item.id };
  if (item.id === 'name-tag') {
    const name = prompt('New name for your companion (up to 20 characters):');
    if (!name || !name.trim()) return;
    body.name = name.trim();
  }
  try {
    const d = await api('/api/shop/use', { method: 'POST', body });
    if (typeof d.coins === 'number') setCoins(d.coins);
    badgeToasts(d.newBadges);
    toast(d.message);
    renderShop(d.shop);
  } catch (e) { toast(e.message); }
}

/* (28) toast badges that are new since the last visit (first visit seeds silently) */
function checkNewBadges() {
  if (!state.me || !Array.isArray(state.me.badges)) return;
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem('vh_seen_badges') || 'null'); } catch (e) { /* private mode */ }
  if (Array.isArray(seen)) {
    const fresh = state.me.badges.filter((id) => !seen.includes(id));
    if (fresh.length) {
      const meta = state.badgesMeta.filter((b) => fresh.includes(b.id));
      badgeToasts(meta.length ? meta : fresh.map((id) => ({ icon: '🏅', name: id })));
    }
  }
  try { localStorage.setItem('vh_seen_badges', JSON.stringify(state.me.badges)); } catch (e) { /* private mode */ }
}

/* (20) Campfire Lounge mood line — rotates daily */
(function loungeMood() {
  const el = $('#loungeMood');
  if (!el) return;
  const MOODS = [
    '🌙 Tonight\'s vibe: lo-fi crackle & tall tales by the fire.',
    '🔥 Tonight\'s vibe: clip reviews and warm drinks.',
    '🌲 Tonight\'s vibe: chill stories from the deep forest.',
    '🐺 Tonight\'s vibe: pack karaoke warm-ups (howling counts).',
    '✨ Tonight\'s vibe: stargazing and squad planning.',
    '🍂 Tonight\'s vibe: cozy games and cozier company.',
    '🎮 Tonight\'s vibe: Game Night strategy huddle.',
  ];
  el.textContent = MOODS[Math.floor(Date.now() / 864e5) % MOODS.length];
})();

/* (21) ember burst by the campfire — pure sparkle, no cost, no coins */
$('#emberBurstBtn').addEventListener('click', () => {
  const stage = $('#loungeStage');
  const fire = stage ? stage.querySelector('.campfire') : null;
  if (!stage || !fire) return;
  const sr = stage.getBoundingClientRect(), fr = fire.getBoundingClientRect();
  const glyphs = ['✨', '🔥', '✦'];
  for (let i = 0; i < 14; i++) {
    const s = document.createElement('span');
    s.className = 'ember-p';
    s.textContent = glyphs[i % glyphs.length];
    s.style.left = (fr.left - sr.left + fr.width / 2 + (Math.random() * 30 - 15)) + 'px';
    s.style.top = (fr.top - sr.top + 6) + 'px';
    s.style.setProperty('--bx', (Math.random() * 90 - 45) + 'px');
    stage.appendChild(s);
    setTimeout(() => s.remove(), 1250);
  }
});

/* (8) image lightbox, (9) facade playback, (18) profile quick-card — one delegation */
const quickCard = $('#quickCard');
function hideQuickCard() { if (quickCard) quickCard.hidden = true; }
async function showQuickCard(userId, x, y) {
  try {
    const data = await api('/api/users/' + userId);
    const u = data.user;
    const isSelf = state.me && state.me.id === u.id;
    quickCard.innerHTML =
      bannerHtml(u, 'qc-banner') +
      '<div class="qc-head">' + authorHtml(u) + '</div>' +
      (u.statusLine ? '<p class="muted">' + esc(u.statusLine) + '</p>' : '') +
      (u.bio ? '<p class="profile-bio qc-bio">' + esc(u.bio) + '</p>' : '') +
      profileDetailsHtml(u) +
      socialLinksHtml(u) +
      gamertagsHtml(u) +
      (u.nowPlaying ? '<p class="now-playing-big">🎮 ' + esc(u.nowPlaying) + '</p>' : '') +
      (u.createdAt ? '<p class="member-since">🐺 Pack member since ' + new Date(u.createdAt).toLocaleDateString([], { month: 'long', year: 'numeric' }) + '</p>' : '') +
      '<p class="muted tiny">🏅 ' + (u.badges ? u.badges.length : 0) + ' badges · 🌟 ' + (u.kudosReceived || 0) + ' kudos</p>' +
      (state.me && !isSelf ? '<div class="qc-actions"><button class="btn primary small" id="qcProfile">Profile</button><button class="btn ghost small" id="qcMsg">✉️ Message</button></div>' : '');
    bindGamertagCopy(quickCard);
    quickCard.style.left = Math.min(x, innerWidth - 284) + 'px';
    quickCard.style.top = Math.min(y + 14, innerHeight - 240) + 'px';
    quickCard.hidden = false;
    const prof = quickCard.querySelector('#qcProfile');
    if (prof) prof.onclick = () => { hideQuickCard(); document.querySelector('[data-nav="members"]').click(); showProfile(u.id); };
    const msg = quickCard.querySelector('#qcMsg');
    if (msg) msg.onclick = () => { hideQuickCard(); document.querySelector('[data-nav="messages"]').click(); openDmThread(u.id); };
  } catch (e) { /* quick card is a garnish */ }
}
document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t || !t.closest) return;
  const fac = t.closest('.yt-facade');
  if (fac) { fac.replaceWith(ytIframe(fac.dataset.yt, true)); return; }
  const img = t.closest('img.post-img');
  if (img) { $('#lightboxImg').src = img.src; $('#lightbox').hidden = false; return; }
  const author = t.closest('.author[data-uid], .avatar[data-uid]');
  if (author) { showQuickCard(author.dataset.uid, e.clientX, e.clientY); return; }
  if (!t.closest('#quickCard')) hideQuickCard();
});
$('#lightbox').addEventListener('click', () => { $('#lightbox').hidden = true; });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    $('#lightbox').hidden = true;
    hideQuickCard();
    const pc = $('#profileCard'); if (pc) pc.hidden = true;
    const np = $('#notifPanel'); if (np) np.hidden = true;
    const sr = $('#searchResults'); if (sr) sr.hidden = true;
  }
  /* "/" jumps to global search from anywhere except a text field */
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    e.preventDefault();
    const si = $('#searchInput');
    if (si) si.focus();
  }
});

/* ---------------- notifications panel + global search ---------------- */
$('#notifBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const panel = $('#notifPanel');
  const opening = panel.hidden;
  panel.hidden = !opening;
  if (opening) loadNotifications();
});
$('#notifReadBtn').addEventListener('click', () => markNotificationsRead());
document.addEventListener('click', (e) => {
  const panel = $('#notifPanel');
  if (panel && !panel.hidden && !e.target.closest('.notif-wrap')) panel.hidden = true;
  const sr = $('#searchResults');
  if (sr && !sr.hidden && !e.target.closest('.search-wrap')) sr.hidden = true;
});

let searchTimer = null;
$('#searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  const box = $('#searchResults');
  if (q.length < 2) { box.hidden = true; return; }
  searchTimer = setTimeout(async () => {
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(q));
      renderSearchResults(data);
    } catch (err) { box.hidden = true; }
  }, 200);
});
$('#searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('#searchResults').hidden = true; e.target.blur(); }
});
function renderSearchResults(data) {
  const box = $('#searchResults');
  const parts = [];
  if (data.members.length) {
    parts.push('<div class="sr-group">Members</div>' + data.members.map((u) =>
      '<button class="sr-item" data-sr-member="' + u.id + '">' + avatarHtml(u) +
      '<span><b>' + esc(u.displayName) + '</b> <span class="muted">@' + esc(u.username) + '</span></span></button>').join(''));
  }
  if (data.channels.length) {
    parts.push('<div class="sr-group">Channels</div>' + data.channels.map((c) =>
      '<button class="sr-item" data-sr-channel="' + c.id + '"><span>' + esc(c.emoji) + ' <b>' + esc(c.name) + '</b></span></button>').join(''));
  }
  if (data.posts.length) {
    parts.push('<div class="sr-group">Posts</div>' + data.posts.map((p) =>
      '<button class="sr-item" data-sr-post="' + p.id + '" data-sr-chan="' + p.channelId + '">' +
      '<span><b>' + esc(p.author ? p.author.displayName : 'Someone') + '</b> in ' + esc(p.channelName || '') +
      '<br><span class="muted">' + esc((p.text || '').slice(0, 90)) + '</span></span></button>').join(''));
  }
  box.innerHTML = parts.length ? parts.join('') : '<p class="sr-empty">Nothing in the forest matches that. 🌲</p>';
  box.hidden = false;
  box.querySelectorAll('[data-sr-member]').forEach((b) => b.onclick = () => {
    box.hidden = true;
    document.querySelector('[data-nav="members"]').click();
    showProfile(b.dataset.srMember);
  });
  box.querySelectorAll('[data-sr-channel]').forEach((b) => b.onclick = () => {
    box.hidden = true;
    document.querySelector('[data-nav="feed"]').click();
    selectChannel(b.dataset.srChannel);
  });
  box.querySelectorAll('[data-sr-post]').forEach((b) => b.onclick = () => {
    box.hidden = true;
    document.querySelector('[data-nav="feed"]').click();
    location.hash = 'post-' + b.dataset.srPost;
    selectChannel(b.dataset.srChan);
  });
}

/* ---------------- living forest: the real moon + time of day ---------------- */
(function livingSky() {
  /* lunar phase from the synodic cycle, anchored on the 2024-12-30 new moon
     (epoch-day 20087.9354); checked against known 2025/2026 new & full moons */
  const SYNODIC = 29.530588853;
  const phase = (((Date.now() / 864e5) - 20087.9354) % SYNODIC + SYNODIC) % SYNODIC / SYNODIC; // 0 new → .5 full → 1 new
  const NAMES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  const name = NAMES[Math.floor(((phase + .0625) % 1) * 8)];
  const shade = $('#moonShade'), moon = $('#moonEl'), cap = $('#moonCaption');
  const sShade = $('#sceneMoonShade'), sMoon = $('#sceneMoon');
  /* slide the night-shadow across the disc: waxing light grows from the
     right, waning light retreats to the left — the same shade drives the
     hero moon and the scene moon over the cliffs, so both always agree */
  const off = phase <= .5 ? -110 * (phase * 2) : 110 * (1 - (phase - .5) * 2);
  const shadeOpacity = phase < .03 || phase > .97 ? '.96' : '.88';
  if (shade) {
    shade.style.transform = 'translateX(' + off.toFixed(1) + '%)';
    shade.style.opacity = shadeOpacity;
  }
  if (sShade) {
    sShade.style.transform = 'translateX(' + off.toFixed(1) + '%)';
    sShade.style.opacity = shadeOpacity;
  }
  if (moon) moon.title = 'Tonight over the forest: ' + name.toLowerCase();
  if (sMoon) sMoon.title = 'Tonight over the forest: ' + name.toLowerCase();
  if (cap) cap.textContent = '🌙 Tonight over the forest: ' + name;
  /* time-of-day ambience (v1.10.0 day/night forest): the forest stays
     dark — dawn/day/dusk/night are whispers of tint layered under the
     seasonal theme, never a light mode. The hero caption names the
     active seasonal theme + phase so the look is never a mystery. */
  function tod() {
    const now = new Date();
    const phase = dayPhaseNow(now);
    const theme = seasonalThemeNow(now);
    if (document.body.dataset.tod !== phase.id) document.body.dataset.tod = phase.id;
    if (document.body.dataset.seasonalTheme !== theme.id) document.body.dataset.seasonalTheme = theme.id;
    const label = theme.icon + ' ' + theme.name + ' over the pack · ' + phase.icon + ' ' + phase.name + ' forest';
    const scap = $('#seasonCaption');
    if (scap && scap.textContent !== label) scap.textContent = label;
    const tcap = $('#themeCaption');
    if (tcap && tcap.textContent !== label) tcap.textContent = label;
  }
  tod(); setInterval(tod, 60000);
})();

/* ---------------- living forest: campfire crackle (WebAudio, no files) ---------------- */
(function fireSound() {
  const btn = $('#fireSoundBtn');
  if (!btn) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { btn.hidden = true; return; }
  let ctx = null, master = null, baseSrc = null, timer = 0, on = false;
  try { on = localStorage.getItem('vh_fire_sound') === 'on'; } catch (e) { /* private mode */ }
  function paint() {
    btn.textContent = on ? '🔊 Fire sounds' : '🔇 Fire sounds';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('fire-on', on);
  }
  function startAudio() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = .5; master.connect(ctx.destination);
    /* the fire's low breath: looped brown-ish noise through a soft lowpass */
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + .02 * w) / 1.02; d[i] = last * 3.2; }
    baseSrc = ctx.createBufferSource(); baseSrc.buffer = buf; baseSrc.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    const bg = ctx.createGain(); bg.gain.value = .16;
    baseSrc.connect(lp); lp.connect(bg); bg.connect(master); baseSrc.start();
    /* crackles: tiny noise bursts with fast decays, scheduled like real wood */
    const crackle = () => {
      if (!ctx) return;
      const dur = .015 + Math.random() * .05;
      const n = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const b = ctx.createBuffer(1, n, ctx.sampleRate);
      const ch = b.getChannelData(0);
      for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const src = ctx.createBufferSource(); src.buffer = b;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
      bp.frequency.value = 500 + Math.random() * 2200; bp.Q.value = 1.1;
      const g = ctx.createGain();
      const peak = .12 + Math.random() * .5;
      g.gain.setValueAtTime(peak, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + dur);
      src.connect(bp); bp.connect(g); g.connect(master); src.start();
      timer = setTimeout(crackle, 50 + Math.random() * (Math.random() < .08 ? 1400 : 420));
    };
    crackle();
  }
  function stopAudio() {
    clearTimeout(timer);
    if (baseSrc) { try { baseSrc.stop(); } catch (e) { /* already stopped */ } baseSrc = null; }
    if (ctx) { ctx.close(); ctx = null; }
  }
  btn.addEventListener('click', () => {
    on = !on;
    try { localStorage.setItem('vh_fire_sound', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
    if (on) startAudio(); else stopAudio();
    paint();
  });
  /* sound can only start on a real gesture — if it was left on, arm the
     first tap or keypress to light the fire */
  if (on) {
    const arm = () => { if (on && !ctx) startAudio(); };
    addEventListener('pointerdown', arm, { once: true });
    addEventListener('keydown', arm, { once: true });
  }
  paint();
})();

boot().then(() => { loadPackCounts(); checkNewBadges(); }).catch((e) => toast('Could not load Vantahowl: ' + e.message));
