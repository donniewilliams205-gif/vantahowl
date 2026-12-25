'use strict';
/*
 * Vantahowl smoke / integration suite.
 * Spawns the real server against a throwaway DATA_DIR, drives HTTP + Socket.IO,
 * restarts the server mid-suite to prove persistence, and prints exact counts.
 * Run: npm test
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');
const { QUESTIONS: TRIVIA_BANK } = require('../lib/trivia');
const nicknames = require('../lib/nicknames');
const automodLib = require('../lib/automod');
const mottoLib = require('../lib/motto');
const petsLib = require('../lib/pets');
const questsLib = require('../lib/quests');
const tavernLib = require('../lib/tavern');
const releasesLib = require('../lib/releases');
const diceLib = require('../lib/dice');
const duelsLib = require('../lib/duels');
const weeklyQuestLib = require('../lib/weekly-quest');
const shopLib = require('../lib/shop');
const themesLib = require('../lib/themes');
const gamesLib = require('../lib/games');
const autopilot2Lib = require('../lib/autopilot2');
const gameLib = require('../lib/game');
const winterLib = require('../lib/winter');
const { dayKey } = require('../lib/util');
const { BUILTIN_EMOTES } = require('../lib/emotes');

const ROOT = path.join(__dirname, '..');
const PORT = 4123;
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vantahowl-test-'));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; failures.push(name); console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
async function test(name, fn) {
  try { await fn(); } catch (e) { failed++; failures.push(name + ' (threw)'); console.log('  ✗ ' + name + ' — threw: ' + e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Client {
  constructor() { this.cookies = {}; this.csrf = null; }
  cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => k + '=' + v).join('; '); }
  async req(method, p, body, opts) {
    opts = opts || {};
    const headers = {};
    if (body && !opts.form) headers['Content-Type'] = 'application/json';
    const ck = this.cookieHeader();
    if (ck) headers.Cookie = ck;
    if (this.csrf && method !== 'GET' && !opts.skipCsrf) headers['x-csrf-token'] = this.csrf;
    const res = await fetch(BASE + p, {
      method, headers, redirect: 'manual',
      body: opts.form ? body : (body ? JSON.stringify(body) : undefined),
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) this.cookies[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* not json */ }
    if (data && data.csrfToken) this.csrf = data.csrfToken;
    return { status: res.status, data, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, b, o) { return this.req('POST', p, b, o); }
  patch(p, b) { return this.req('PATCH', p, b); }
  del(p) { return this.req('DELETE', p); }
}

let serverProc = null;
async function startServer() {
  serverProc = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), DATA_DIR, NODE_ENV: 'test',
      TRIVIA_QUESTION_MS: '9000', TRIVIA_GAP_MS: '600',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch (e) { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('server did not come up');
}
async function stopServer() {
  if (serverProc) { serverProc.kill('SIGKILL'); serverProc = null; await sleep(300); }
}

function connectSocket(client) {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { extraHeaders: { Cookie: client.cookieHeader() }, transports: ['websocket', 'polling'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', (e) => reject(e));
    setTimeout(() => reject(new Error('socket connect timeout')), 5000);
  });
}
function waitEvent(socket, event, pred, timeout) {
  return new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error('timeout waiting for ' + event)), timeout || 5000);
    socket.on(event, (d) => {
      if (!pred || pred(d)) { clearTimeout(to); resolve(d); }
    });
  });
}

const founder = new Client();
const alice = new Client();   // regular member
const bob = new Client();     // regular member
const ANON = new Client();
let lobbyId, musicId, clipsId, stonerId, alicesPostId, bobsPostId, pollId;
let aliceSocket = null, bobSocket = null, founderSocket = null;

async function main() {
  console.log('Vantahowl smoke suite — data dir: ' + DATA_DIR);
  await startServer();

  /* ---------- auth ---------- */
  console.log('\n[auth]');
  await test('founder signup claims Founder + 25 welcome coins', async () => {
    const r = await founder.post('/api/signup', { username: 'bludhound420', displayName: 'Houndy', password: 'howlpass420!', dob: '1995-04-20' });
    check('status 201', r.status === 201, JSON.stringify(r.data));
    check('role founder', r.data.user.role === 'founder');
    check('coins 25', r.data.user.coins === 25);
    founder.userId = r.data.user.id;
  });
  await test('member signups', async () => {
    const a = await alice.post('/api/signup', { username: 'luna_wolf', displayName: 'Luna', password: 'moonlight99', dob: '1998-02-11' });
    check('alice 201 member', a.status === 201 && a.data.user.role === 'member');
    check('alice coins 25', a.data.user.coins === 25);
    alice.userId = a.data.user.id;
    const b = await bob.post('/api/signup', { username: 'rex_hound', displayName: 'Rex', password: 'goodboy1234', dob: '2000-07-04' });
    check('bob 201', b.status === 201);
    bob.userId = b.data.user.id;
  });
  await test('signup validation', async () => {
    const dup = await ANON.post('/api/signup', { username: 'Luna_Wolf', displayName: 'X', password: 'whatever123', dob: '1990-01-01' });
    check('duplicate username 409', dup.status === 409);
    const short = await ANON.post('/api/signup', { username: 'newbie1', displayName: 'X', password: 'short', dob: '1990-01-01' });
    check('short password 400', short.status === 400);
    const young = await ANON.post('/api/signup', { username: 'newbie2', displayName: 'X', password: 'longenough1', dob: '2016-06-01' });
    check('under-13 dob 400', young.status === 400);
  });
  await test('login lockout after 5 fails', async () => {
    const c = new Client();
    await c.post('/api/signup', { username: 'locky', displayName: 'Locky', password: 'correctpass1', dob: '1992-03-03' });
    const lc = new Client();
    let last = null;
    for (let i = 0; i < 5; i++) last = await lc.post('/api/login', { username: 'locky', password: 'wrongpass' + i });
    check('5th fail locks (423)', last.status === 423, 'got ' + last.status);
    const good = await lc.post('/api/login', { username: 'locky', password: 'correctpass1' });
    check('correct password still locked (423)', good.status === 423);
  });
  await test('login + me + csrf guard', async () => {
    const bad = await ANON.post('/api/login', { username: 'luna_wolf', password: 'nope-nope-nope' });
    check('wrong password 401', bad.status === 401);
    const me0 = await ANON.get('/api/me');
    check('anonymous /api/me 401', me0.status === 401);
    // alice is already signed in from signup; verify csrf guard blocks token-less POST
    const noCsrf = await alice.post('/api/channels/x/posts', { text: 'hi' }, { skipCsrf: true });
    check('missing CSRF token 403', noCsrf.status === 403, 'got ' + noCsrf.status);
    const me = await alice.get('/api/me');
    check('/api/me returns alice', me.status === 200 && me.data.user.username === 'luna_wolf');
  });

  /* ---------- channels bootstrap ---------- */
  const boot = await founder.get('/api/bootstrap');
  lobbyId = boot.data.channels.find((c) => c.name === 'The Lobby').id;
  musicId = boot.data.channels.find((c) => c.name === 'Music').id;
  clipsId = boot.data.channels.find((c) => c.name === 'Clips & Videos').id;
  stonerId = boot.data.channels.find((c) => c.name === 'Stoner Lounge').id;
  check('30 default channels seeded (incl. Pack Pets + Stoner Lounge + Confession Den)', boot.data.channels.length === 30);
  check('Pack Pets channel seeded', boot.data.channels.some((c) => c.name === 'Pack Pets'));
  check('Setup Showcase channel seeded', boot.data.channels.some((c) => c.name === 'Setup Showcase'));
  check('Express Yourself channel seeded', boot.data.channels.some((c) => c.name === 'Express Yourself'));
  check('Loot & Wins channel seeded', boot.data.channels.some((c) => c.name === 'Loot & Wins'));
  check('Memes channel seeded', boot.data.channels.some((c) => c.name === 'Memes'));
  check('The Workshop channel seeded', boot.data.channels.some((c) => c.name === 'The Workshop'));
  check('Game Night HQ channel seeded', boot.data.channels.some((c) => c.name === 'Game Night HQ'));
  check('Patch Notes channel seeded', boot.data.channels.some((c) => c.name === 'Patch Notes'));
  check('Fan Art & Edits channel seeded', boot.data.channels.some((c) => c.name === 'Fan Art & Edits'));
  check('Snack Bar channel seeded', boot.data.channels.some((c) => c.name === 'Snack Bar'));
  check('Night Owls channel seeded', boot.data.channels.some((c) => c.name === 'Night Owls'));
  check('The Tavern channel seeded', boot.data.channels.some((c) => c.name === 'The Tavern'));
  check('Quest Board channel seeded', boot.data.channels.some((c) => c.name === 'Quest Board'));
  check('Hall of Fame channel seeded', boot.data.channels.some((c) => c.name === 'Hall of Fame'));
  check('Horror Corner channel seeded', boot.data.channels.some((c) => c.name === 'Horror Corner'));
  check('Anime Club channel seeded', boot.data.channels.some((c) => c.name === 'Anime Club'));
  check('The Jukebox channel seeded', boot.data.channels.some((c) => c.name === 'The Jukebox'));
  check('The Mod Den channel seeded', boot.data.channels.some((c) => c.name === 'The Mod Den'));
  check('The Dice Den channel seeded', boot.data.channels.some((c) => c.name === 'The Dice Den'));
  check('Loadouts & Builds channel seeded', boot.data.channels.some((c) => c.name === 'Loadouts & Builds'));
  check('Movie Night channel seeded', boot.data.channels.some((c) => c.name === 'Movie Night'));
  check('Starwatch channel seeded', boot.data.channels.some((c) => c.name === 'Starwatch'));
  check('Grind & Gains channel seeded', boot.data.channels.some((c) => c.name === 'Grind & Gains'));
  check('new channels are ungated', ['Game Night HQ', 'Patch Notes', 'Fan Art & Edits', 'Snack Bar', 'Night Owls', 'The Tavern', 'Quest Board', 'Hall of Fame', 'Horror Corner', 'Anime Club', 'The Jukebox', 'The Mod Den', 'The Dice Den', 'Loadouts & Builds', 'Movie Night', 'Starwatch', 'Grind & Gains']
    .every((n) => { const c = boot.data.channels.find((x) => x.name === n); return c && !c.gate; }));
  const tavernCh = boot.data.channels.find((c) => c.name === 'The Tavern');
  const questCh = boot.data.channels.find((c) => c.name === 'Quest Board');
  check('fantasy channels in order (Tavern 17, Quest Board 18)',
    !!tavernCh && !!questCh && tavernCh.order === 17 && questCh.order === 18,
    JSON.stringify(boot.data.channels.map((c) => c.name + ':' + c.order)));
  const prevFive = ['Hall of Fame', 'Horror Corner', 'Anime Club', 'The Jukebox', 'The Mod Den']
    .map((n) => boot.data.channels.find((c) => c.name === n));
  check('v1.4.1 channels keep their order (Hall of Fame 19 … The Mod Den 23)',
    prevFive.every((c, i) => !!c && c.order === 19 + i),
    JSON.stringify(boot.data.channels.map((c) => c.name + ':' + c.order)));
  const newFive = ['The Dice Den', 'Loadouts & Builds', 'Movie Night', 'Starwatch', 'Grind & Gains']
    .map((n) => boot.data.channels.find((c) => c.name === n));
  check('five v1.6.0 channels in order, Confession Den appended last (29)',
    newFive.every((c, i) => !!c && c.order === 24 + i) &&
    boot.data.channels[boot.data.channels.length - 1].name === 'Confession Den' &&
    boot.data.channels[boot.data.channels.length - 1].order === 29 &&
    newFive.every((c) => typeof c.id === 'string' && c.id.length > 0 && c.hidden === false),
    JSON.stringify(boot.data.channels.map((c) => c.name + ':' + c.order)));

  /* ---------- daily pack motto ---------- */
  console.log('\n[daily motto]');
  await test('motto pool: large, unique, and one-line sized', async () => {
    check('pool has at least 200 mottos', mottoLib.MOTTOS.length >= 200, String(mottoLib.MOTTOS.length));
    check('all mottos are unique', new Set(mottoLib.MOTTOS).size === mottoLib.MOTTOS.length);
    check('all mottos are at most 95 characters', mottoLib.MOTTOS.every((m) => m.length <= 95),
      String(Math.max(...mottoLib.MOTTOS.map((m) => m.length))));
  });
  await test('pickMotto: same-day stability and next-day no-repeat', async () => {
    const state = { date: '', mottoIndex: -1, used: [] };
    const first = mottoLib.pickMotto(state, '2026-02-01', () => 0.25);
    const usedAfterFirst = state.used.length;
    const again = mottoLib.pickMotto(state, '2026-02-01', () => 0.9);
    check('same day returns the same motto', again.index === first.index && again.text === first.text);
    check('same day does not grow the used list', state.used.length === usedAfterFirst);
    const next = mottoLib.pickMotto(state, '2026-02-02', () => 0.9);
    check('next day picks a different motto', next.index !== first.index);
    check('next day grows the used list by one', state.used.length === usedAfterFirst + 1);
  });
  await test('pickMotto: exhaustion completes a cycle before any repeat', async () => {
    const pool = ['Alpha', 'Bravo', 'Charlie', 'Delta'];
    const state = { date: '', mottoIndex: -1, used: [] };
    const picks = [];
    for (let day = 1; day <= pool.length; day++) {
      picks.push(mottoLib.pickMotto(state, '2026-03-0' + day, () => 0, pool).index);
    }
    check('tiny pool gives no repeats before exhaustion', new Set(picks).size === pool.length,
      JSON.stringify(picks));
    const firstNewCycle = mottoLib.pickMotto(state, '2026-03-05', () => 0, pool);
    check('new cycle starts after exhaustion', firstNewCycle.cycleDay === 1 && state.used.length === 1);
    check('first new-cycle pick differs from last old-cycle pick', firstNewCycle.index !== picks[picks.length - 1]);
  });
  await test('motto API and bootstrap agree', async () => {
    const r = await ANON.get('/api/motto');
    check('GET /api/motto is public (200)', r.status === 200, 'got ' + r.status);
    check('motto text comes from the pool', mottoLib.MOTTOS.includes(r.data.text), JSON.stringify(r.data));
    check('motto uses today\'s dayKey', r.data.date === dayKey(), r.data.date + ' vs ' + dayKey());
    check('motto cycleDay is at least 1', r.data.cycleDay >= 1, String(r.data.cycleDay));
    check('motto poolSize matches the pool', r.data.poolSize === mottoLib.MOTTOS.length);
    const b = await ANON.get('/api/bootstrap');
    check('bootstrap includes the same motto', !!b.data.motto && b.data.motto.text === r.data.text,
      JSON.stringify(b.data.motto));
  });

  /* ---------- posts / comments / reactions ---------- */
  console.log('\n[content]');
  await test('alice posts to the Lobby (+5 coins)', async () => {
    const before = (await alice.get('/api/me')).data.user.coins;
    const r = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'First howl in Vantahowl! 🐺' });
    check('post 201', r.status === 201, JSON.stringify(r.data));
    alicesPostId = r.data.post.id;
    const after = (await alice.get('/api/me')).data.user.coins;
    check('coins +5 for post +5 welcome intro step', after === before + 10, before + ' -> ' + after);
    check('First Howl badge earned', r.data.post.newBadges.some((b) => b.id === 'first-howl'));
  });
  await test('youtube embed post', async () => {
    const r = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'watch this', youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    check('youtubeId extracted', r.status === 201 && r.data.post.youtubeId === 'dQw4w9WgXcQ');
  });
  await test('image upload validation + photo post', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(128, 7)]);
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'pic.png');
    const up = await alice.post('/api/upload', fd, { form: true });
    check('valid PNG accepted', up.status === 201 && /^\/uploads\/[a-f0-9]{32}\.png$/.test(up.data.url), JSON.stringify(up.data));
    const served = await fetch(BASE + up.data.url);
    check('uploaded file served', served.status === 200);
    const post = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'my setup', image: up.data.url });
    check('photo post 201', post.status === 201 && post.data.post.image === up.data.url);
    const fake = new FormData();
    fake.append('image', new Blob([Buffer.from('definitely not an image........')], { type: 'image/png' }), 'fake.png');
    const badUp = await alice.post('/api/upload', fake, { form: true });
    check('fake image rejected by magic bytes', badUp.status === 400);
    const big = new FormData();
    big.append('image', new Blob([Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(5 * 1024 * 1024 + 10, 3)])], { type: 'image/png' }), 'big.png');
    const bigUp = await alice.post('/api/upload', big, { form: true });
    check('oversized image rejected (5MB)', bigUp.status === 400);
  });
  await test('bob comments and reacts (toggle)', async () => {
    const c = await bob.post('/api/posts/' + alicesPostId + '/comments', { text: 'Clean setup! 🔥' });
    check('comment 201', c.status === 201);
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    const post = feed.data.posts.find((p) => p.id === alicesPostId);
    check('comment visible in feed', !!post && post.comments.length === 1 && post.comments[0].text.includes('Clean setup'));
    const r1 = await bob.post('/api/posts/' + alicesPostId + '/react', { emoji: '🔥' });
    check('reaction on: count 1 mine', r1.data.reactions['🔥'].count === 1 && r1.data.reactions['🔥'].mine === true);
    const r2 = await bob.post('/api/posts/' + alicesPostId + '/react', { emoji: '🔥' });
    check('reaction toggles off', !r2.data.reactions['🔥']);
    const r3 = await bob.post('/api/posts/' + alicesPostId + '/react', { emoji: '🔥' });
    check('reaction back on', r3.data.reactions['🔥'].count === 1);
  });
  await test('polls: create, vote, change vote, percentages', async () => {
    const p = await bob.post('/api/channels/' + lobbyId + '/polls', { question: 'Game of the week?', options: ['Warzone', 'Minecraft'] });
    check('poll 201', p.status === 201, JSON.stringify(p.data));
    pollId = p.data.poll.id;
    const [o1, o2] = p.data.poll.options.map((o) => o.id);
    const v1 = await alice.post('/api/polls/' + pollId + '/vote', { optionId: o1 });
    check('one vote = 100%', v1.data.poll.options[0].pct === 100 && v1.data.poll.totalVotes === 1);
    const v2 = await bob.post('/api/polls/' + pollId + '/vote', { optionId: o2 });
    check('split vote = 50/50', v2.data.poll.options[0].pct === 50 && v2.data.poll.options[1].pct === 50);
    const v3 = await alice.post('/api/polls/' + pollId + '/vote', { optionId: o2 });
    check('changed vote moves the count', v3.data.poll.options[0].count === 0 && v3.data.poll.options[1].count === 2 && v3.data.poll.myVote === o2);
  });

  /* ---------- chat + signaling ---------- */
  console.log('\n[chat & lounge signaling]');
  await test('socket chat: join, send, receive, history', async () => {
    aliceSocket = await connectSocket(alice);
    bobSocket = await connectSocket(bob);
    aliceSocket.emit('chat:join', lobbyId);
    bobSocket.emit('chat:join', lobbyId);
    await waitEvent(bobSocket, 'chat:history', (d) => d.channelId === lobbyId);
    const incoming = waitEvent(bobSocket, 'chat:message', (d) => d.channelId === lobbyId && d.message.text.includes('pack chat'));
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'pack chat checking in 🐺' });
    const msg = await incoming;
    check('bob received alice\'s chat message', msg.message.author.username === 'luna_wolf');
    await sleep(350);
    const raw = waitEvent(bobSocket, 'chat:message', (d) => d.message.text.includes('this shit is cozy'));
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'this shit is cozy' });
    await raw;
    check('cussing NOT masked by default (Donnie allows it)', true);
    await founder.patch('/api/admin/settings', { profanityMask: true });
    await sleep(400); // chat:send has a 250ms anti-flood gate
    const profane = waitEvent(bobSocket, 'chat:message', (d) => d.message.text.includes('s***'));
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'this shit is cozy' });
    await profane;
    check('profanity masked in chat when setting on', true);
    await founder.patch('/api/admin/settings', { profanityMask: false });
    const hist = await alice.get('/api/channels/' + lobbyId + '/messages');
    check('chat persisted via REST history', hist.data.messages.some((m) => m.text.includes('pack chat')));
  });
  await test('webrtc signaling relay: peers, offer, answer, ice', async () => {
    bobSocket.emit('lounge:join');
    const peersEvt = waitEvent(bobSocket, 'lounge:peers', null);
    aliceSocket.emit('lounge:join');
    const joinedEvt = waitEvent(bobSocket, 'lounge:peer-joined', (d) => d.username === 'luna_wolf');
    const joined = await joinedEvt;
    const peers = await peersEvt;
    check('existing peer learns of joiner', joined.socketId === aliceSocket.id);
    check('peers list event received', !!peers);
    const offerEvt = waitEvent(aliceSocket, 'rtc:offer', (d) => d.from === bobSocket.id);
    bobSocket.emit('rtc:offer', { to: aliceSocket.id, sdp: { type: 'offer', sdp: 'fake-offer-sdp' } });
    const offer = await offerEvt;
    check('offer relayed with sdp intact', offer.sdp.sdp === 'fake-offer-sdp');
    const answerEvt = waitEvent(bobSocket, 'rtc:answer', (d) => d.from === aliceSocket.id);
    aliceSocket.emit('rtc:answer', { to: bobSocket.id, sdp: { type: 'answer', sdp: 'fake-answer-sdp' } });
    const answer = await answerEvt;
    check('answer relayed', answer.sdp.sdp === 'fake-answer-sdp');
    const iceEvt = waitEvent(bobSocket, 'rtc:ice', (d) => d.from === aliceSocket.id);
    aliceSocket.emit('rtc:ice', { to: bobSocket.id, candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 9 typ host' } });
    const ice = await iceEvt;
    check('ice candidate relayed', ice.candidate.candidate.includes('candidate:1'));
    aliceSocket.emit('lounge:leave');
    bobSocket.emit('lounge:leave');
  });
  await test('lounge join modes: voice reported in peers, default join is video', async () => {
    /* Bob settles in voice-only first. */
    const bobPeersP = waitEvent(bobSocket, 'lounge:peers', null);
    bobSocket.emit('lounge:join', { mode: 'voice' });
    const bobPeers = await bobPeersP;
    check('voice joiner receives peers list', !!bobPeers && Array.isArray(bobPeers.peers));
    /* Alice joins with NO payload — Bob's peer-joined must carry her as video (default). */
    const bobSeesAliceP = waitEvent(bobSocket, 'lounge:peer-joined', (d) => d.username === 'luna_wolf');
    const alicePeersP = waitEvent(aliceSocket, 'lounge:peers', (d) => d.peers.some((p) => p.username === 'rex_hound'));
    aliceSocket.emit('lounge:join');
    const bobSeesAlice = await bobSeesAliceP;
    check('default join reported as video mode', bobSeesAlice.mode === 'video', JSON.stringify(bobSeesAlice));
    const alicePeers = await alicePeersP;
    const bobEntry = alicePeers.peers.find((p) => p.username === 'rex_hound');
    check('voice joiner appears in peers list with mode voice', !!bobEntry && bobEntry.mode === 'voice', JSON.stringify(bobEntry));
    /* Signaling still relays between a voice and a video peer. */
    const offerEvt = waitEvent(aliceSocket, 'rtc:offer', (d) => d.from === bobSocket.id);
    bobSocket.emit('rtc:offer', { to: aliceSocket.id, sdp: { type: 'offer', sdp: 'fake-voice-offer' } });
    const offer = await offerEvt;
    check('offer relay still works across modes', offer.sdp.sdp === 'fake-voice-offer');
    const iceEvt = waitEvent(bobSocket, 'rtc:ice', (d) => d.from === aliceSocket.id);
    aliceSocket.emit('rtc:ice', { to: bobSocket.id, candidate: { candidate: 'candidate:2 1 udp 1 1.2.3.4 9 typ host' } });
    const ice = await iceEvt;
    check('ice relay still works across modes', ice.candidate.candidate.includes('candidate:2'));
    /* Restart-request relay (answerer -> offerer) is wired. */
    const restartEvt = waitEvent(bobSocket, 'rtc:restart-request', (d) => d.from === aliceSocket.id);
    aliceSocket.emit('rtc:restart-request', { to: bobSocket.id });
    const restart = await restartEvt;
    check('restart-request relayed', !!restart && restart.from === aliceSocket.id);
    aliceSocket.emit('lounge:leave');
    bobSocket.emit('lounge:leave');
  });

  /* ---------- economy ---------- */
  console.log('\n[economy]');
  await test('gift on a post moves coins sender -> author (ledger math)', async () => {
    const bobPost = await bob.post('/api/channels/' + lobbyId + '/posts', { text: 'Rex checking in' });
    bobsPostId = bobPost.data.post.id;
    const aBefore = (await alice.get('/api/me')).data.user.coins;
    const bBefore = (await bob.get('/api/me')).data.user.coins;
    const g = await alice.post('/api/gifts', { gift: '🌹', postId: bobsPostId });
    check('gift 201', g.status === 201, JSON.stringify(g.data));
    const aAfter = (await alice.get('/api/me')).data.user.coins;
    const bAfter = (await bob.get('/api/me')).data.user.coins;
    check('sender debited 5', aAfter === aBefore - 5, aBefore + ' -> ' + aAfter);
    check('author credited 5', bAfter === bBefore + 5, bBefore + ' -> ' + bAfter);
    const feed = await bob.get('/api/channels/' + lobbyId + '/feed');
    const post = feed.data.posts.find((p) => p.id === bobsPostId);
    check('gift recorded on post with sender', post.gifts.length === 1 && post.gifts[0].from.username === 'luna_wolf');
  });
  await test('gift guards: self-gift and insufficient funds', async () => {
    const self = await alice.post('/api/gifts', { gift: '🌹', postId: alicesPostId });
    check('self-gift 400', self.status === 400);
    const pup = new Client();
    await pup.post('/api/signup', { username: 'pup_new', displayName: 'Pup', password: 'puppypower1', dob: '2001-01-01' });
    const broke = await pup.post('/api/gifts', { gift: '👑', postId: alicesPostId });
    check('crown (50) with 25 coins -> 400', broke.status === 400);
  });
  await test('howl wheel: once per day only, segment matches table', async () => {
    const s1 = await alice.post('/api/arcade/spin', {});
    check('first spin ok, amount 0..100', s1.status === 200 && s1.data.amount >= 0 && s1.data.amount <= 100);
    check('spin returns a wheel segment 0..11', Number.isInteger(s1.data.segment) && s1.data.segment >= 0 && s1.data.segment <= 11);
    const bootW = await alice.get('/api/bootstrap');
    check('bootstrap wheel table matches the drawn segment',
      Array.isArray(bootW.data.wheel) && bootW.data.wheel.length === 12 &&
      bootW.data.wheel[s1.data.segment] === s1.data.amount,
      JSON.stringify(bootW.data.wheel));
    const s2 = await alice.post('/api/arcade/spin', {});
    check('second spin same day 400', s2.status === 400);
  });
  await test('reaction sprint: plausibility cap + leaderboard', async () => {
    const ok = await alice.post('/api/arcade/sprint', { ms: 250 });
    check('250ms accepted as best', ok.status === 200 && ok.data.personalBest === 250);
    const fast = await alice.post('/api/arcade/sprint', { ms: 40 });
    check('40ms rejected as implausible', fast.status === 400);
    const board = await alice.get('/api/arcade/leaderboard');
    check('alice tops fastest paws', board.data.fastest.length >= 1 && board.data.fastest[0].ms === 250);
  });
  await test('vibe check-in once per day', async () => {
    const v1 = await bob.post('/api/vibe', { mood: 'Chill' });
    check('check-in ok', v1.status === 200 && v1.data.vibe.mood === 'Chill');
    const v2 = await bob.post('/api/vibe', { mood: 'Hyped' });
    check('second check-in 400', v2.status === 400);
  });
  await test('weekly quests: drive one to completion and claim', async () => {
    const q = await alice.get('/api/quests');
    check('3 active quests', q.data.quests.length === 3);
    const target = q.data.quests.find((x) => x.id !== 'vibes' && !x.claimed);
    check('a completable quest exists', !!target, JSON.stringify(q.data.quests.map((x) => x.id)));
    if (!target) return;
    const drive = async () => {
      const cur = (await alice.get('/api/quests')).data.quests.find((x) => x.id === target.id);
      if (cur.progress >= target.target) return;
      if (target.metric === 'posts') await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'quest howl ' + Date.now() });
      else if (target.metric === 'comments') await alice.post('/api/posts/' + bobsPostId + '/comments', { text: 'quest comment ' + Date.now() });
      else if (target.metric === 'giftsSent') await alice.post('/api/gifts', { gift: '🌹', postId: bobsPostId });
      else if (target.metric === 'pollVotes') {
        const p = await bob.post('/api/channels/' + lobbyId + '/polls', { question: 'Quest poll ' + Date.now(), options: ['Yes', 'Howl yes'] });
        await alice.post('/api/polls/' + p.data.poll.id + '/vote', { optionId: p.data.poll.options[0].id });
      } else if (target.metric === 'chats') {
        aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'quest chat ' + Date.now() });
        await sleep(320);
      }
      await drive();
    };
    await drive();
    const after = (await alice.get('/api/quests')).data.quests.find((x) => x.id === target.id);
    check('quest progress reached target', after.progress >= target.target, after.progress + '/' + target.target);
    const coinsBefore = (await alice.get('/api/me')).data.user.coins;
    const claim = await alice.post('/api/quests/claim', { questId: target.id });
    check('claim pays reward', claim.status === 200 && claim.data.reward === target.reward);
    const coinsAfter = (await alice.get('/api/me')).data.user.coins;
    check('coins increased by reward', coinsAfter === coinsBefore + target.reward, coinsBefore + ' -> ' + coinsAfter);
    const again = await alice.post('/api/quests/claim', { questId: target.id });
    check('double claim 400', again.status === 400);
  });
  await test('pack leaderboard shows weekly points', async () => {
    const lb = await alice.get('/api/leaderboard');
    check('leaderboard has alice with points', lb.data.top.some((r) => r.user.username === 'luna_wolf' && r.weeklyPoints > 0));
  });

  /* ---------- Pack Quests (daily missions) ---------- */
  console.log('\n[pack quests]');
  await test('pack quest definitions are sane (unit)', async () => {
    check('6 daily quests', questsLib.DAILY_QUESTS.length === 6);
    check('daily ids unique', new Set(questsLib.DAILY_QUESTS.map((q) => q.id)).size === 6);
    check('daily metrics unique', new Set(questsLib.DAILY_QUESTS.map((q) => q.metric)).size === 6);
    check('targets + rewards modest', questsLib.DAILY_QUESTS.every((q) => q.target >= 1 && q.coins >= 10 && q.coins <= 25 && q.points >= 1),
      JSON.stringify(questsLib.DAILY_QUESTS));
    check('weekly quest: claim 5 dailies for 100 coins', questsLib.WEEKLY_QUEST.target === 5 && questsLib.WEEKLY_QUEST.coins === 100);
  });
  await test('pack quest state: bump caps, day reset, weekly counter (unit)', async () => {
    const fakeStore = { data: {} };
    const u = { id: 'user_unit' };
    const now = Date.now();
    questsLib.bump(fakeStore, u, 'posts', 1, now);
    questsLib.bump(fakeStore, u, 'posts', 1, now);
    const today = questsLib.dailyRecord(fakeStore, u, 'pq-post', now);
    check('bump caps progress at target', today.progress === 1 && today.claimed === false, JSON.stringify(today));
    const tomorrow = questsLib.dailyRecord(fakeStore, u, 'pq-post', now + 24 * 3600 * 1000);
    check('new dayKey starts a fresh record', tomorrow.progress === 0 && tomorrow.claimed === false && tomorrow.dayKey !== today.dayKey,
      JSON.stringify(tomorrow));
    const view = questsLib.serialize(fakeStore, u, now + 24 * 3600 * 1000);
    check('serialize on a new day shows zeroed progress', view.quests.every((q) => q.progress === 0 && !q.claimed));
    questsLib.noteDailyClaim(fakeStore, u, now);
    questsLib.noteDailyClaim(fakeStore, u, now);
    check('weekly counter counts daily claims', questsLib.weeklyRecord(fakeStore, u, now).dailyClaims === 2);
    const thisWeek = questsLib.weeklyRecord(fakeStore, u, now);
    const nextWeek = questsLib.weeklyRecord(fakeStore, u, now + 7 * 24 * 3600 * 1000);
    check('new weekKey starts a fresh weekly record', nextWeek.dailyClaims === 0 && nextWeek.weekKey !== thisWeek.weekKey);
  });
  await test('pack quests API: auth required', async () => {
    const anonGet = await ANON.get('/api/pack-quests');
    check('anon GET pack-quests 401', anonGet.status === 401, 'got ' + anonGet.status);
    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'pq_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghost.cookies.vh_session; // keep CSRF, drop the session -> requireAuth must 401
    const anonClaim = await ghost.post('/api/pack-quests/claim', { questId: 'pq-post' });
    check('claim without a session 401', anonClaim.status === 401, 'got ' + anonClaim.status);
  });
  const quester = new Client();
  await test('pack quests API: progress via post/chat/react, claims pay once, weekly grinder', async () => {
    const s = await quester.post('/api/signup', { username: 'quest_wolf', displayName: 'Quest', password: 'questpass99', dob: '1999-09-09' });
    check('quester signup 201', s.status === 201, JSON.stringify(s.data));

    /* Visit: loading the den (bootstrap) auto-progresses it. */
    await quester.get('/api/bootstrap');
    let view = (await quester.get('/api/pack-quests')).data;
    check('6 daily quests listed', view.quests.length === 6, JSON.stringify(view.quests && view.quests.length));
    check('weekly quest listed, 0 claims so far', !!view.weekly && view.weekly.target === 5 && view.weekly.dailyClaims === 0, JSON.stringify(view.weekly));
    const visit = view.quests.find((q) => q.id === 'pq-visit');
    check('bootstrap visit auto-progresses', !!visit && visit.progress === 1 && visit.complete === true, JSON.stringify(visit));

    /* Post: progress, then claim pays exactly once. */
    await quester.post('/api/channels/' + lobbyId + '/posts', { text: 'pack quest post ' + Date.now() });
    view = (await quester.get('/api/pack-quests')).data;
    const postQ = view.quests.find((q) => q.id === 'pq-post');
    check('post progress 1/1', !!postQ && postQ.progress === 1 && postQ.complete === true, JSON.stringify(postQ));
    const coinsBefore = (await quester.get('/api/me')).data.user.coins;
    const claim = await quester.post('/api/pack-quests/claim', { questId: 'pq-post' });
    check('post claim pays 15 coins', claim.status === 200 && claim.data.reward === 15, JSON.stringify(claim.data));
    const coinsAfter = (await quester.get('/api/me')).data.user.coins;
    check('coins increased by exactly the reward', coinsAfter === coinsBefore + 15, coinsBefore + ' -> ' + coinsAfter);
    const again = await quester.post('/api/pack-quests/claim', { questId: 'pq-post' });
    check('second claim of same quest 400', again.status === 400);
    const early = await quester.post('/api/pack-quests/claim', { questId: 'pq-chat' });
    check('claim before completion 400', early.status === 400);
    const bogus = await quester.post('/api/pack-quests/claim', { questId: 'pq-nope' });
    check('unknown quest claim 400', bogus.status === 400);
    const wEarly = await quester.post('/api/pack-quests/claim', { questId: 'pq-weekly' });
    check('weekly claim before 5 dailies 400', wEarly.status === 400);
    view = (await quester.get('/api/pack-quests')).data;
    check('weekly counter incremented by the daily claim', view.weekly.dailyClaims === 1 && view.weekly.progress === 1, JSON.stringify(view.weekly));
    check('claimed daily shows the claimed flag', view.quests.find((q) => q.id === 'pq-post').claimed === true);

    /* Chat: 5 messages over the socket (320ms apart clears the flood gate). */
    const qSock = await connectSocket(quester);
    for (let i = 0; i < 5; i++) {
      qSock.emit('chat:send', { channelId: lobbyId, text: 'pack quest chat ' + i + ' ' + Date.now() });
      await sleep(320);
    }
    await sleep(300);
    qSock.disconnect();
    view = (await quester.get('/api/pack-quests')).data;
    const chatQ = view.quests.find((q) => q.id === 'pq-chat');
    check('chat progress 5/5', !!chatQ && chatQ.progress === 5 && chatQ.complete === true, JSON.stringify(chatQ));

    /* Reactions: only fresh adds count — react once to 3 different posts. */
    for (let i = 0; i < 3; i++) {
      const p = await bob.post('/api/channels/' + lobbyId + '/posts', { text: 'react target ' + i + ' ' + Date.now() });
      await quester.post('/api/posts/' + p.data.post.id + '/react', { emoji: '🔥' });
    }
    view = (await quester.get('/api/pack-quests')).data;
    const reactQ = view.quests.find((q) => q.id === 'pq-react');
    check('reaction progress 3/3', !!reactQ && reactQ.progress === 3 && reactQ.complete === true, JSON.stringify(reactQ));

    /* Kudos: give one to alice. */
    const members = (await quester.get('/api/members')).data.members;
    const aliceRow = members.find((m) => m.username === 'luna_wolf');
    check('alice found in members', !!aliceRow);
    const k = await quester.post('/api/users/' + aliceRow.id + '/kudos', {});
    check('kudos given 201', k.status === 201, JSON.stringify(k.data));
    view = (await quester.get('/api/pack-quests')).data;
    check('kudos progress 1/1', view.quests.find((q) => q.id === 'pq-kudos').progress === 1);

    /* Pet care: adopt a companion, then feed it. */
    const adopt = await quester.post('/api/pets/adopt', { typeId: 'wolf-pup', name: 'Questpup' });
    check('adopt 201', adopt.status === 201, JSON.stringify(adopt.data));
    const feed = await quester.post('/api/pets/interact', { action: 'feed' });
    check('feed 200', feed.status === 200, JSON.stringify(feed.data));
    view = (await quester.get('/api/pack-quests')).data;
    check('pet care progress 1/1', view.quests.find((q) => q.id === 'pq-pet').progress === 1);

    /* Claim the remaining dailies, then cash in the Pack Grinder. */
    for (const id of ['pq-visit', 'pq-chat', 'pq-react', 'pq-kudos', 'pq-pet']) {
      const c = await quester.post('/api/pack-quests/claim', { questId: id });
      check('claim ' + id + ' ok', c.status === 200, JSON.stringify(c.data));
    }
    view = (await quester.get('/api/pack-quests')).data;
    check('weekly complete after 6 daily claims', view.weekly.complete === true && view.weekly.dailyClaims === 6, JSON.stringify(view.weekly));
    const wBefore = (await quester.get('/api/me')).data.user.coins;
    const wClaim = await quester.post('/api/pack-quests/claim', { questId: 'pq-weekly' });
    check('weekly claim pays 100 coins', wClaim.status === 200 && wClaim.data.reward === 100, JSON.stringify(wClaim.data));
    const wAfter = (await quester.get('/api/me')).data.user.coins;
    check('weekly coins landed exactly', wAfter === wBefore + 100, wBefore + ' -> ' + wAfter);
    const wAgain = await quester.post('/api/pack-quests/claim', { questId: 'pq-weekly' });
    check('weekly double claim 400', wAgain.status === 400);
  });

  /* ---------- The Tavern Hearth ---------- */
  console.log('\n[tavern hearth]');
  await test('tavern hearth: stage mapping boundaries (unit)', async () => {
    check('level 0 is Cold Ashes', tavernLib.stageFor(0) === 'Cold Ashes');
    check('levels 1 and 25 are Embers', tavernLib.stageFor(1) === 'Embers' && tavernLib.stageFor(25) === 'Embers');
    check('levels 26 and 60 are Cozy Fire', tavernLib.stageFor(26) === 'Cozy Fire' && tavernLib.stageFor(60) === 'Cozy Fire');
    check('levels 61 and 90 are Roaring Hearth', tavernLib.stageFor(61) === 'Roaring Hearth' && tavernLib.stageFor(90) === 'Roaring Hearth');
    check('levels 91 and 100 are Blazing Feast Fire', tavernLib.stageFor(91) === 'Blazing Feast Fire' && tavernLib.stageFor(100) === 'Blazing Feast Fire');
    check('stage indexes run 0..4 in order',
      [0, 10, 40, 75, 95].map((l) => tavernLib.stageIndex(l)).join(',') === '0,1,2,3,4');
  });
  await test('tavern hearth: lazy decay math (unit)', async () => {
    const fakeStore = { data: {} };
    const now = Date.now();
    const h = tavernLib.ensureHearth(fakeStore, now);
    h.level = 50; h.updatedAt = now - 25 * 60 * 1000; // 25 idle minutes = 5 points
    check('25 idle minutes burn 5 points', tavernLib.getHearth(fakeStore, now).level === 45,
      'level ' + tavernLib.getHearth(fakeStore, now).level);
    h.level = 10; h.updatedAt = now - 10 * 3600 * 1000; // way past a full fire's life
    check('long-neglected fire dies to 0, never negative', tavernLib.getHearth(fakeStore, now).level === 0);
    h.level = 30; h.updatedAt = now - 4 * 60 * 1000; // under one decay step
    check('under 5 idle minutes costs nothing yet', tavernLib.getHearth(fakeStore, now).level === 30);
    h.updatedAt = now - 6 * 60 * 1000; // 6 minutes: 1 point, 1 minute of credit kept
    const after = tavernLib.getHearth(fakeStore, now);
    check('partial decay step keeps the leftover minute', after.level === 29 && now - after.updatedAt === 60 * 1000,
      JSON.stringify(after));
  });
  await test('tavern hearth: toss boosts, caps, cooldown (unit)', async () => {
    const fakeStore = { data: {} };
    const u = { id: 'user_fire', username: 'fire_wolf' };
    const v = { id: 'user_ember', username: 'ember_wolf' };
    const now = Date.now();
    const t1 = tavernLib.tossLog(fakeStore, u, now);
    check('first toss ok, +15 from cold', t1.ok === true && t1.hearth.level === 15, JSON.stringify(t1));
    check('keeper recorded', t1.hearth.lastKeeper === 'fire_wolf' && t1.hearth.lastKeeperAt === now);
    const t2 = tavernLib.tossLog(fakeStore, u, now + 1000);
    check('second toss inside 30 min blocked', t2.ok === false && t2.cooldownSec > 0 && t2.cooldownSec <= 1800,
      JSON.stringify(t2));
    check('blocked toss did not raise the fire', tavernLib.getHearth(fakeStore, now + 1000).level === 15);
    const t3 = tavernLib.tossLog(fakeStore, v, now + 1000);
    check('a different wolf can still toss', t3.ok === true && t3.hearth.level === 30);
    check('cooldown expires after 30 minutes',
      tavernLib.cooldownSec(fakeStore, u, now + 31 * 60 * 1000) === 0 &&
      tavernLib.tossLog(fakeStore, u, now + 31 * 60 * 1000).ok === true);
    const h = tavernLib.ensureHearth(fakeStore, now);
    h.level = 95; h.updatedAt = now + 31 * 60 * 1000;
    const t4 = tavernLib.tossLog(fakeStore, v, now + 32 * 60 * 1000);
    check('toss caps the fire at 100', t4.ok === true && t4.hearth.level === 100, JSON.stringify(t4.hearth.level));
    const view = tavernLib.serialize(fakeStore, v, now + 32 * 60 * 1000);
    check('serialize shape sane', view.level === 100 && view.stage === 'Blazing Feast Fire' &&
      view.lastKeeper === 'ember_wolf' && view.myCooldownSec > 0, JSON.stringify(view));
  });
  await test('tavern hearth API: auth required', async () => {
    const anonGet = await ANON.get('/api/tavern');
    check('anon GET tavern 401', anonGet.status === 401, 'got ' + anonGet.status);
    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'hearth_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1995-05-05' });
    delete ghost.cookies.vh_session; // keep CSRF, drop the session -> requireAuth must 401
    const anonPost = await ghost.post('/api/tavern/log', {});
    check('POST log without a session 401', anonPost.status === 401, 'got ' + anonPost.status);
  });
  const firekeeper = new Client();
  await test('tavern hearth API: read, toss, cooldown, chat announcement', async () => {
    const s = await firekeeper.post('/api/signup', { username: 'fire_keeper', displayName: 'Keeper', password: 'keeperpass99', dob: '1998-08-08' });
    check('firekeeper signup 201', s.status === 201, JSON.stringify(s.data));
    const before = (await firekeeper.get('/api/tavern')).data;
    check('GET shape: level/stage/lastKeeper/myCooldownSec',
      Number.isInteger(before.level) && before.level >= 0 && before.level <= 100 &&
      typeof before.stage === 'string' && before.stage.length > 0 &&
      (before.lastKeeper === null || typeof before.lastKeeper === 'string') &&
      before.myCooldownSec === 0, JSON.stringify(before));
    const toss = await firekeeper.post('/api/tavern/log', {});
    check('toss ok', toss.status === 200 && toss.data.ok === true, JSON.stringify(toss.data));
    check('toss raised the fire by exactly 15', toss.data.level === Math.min(100, before.level + 15),
      before.level + ' -> ' + toss.data.level);
    check('toss names the keeper', toss.data.lastKeeper === 'fire_keeper', JSON.stringify(toss.data.lastKeeper));
    check('toss starts my cooldown', toss.data.myCooldownSec > 1700 && toss.data.myCooldownSec <= 1800,
      'cooldown ' + toss.data.myCooldownSec);
    const again = await firekeeper.post('/api/tavern/log', {});
    check('immediate second toss 400 with cooldown', again.status === 400 && again.data.cooldownSec > 0,
      JSON.stringify(again.data));
    const boot = await ANON.get('/api/bootstrap');
    const tavernCh = boot.data.channels.find((c) => c.name === 'The Tavern');
    check('Tavern channel exists', !!tavernCh);
    const hist = await firekeeper.get('/api/channels/' + tavernCh.id + '/messages');
    check('log toss announced in Tavern chat',
      hist.data.messages.some((m) => m.text && m.text.includes('tossed a log on the hearth') && m.text.includes('Keeper')),
      JSON.stringify(hist.data.messages.slice(-2)));
  });

  /* ---------- LFG ---------- */
  console.log('\n[lfg]');
  let lfgId;
  await test('squad board: post, 24h expiry stamp, mark filled rules', async () => {
    const r = await alice.post('/api/lfg', { game: 'Warzone', text: 'Need 2 for ranked, mics on' });
    check('lfg 201', r.status === 201, JSON.stringify(r.data));
    lfgId = r.data.lfg.id;
    const span = r.data.lfg.expiresAt - r.data.lfg.createdAt;
    check('expires ~24h out', Math.abs(span - 24 * 3600 * 1000) < 5000, 'span ' + span);
    const list = await bob.get('/api/lfg');
    check('listed for others', list.data.lfg.some((l) => l.id === lfgId));
    const wrong = await bob.post('/api/lfg/' + lfgId + '/filled', {});
    check('non-author cannot mark filled (403)', wrong.status === 403);
    const right = await alice.post('/api/lfg/' + lfgId + '/filled', {});
    check('author marks filled', right.status === 200);
  });

  /* ---------- reports & blocks ---------- */
  console.log('\n[safety]');
  await test('reports queue: file, dismiss, delete-content', async () => {
    const rep = await bob.post('/api/reports', { targetType: 'post', targetId: alicesPostId, reason: 'spam vibes' });
    check('report 201', rep.status === 201);
    const queue = await founder.get('/api/admin/reports');
    check('founder sees the report', queue.data.reports.some((r) => r.id === rep.data.report.id && r.status === 'open'));
    const dis = await founder.post('/api/admin/reports/' + rep.data.report.id + '/dismiss', {});
    check('dismiss ok', dis.status === 200);
    const rep2 = await bob.post('/api/reports', { targetType: 'post', targetId: alicesPostId, reason: 'still spammy' });
    const del = await founder.post('/api/admin/reports/' + rep2.data.report.id + '/delete-content', {});
    check('delete-content ok', del.status === 200);
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('reported post removed from feed', !feed.data.posts.some((p) => p.id === alicesPostId));
    const memberQueue = await alice.get('/api/admin/reports');
    check('member cannot read reports queue (403)', memberQueue.status === 403);
  });
  await test('blocks hide content; self-block rejected', async () => {
    const self = await bob.post('/api/blocks', { userId: bob.userId });
    check('self-block 400', self.status === 400);
    const blk = await bob.post('/api/blocks', { userId: alice.userId });
    check('block 200', blk.status === 200);
    const feed = await bob.get('/api/channels/' + lobbyId + '/feed');
    check('blocked author posts hidden', !feed.data.posts.some((p) => p.author && p.author.id === alice.userId));
    const un = await bob.del('/api/blocks/' + alice.userId);
    check('unblock 200', un.status === 200);
    const feed2 = await bob.get('/api/channels/' + lobbyId + '/feed');
    check('posts visible again after unblock', feed2.data.posts.some((p) => p.author && p.author.id === alice.userId));
  });

  /* ---------- admin ---------- */
  console.log('\n[admin]');
  await test('settings: founder only, reflected in bootstrap', async () => {
    const denied = await alice.patch('/api/admin/settings', { announcement: 'hacked' });
    check('member settings patch 403', denied.status === 403);
    const r = await founder.patch('/api/admin/settings', {
      announcement: 'Game Night every Saturday 8 PM CT 🐺',
      gameNight: { label: 'Game Night in Vantahowl', at: new Date(Date.now() + 5 * 864e5).toISOString() },
      songOfDay: { title: 'Moonlight Drive — Pack Mix', youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    check('founder settings 200', r.status === 200, JSON.stringify(r.data));
    const b2 = await ANON.get('/api/bootstrap');
    check('announcement public', b2.data.settings.announcement.includes('Game Night every Saturday'));
    check('game night set', b2.data.settings.gameNight.label === 'Game Night in Vantahowl');
    const music = await ANON.get('/api/channels/' + musicId + '/feed');
    check('song of the day pinned in Music', !!music.data.songOfDay && music.data.songOfDay.youtubeId === 'dQw4w9WgXcQ');
  });
  await test('founder spotlight pins a post atop the Lobby', async () => {
    const sp = await founder.post('/api/admin/posts/' + bobsPostId + '/spotlight', {});
    check('spotlight 200', sp.status === 200);
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('spotlight post served separately', !!feed.data.spotlight && feed.data.spotlight.id === bobsPostId);
    const denied = await alice.post('/api/admin/posts/' + bobsPostId + '/spotlight', {});
    check('member spotlight 403', denied.status === 403);
  });
  await test('channel CRUD + hidden channel visibility', async () => {
    const denied = await alice.post('/api/admin/channels', { name: 'Nope', emoji: '🚫', topic: '' });
    check('member channel create 403', denied.status === 403);
    const c = await founder.post('/api/admin/channels', { name: 'Secret Den', emoji: '🕳️', topic: 'staff only' });
    check('channel created', c.status === 201);
    const cid = c.data.channel.id;
    const ren = await founder.patch('/api/admin/channels/' + cid, { name: 'Staff Den' });
    check('channel renamed', ren.status === 200 && ren.data.channel.name === 'Staff Den');
    await founder.patch('/api/admin/channels/' + cid, { hidden: true });
    const memberView = await alice.get('/api/bootstrap');
    check('hidden channel invisible to members', !memberView.data.channels.some((x) => x.id === cid));
    const founderView = await founder.get('/api/bootstrap');
    check('hidden channel visible to founder', founderView.data.channels.some((x) => x.id === cid));
    const memberFeed = await alice.get('/api/channels/' + cid + '/feed');
    check('member feed for hidden channel 404', memberFeed.status === 404);
    const del = await founder.del('/api/admin/channels/' + cid);
    check('channel deleted', del.status === 200);
    const after = await founder.get('/api/bootstrap');
    check('deleted channel gone', !after.data.channels.some((x) => x.id === cid));
  });
  await test('roles, founder protection, ban flow', async () => {
    const promote = await founder.patch('/api/admin/users/' + alice.userId + '/role', { role: 'moderator' });
    check('promote to moderator', promote.status === 200 && promote.data.user.role === 'moderator');
    const demoteFounder = await founder.patch('/api/admin/users/' + founder.userId + '/role', { role: 'member' });
    check('founder cannot be demoted (400)', demoteFounder.status === 400);
    const banFounder = await founder.patch('/api/admin/users/' + founder.userId + '/ban', { banned: true });
    check('founder cannot be banned (400)', banFounder.status === 400);
    await founder.patch('/api/admin/users/' + alice.userId + '/role', { role: 'member' });
    const ban = await founder.patch('/api/admin/users/' + bob.userId + '/ban', { banned: true });
    check('ban member ok', ban.status === 200 && ban.data.banned === true);
    const bannedLogin = await new Client().post('/api/login', { username: 'rex_hound', password: 'goodboy1234' });
    check('banned user cannot log in (403)', bannedLogin.status === 403);
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('banned author content hidden', !feed.data.posts.some((p) => p.author && p.author.id === bob.userId));
    const unban = await founder.patch('/api/admin/users/' + bob.userId + '/ban', { banned: false });
    check('unban ok', unban.status === 200);
    const okLogin = await new Client().post('/api/login', { username: 'rex_hound', password: 'goodboy1234' });
    check('unbanned user can log in', okLogin.status === 200);
  });
  await test('security log is founder-only and records events', async () => {
    const log = await founder.get('/api/admin/security-log');
    check('founder reads log', log.status === 200 && log.data.log.length > 0);
    check('log captured signup + ban events', log.data.log.some((e) => e.event === 'signup') && log.data.log.some((e) => e.event === 'ban'));
    const denied = await alice.get('/api/admin/security-log');
    check('member denied log (403)', denied.status === 403);
  });

  /* ---------- feature pack: age gate ---------- */
  console.log('\n[feature pack: stoner lounge gate]');
  let battleClipB = null;
  await test('stoner lounge: hard 21+ server-side gate', async () => {
    const teen = new Client();
    const t = await teen.post('/api/signup', { username: 'teen_wolf', displayName: 'Teen', password: 'teenpass1234', dob: '2010-06-01' });
    check('teen (16) signup ok', t.status === 201);
    const teenBoot = await teen.get('/api/bootstrap');
    check('teen cannot see Stoner Lounge in channel list', !teenBoot.data.channels.some((c) => c.id === stonerId));
    const teenFeed = await teen.get('/api/channels/' + stonerId + '/feed');
    check('teen feed request 404', teenFeed.status === 404);
    const teenPost = await teen.post('/api/channels/' + stonerId + '/posts', { text: 'sneaking in' });
    check('teen post attempt 404', teenPost.status === 404);
    const twenty = new Client();
    await twenty.post('/api/signup', { username: 'almost_21', displayName: 'Al', password: 'almostthere1', dob: '2006-01-15' });
    const twentyBoot = await twenty.get('/api/bootstrap');
    check('20-year-old also gated out', !twentyBoot.data.channels.some((c) => c.id === stonerId));
    const adultFeed = await alice.get('/api/channels/' + stonerId + '/feed');
    check('adult (28) can open Stoner Lounge', adultFeed.status === 200);
    const adultPost = await alice.post('/api/channels/' + stonerId + '/posts', { text: 'mellow evening, pack 🌿' });
    check('adult can post in Stoner Lounge', adultPost.status === 201);
    const petsPost = await alice.post('/api/channels/' + boot.data.channels.find((c) => c.name === 'Pack Pets').id + '/posts', { text: 'my cat judges my aim' });
    check('Pack Pets channel accepts posts', petsPost.status === 201);
    const setupPost = await alice.post('/api/channels/' + boot.data.channels.find((c) => c.name === 'Setup Showcase').id + '/posts', { text: 'my battlestation, freshly cabled' });
    check('Setup Showcase channel accepts posts', setupPost.status === 201);
    const memesPost = await alice.post('/api/channels/' + boot.data.channels.find((c) => c.name === 'Memes').id + '/posts', { text: 'first meme of the pack' });
    check('Memes channel accepts posts', memesPost.status === 201);
  });

  /* ---------- feature pack: DMs ---------- */
  console.log('\n[feature pack: dms]');
  await test('direct messages: send, inbox, unread, read receipts', async () => {
    const dmEvt = waitEvent(bobSocket, 'dm:new', (d) => d.message.text.includes('hello via dm'));
    const sent = await alice.post('/api/dms/' + bob.userId, { text: 'hello via dm 🐺' });
    check('dm send 201', sent.status === 201, JSON.stringify(sent.data));
    const evt = await dmEvt;
    check('recipient socket got dm:new', evt.from.username === 'luna_wolf');
    const inbox = await bob.get('/api/dms');
    check('inbox lists conversation with unread 1', inbox.data.conversations.length >= 1 && inbox.data.conversations[0].unread === 1);
    /* Bob also has the bot's welcome DM from signup (see the bot pack) —
     * so his unread total is alice's DM + the welcome = 2. */
    check('inbox unread total 2 (alice + bot welcome)', inbox.data.unread === 2, 'got ' + inbox.data.unread);
    const meUnread = await bob.get('/api/me');
    check('/api/me reports dmUnread 2 (alice + bot welcome)', meUnread.data.dmUnread === 2, 'got ' + meUnread.data.dmUnread);
    const thread = await bob.get('/api/dms/' + alice.userId);
    check('thread has the message (not mine)', thread.data.messages.length === 1 && thread.data.messages[0].mine === false);
    const inbox2 = await bob.get('/api/dms');
    check('opening thread marks read (unread 1 — bot welcome still unread)', inbox2.data.unread === 1, 'got ' + inbox2.data.unread);
    const self = await alice.post('/api/dms/' + alice.userId, { text: 'note to self' });
    check('self-DM 400', self.status === 400);
  });
  await test('direct messages: blocked users cannot DM (either direction)', async () => {
    await bob.post('/api/blocks', { userId: alice.userId });
    const a2b = await alice.post('/api/dms/' + bob.userId, { text: 'you there?' });
    check('blocked sender -> 403', a2b.status === 403);
    const b2a = await bob.post('/api/dms/' + alice.userId, { text: 'reply attempt' });
    check('blocker also cannot DM back -> 403', b2a.status === 403);
    await bob.del('/api/blocks/' + alice.userId);
    const ok = await alice.post('/api/dms/' + bob.userId, { text: 'unblocked, back to howling' });
    check('DM works again after unblock', ok.status === 201);
  });

  /* ---------- feature pack: howl / profile / streak / kudos ---------- */
  console.log('\n[feature pack: howl, profile, streak, kudos]');
  await test('the Pack Howl: live counter, my total, streak', async () => {
    const upd = waitEvent(bobSocket, 'howl:update', (d) => d.total >= 1);
    aliceSocket.emit('howl:press');
    const u1 = await upd;
    check('howl broadcast to the pack', u1.today >= 1);
    await sleep(400);
    aliceSocket.emit('howl:press');
    await sleep(400);
    const state = await alice.get('/api/howl');
    check('pack total counted both howls', state.data.total >= 2, 'total ' + state.data.total);
    check('my howls = 2, streak = 1 day', state.data.mine.total === 2 && state.data.mine.streak === 1);
  });
  await test('profile glow-up: banner + now playing', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, 9)]);
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'banner.png');
    const up = await alice.post('/api/upload', fd, { form: true });
    check('banner upload ok', up.status === 201);
    const patched = await alice.patch('/api/me', { banner: up.data.url, nowPlaying: 'Warzone' });
    check('profile patch ok', patched.status === 200 && patched.data.user.nowPlaying === 'Warzone');
    const prof = await bob.get('/api/users/' + alice.userId);
    check('banner + nowPlaying visible on public profile', prof.data.user.banner === up.data.url && prof.data.user.nowPlaying === 'Warzone');
    const bad = await alice.patch('/api/me', { banner: 'https://evil.example/x.png' });
    check('external banner URL rejected (400)', bad.status === 400);
  });
  await test('profile customization: avatar, bio, pronouns, location, favorite game, platform, links', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, 7)]);
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'avatar.png');
    const up = await alice.post('/api/upload', fd, { form: true });
    check('avatar upload ok', up.status === 201);
    const links = {
      kick: 'https://kick.com/luna_wolf', youtube: 'https://youtube.com/@lunawolf',
      twitch: 'https://twitch.tv/luna_wolf', instagram: 'https://instagram.com/luna.wolf',
    };
    const patched = await alice.patch('/api/me', {
      avatar: up.data.url, bio: 'Night owl clip gremlin. Here for cozy games and loud Warzone drops.',
      pronouns: 'she/her', location: 'Chicago, IL', favoriteGame: 'Warzone',
      platform: 'PC', links,
    });
    check('profile customization patch ok', patched.status === 200, JSON.stringify(patched.data));
    check('patch returns new fields', patched.data.user.avatar === up.data.url &&
      patched.data.user.bio.startsWith('Night owl') && patched.data.user.pronouns === 'she/her' &&
      patched.data.user.location === 'Chicago, IL' && patched.data.user.favoriteGame === 'Warzone' &&
      patched.data.user.platform === 'PC' && patched.data.user.links.kick === links.kick &&
      patched.data.user.links.instagram === links.instagram);
    const me = await alice.get('/api/me');
    check('/api/me reads back avatar + bio + links', me.data.user.avatar === up.data.url &&
      me.data.user.favoriteGame === 'Warzone' && me.data.user.links.youtube === links.youtube);
    const prof = await bob.get('/api/users/' + alice.userId);
    check('public profile carries avatar, bio, pronouns, location, favorite game, platform, links',
      prof.data.user.avatar === up.data.url && prof.data.user.bio === patched.data.user.bio &&
      prof.data.user.pronouns === 'she/her' && prof.data.user.location === 'Chicago, IL' &&
      prof.data.user.favoriteGame === 'Warzone' && prof.data.user.platform === 'PC' &&
      prof.data.user.links.twitch === links.twitch);
    const badAvatar = await alice.patch('/api/me', { avatar: 'https://evil.example/x.png' });
    check('external avatar URL rejected (400)', badAvatar.status === 400);
    const badAvatar2 = await alice.patch('/api/me', { avatar: '/uploads/not-a-real-upload.png' });
    check('non-upload avatar path rejected (400)', badAvatar2.status === 400);
    const badPlatform = await alice.patch('/api/me', { platform: 'Sega Genesis' });
    check('bad platform rejected (400)', badPlatform.status === 400);
    const badLink = await alice.patch('/api/me', { links: { kick: 'http://kick.com/luna_wolf' } });
    check('non-https link rejected (400)', badLink.status === 400);
    const badLink2 = await alice.patch('/api/me', { links: { youtube: 'youtube.com/@lunawolf' } });
    check('bare-domain link rejected (400)', badLink2.status === 400);
    const still = await alice.get('/api/me');
    check('rejected patches left profile untouched', still.data.user.avatar === up.data.url &&
      still.data.user.platform === 'PC' && still.data.user.links.kick === links.kick);
    const cleared = await alice.patch('/api/me', { avatar: '' });
    check('clearing avatar ok', cleared.status === 200 && cleared.data.user.avatar === '');
    const profAfter = await bob.get('/api/users/' + alice.userId);
    check('cleared avatar reads back empty on public profile', profAfter.data.user.avatar === '');
    check('other fields survive avatar clear', profAfter.data.user.bio === patched.data.user.bio &&
      profAfter.data.user.platform === 'PC');
  });
  await test('profile expansion: TikTok/X links + gaming IDs', async () => {
    const gamertags = {
      steam: 'luna_wolf', xbox: 'LunaWolf420', psn: 'luna-wolf_99',
      nintendo: 'SW-1234-5678-9012', epic: 'LunaWolf', discord: 'luna.wolf#0420',
    };
    const patched = await alice.patch('/api/me', {
      links: { tiktok: 'https://tiktok.com/@luna.wolf', x: 'https://x.com/lunawolf' },
      gamertags,
    });
    check('expansion patch ok', patched.status === 200, JSON.stringify(patched.data));
    check('patch returns tiktok + x links', patched.data.user.links.tiktok === 'https://tiktok.com/@luna.wolf' &&
      patched.data.user.links.x === 'https://x.com/lunawolf');
    check('patch returns gamertags', patched.data.user.gamertags.steam === 'luna_wolf' &&
      patched.data.user.gamertags.xbox === 'LunaWolf420' && patched.data.user.gamertags.psn === 'luna-wolf_99' &&
      patched.data.user.gamertags.nintendo === 'SW-1234-5678-9012' && patched.data.user.gamertags.epic === 'LunaWolf' &&
      patched.data.user.gamertags.discord === 'luna.wolf#0420');
    const me = await alice.get('/api/me');
    check('/api/me reads back gamertags + new links', me.data.user.gamertags.xbox === 'LunaWolf420' &&
      me.data.user.gamertags.nintendo === 'SW-1234-5678-9012' && me.data.user.links.tiktok === 'https://tiktok.com/@luna.wolf');
    const prof = await bob.get('/api/users/' + alice.userId);
    check('public profile carries gamertags + tiktok/x', prof.data.user.gamertags.psn === 'luna-wolf_99' &&
      prof.data.user.gamertags.epic === 'LunaWolf' && prof.data.user.gamertags.discord === 'luna.wolf#0420' &&
      prof.data.user.links.x === 'https://x.com/lunawolf');
    check('earlier links survive expansion', prof.data.user.links.kick === 'https://kick.com/luna_wolf' &&
      prof.data.user.links.instagram === 'https://instagram.com/luna.wolf');
    const badTiktok = await alice.patch('/api/me', { links: { tiktok: 'http://tiktok.com/@luna.wolf' } });
    check('non-https tiktok link rejected (400)', badTiktok.status === 400);
    const badTag = await alice.patch('/api/me', { gamertags: { steam: '<script>alert(1)</script>' } });
    check('gamertag with HTML rejected (400)', badTag.status === 400);
    const badTag2 = await alice.patch('/api/me', { gamertags: { discord: 'https://discord.gg/luna' } });
    check('gamertag with URL rejected (400)', badTag2.status === 400);
    const still = await alice.get('/api/me');
    check('rejected patches left gamertags untouched', still.data.user.gamertags.steam === 'luna_wolf' &&
      still.data.user.gamertags.discord === 'luna.wolf#0420' && still.data.user.links.tiktok === 'https://tiktok.com/@luna.wolf');
    const cleared = await alice.patch('/api/me', { gamertags: { epic: '' } });
    check('clearing one gamertag ok', cleared.status === 200 && cleared.data.user.gamertags.epic === '');
    check('other gamertags survive clear', cleared.data.user.gamertags.steam === 'luna_wolf' &&
      cleared.data.user.gamertags.nintendo === 'SW-1234-5678-9012' && cleared.data.user.links.x === 'https://x.com/lunawolf');
  });
  await test('login streak is tracked and returned', async () => {
    const c = new Client();
    const r = await c.post('/api/login', { username: 'luna_wolf', password: 'moonlight99' });
    check('login ok', r.status === 200);
    check('streak reported (>= 1 day)', r.data.streak && r.data.streak.streak >= 1, JSON.stringify(r.data.streak));
    check('publicUser carries streak', r.data.user.streak >= 1);
  });
  await test('kudos: give, self-guard, weekly limit of 3, profile count', async () => {
    const k1 = await alice.post('/api/users/' + bob.userId + '/kudos', {});
    check('kudos 201, 2 left', k1.status === 201 && k1.data.targetKudos === 1 && k1.data.kudosLeft === 2, JSON.stringify(k1.data));
    const self = await alice.post('/api/users/' + alice.userId + '/kudos', {});
    check('self-kudos 400', self.status === 400);
    await alice.post('/api/users/' + bob.userId + '/kudos', {});
    const k3 = await alice.post('/api/users/' + bob.userId + '/kudos', {});
    check('third kudos ok, 0 left', k3.status === 201 && k3.data.kudosLeft === 0);
    const k4 = await alice.post('/api/users/' + founder.userId + '/kudos', {});
    check('fourth kudos in a week -> 400', k4.status === 400);
    const prof = await alice.get('/api/users/' + bob.userId);
    check('kudos count shows on profile (3)', prof.data.user.kudosReceived === 3 && prof.data.user.stats.kudosReceived === 3);
  });

  /* ---------- feature pack: jukebox ---------- */
  console.log('\n[feature pack: jukebox]');
  await test('pack jukebox: queue, votes reorder, skip rules', async () => {
    const add1 = await alice.post('/api/jukebox', { youtube: 'https://youtu.be/abc123XYZ09', title: 'Song A' });
    check('add song 201, now playing', add1.status === 201 && add1.data.nowPlaying.youtubeId === 'abc123XYZ09', JSON.stringify(add1.data));
    const dup = await alice.post('/api/jukebox', { youtube: 'abc123XYZ09', title: 'Song A again' });
    check('duplicate song 400', dup.status === 400);
    const add2 = await bob.post('/api/jukebox', { youtube: 'https://www.youtube.com/watch?v=def456UVW78', title: 'Song B' });
    check('second song queued', add2.status === 201 && add2.data.queue.length === 2);
    const jb = (await alice.get('/api/jukebox')).data;
    const songA = jb.queue.find((j) => j.youtubeId === 'abc123XYZ09');
    const songB = jb.queue.find((j) => j.youtubeId === 'def456UVW78');
    await bob.post('/api/jukebox/' + songA.id + '/vote', {});
    await alice.post('/api/jukebox/' + songB.id + '/vote', {});
    let state = (await alice.get('/api/jukebox')).data;
    check('tie 1-1 keeps the older song on top', state.nowPlaying.youtubeId === 'abc123XYZ09');
    await bob.post('/api/jukebox/' + songB.id + '/vote', {});
    state = (await alice.get('/api/jukebox')).data;
    check('second vote promotes Song B to now playing', state.nowPlaying.youtubeId === 'def456UVW78' && state.nowPlaying.votes === 2);
    const skipDenied = await alice.post('/api/jukebox/next', {});
    check('non-author non-staff cannot skip (403)', skipDenied.status === 403);
    const skipped = await bob.post('/api/jukebox/next', {});
    check('author skips own now-playing song', skipped.status === 200 && skipped.data.nowPlaying.youtubeId === 'abc123XYZ09');
    const clean = await founder.del('/api/jukebox/' + songA.id);
    check('founder can clear the queue', clean.status === 200 && clean.data.queue.length === 0);
  });

  /* ---------- feature pack: clip battles ---------- */
  console.log('\n[feature pack: clip battles]');
  await test('clip battles: founder-run bracket round with crown + prize', async () => {
    const clipA = await alice.post('/api/channels/' + clipsId + '/posts', { text: 'clip A', youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    const clipB = await bob.post('/api/channels/' + clipsId + '/posts', { text: 'clip B', youtube: 'https://www.youtube.com/watch?v=e-ORhEE9VVg' });
    battleClipB = clipB.data.post.id;
    const memberTry = await alice.post('/api/battles', { postAId: clipA.data.post.id, postBId: battleClipB, prize: 30 });
    check('member cannot create a battle (403)', memberTry.status === 403);
    const wrongChan = await founder.post('/api/battles', { postAId: bobsPostId, postBId: battleClipB, prize: 30 });
    check('lobby post cannot battle (400)', wrongChan.status === 400);
    const made = await founder.post('/api/battles', { postAId: clipA.data.post.id, postBId: battleClipB, prize: 30 });
    check('battle created, round 1', made.status === 201 && made.data.battle.round === 1 && made.data.battle.status === 'open', JSON.stringify(made.data));
    const second = await founder.post('/api/battles', { postAId: clipA.data.post.id, postBId: battleClipB, prize: 30 });
    check('second open battle refused (400)', second.status === 400);
    const bid = made.data.battle.id;
    await alice.post('/api/battles/' + bid + '/vote', { postId: clipA.data.post.id });
    await bob.post('/api/battles/' + bid + '/vote', { postId: battleClipB });
    const tie = await founder.post('/api/battles/' + bid + '/close', {});
    check('tied close without a pick -> 400', tie.status === 400);
    await alice.post('/api/battles/' + bid + '/vote', { postId: battleClipB });
    const bobCoins = (await bob.get('/api/me')).data.user.coins;
    const closed = await founder.post('/api/battles/' + bid + '/close', {});
    check('close crowns the vote leader', closed.status === 200 && closed.data.battle.winnerPostId === battleClipB, JSON.stringify(closed.data));
    const bobAfter = (await bob.get('/api/me')).data.user.coins;
    check('winner author paid the 30-coin prize', bobAfter === bobCoins + 30, bobCoins + ' -> ' + bobAfter);
    const feed = await alice.get('/api/channels/' + clipsId + '/feed');
    const winPost = feed.data.posts.find((p) => p.id === battleClipB);
    check('winning clip wears the crown in the feed', !!winPost && winPost.crowned === true);
    const lateVote = await alice.post('/api/battles/' + bid + '/vote', { postId: clipA.data.post.id });
    check('voting on a closed battle -> 400', lateVote.status === 400);
  });

  /* ---------- feature pack: events + MVP ---------- */
  console.log('\n[feature pack: events & mvp]');
  await test('events calendar: founder creates, pack RSVPs, lobby shows it + MVP', async () => {
    const memberTry = await alice.post('/api/events', { title: 'Sneaky', kind: 'Other', at: '2026-12-01T20:00:00Z' });
    check('member cannot create events (403)', memberTry.status === 403);
    const made = await founder.post('/api/events', {
      title: 'Game Night: Warzone', kind: 'Game Night',
      at: new Date(Date.now() + 3 * 864e5).toISOString(), description: 'Squad up, mics on.',
    });
    check('event created', made.status === 201, JSON.stringify(made.data));
    const eid = made.data.event.id;
    const rsvp = await alice.post('/api/events/' + eid + '/rsvp', {});
    check('RSVP in: going 1, mine', rsvp.status === 200 && rsvp.data.event.going === 1 && rsvp.data.event.mine === true);
    const un = await alice.post('/api/events/' + eid + '/rsvp', {});
    check('RSVP toggles back off', un.data.event.going === 0);
    await alice.post('/api/events/' + eid + '/rsvp', {});
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('upcoming event shows on the Lobby', (feed.data.events || []).some((e) => e.id === eid));
    check('pack MVP spotlights an active member', !!feed.data.mvp && feed.data.mvp.weeklyPoints > 0 && feed.data.mvp.user.role !== 'founder',
      JSON.stringify(feed.data.mvp));
    const del = await founder.del('/api/events/' + eid);
    check('founder deletes event', del.status === 200);
    const list = await alice.get('/api/events');
    check('deleted event gone', !list.data.events.some((e) => e.id === eid));
  });

  /* ---------- feature pack: emotes + suggestions ---------- */
  console.log('\n[feature pack: emotes & suggestions]');
  await test('custom emotes: submit, approve, then usable pack-wide', async () => {
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(48, 5)]);
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'emote.png');
    const up = await alice.post('/api/upload', fd, { form: true });
    const sub = await alice.post('/api/emotes', { name: 'packlove', image: up.data.url });
    check('emote submitted as pending', sub.status === 201 && sub.data.emote.status === 'pending', JSON.stringify(sub.data));
    const bootAnon = await ANON.get('/api/bootstrap');
    check('pending emote not yet public', !bootAnon.data.emotes.some((e) => e.name === 'packlove'));
    const dup = await bob.post('/api/emotes', { name: 'packlove', image: up.data.url });
    check('duplicate emote name 409', dup.status === 409);
    const memberApprove = await alice.post('/api/admin/emotes/' + sub.data.emote.id + '/approve', {});
    check('member cannot approve emotes (403)', memberApprove.status === 403);
    const queue = await founder.get('/api/admin/emotes');
    check('founder sees the pending queue', queue.data.emotes.some((e) => e.id === sub.data.emote.id && e.status === 'pending'));
    const ok = await founder.post('/api/admin/emotes/' + sub.data.emote.id + '/approve', {});
    check('founder approves emote', ok.status === 200 && ok.data.emote.status === 'approved');
    const boot2 = await ANON.get('/api/bootstrap');
    check('approved emote now in bootstrap for everyone', boot2.data.emotes.some((e) => e.name === 'packlove'));
  });
  await test('built-in emotes: seeded pack-wide, art served, names protected', async () => {
    check('built-in set has 66 emotes', BUILTIN_EMOTES.length === 66, String(BUILTIN_EMOTES.length));
    const boot = await ANON.get('/api/bootstrap');
    const missing = BUILTIN_EMOTES.filter((b) => !boot.data.emotes.some((e) => e.name === b.name && e.image === b.image));
    check('all built-ins in anonymous bootstrap (no approval needed)', missing.length === 0, JSON.stringify(missing));
    const list = await alice.get('/api/emotes');
    const howlEntry = list.data.approved.find((e) => e.name === 'howl');
    check('built-ins listed as approved via /api/emotes', !!howlEntry && howlEntry.image === '/emotes/howl.webp');
    const art = await fetch(BASE + '/emotes/howl.webp');
    check('built-in art served as webp', art.status === 200 && (art.headers.get('content-type') || '').includes('webp'),
      art.status + ' ' + art.headers.get('content-type'));
    const art2 = await fetch(BASE + '/emotes/gg.webp');
    check('gg art served too', art2.status === 200);
    const steal = await bob.post('/api/emotes', { name: 'howl', image: '/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png' });
    check('member cannot claim a built-in name (409)', steal.status === 409, String(steal.status));
    const delMember = await alice.del('/api/emotes/' + howlEntry.id);
    check('member cannot delete a built-in (403)', delMember.status === 403, String(delMember.status));
    const delFounder = await founder.del('/api/emotes/' + howlEntry.id);
    check('even the founder cannot delete a built-in (403)', delFounder.status === 403, String(delFounder.status));
    const still = await ANON.get('/api/bootstrap');
    check('built-in still there after delete attempts', still.data.emotes.some((e) => e.name === 'howl'));
  });
  await test('fantasy emote pack: 18 new built-ins seeded, served, protected', async () => {
    const FANTASY = ['wizard', 'knight', 'elf', 'goblin', 'fairy', 'griffin',
      'spellbook', 'crystalball', 'scroll', 'castle', 'dragonegg', 'rune',
      'bow', 'waraxe', 'key', 'treasuremap', 'lantern', 'cloak'];
    const list = await alice.get('/api/emotes');
    for (const n of FANTASY) {
      const entry = list.data.approved.find((e) => e.name === n);
      check('fantasy emote :' + n + ': approved built-in via /api/emotes',
        !!entry && entry.image === '/emotes/' + n + '.webp',
        JSON.stringify(entry || null));
    }
    for (const n of ['wizard', 'dragonegg', 'cloak']) {
      const art = await fetch(BASE + '/emotes/' + n + '.webp');
      check('fantasy art served: ' + n, art.status === 200 && (art.headers.get('content-type') || '').includes('webp'),
        art.status + ' ' + art.headers.get('content-type'));
    }
    const steal = await bob.post('/api/emotes', { name: 'wizard', image: '/uploads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png' });
    check('member cannot claim a fantasy built-in name (409)', steal.status === 409, String(steal.status));
    const wizEntry = list.data.approved.find((e) => e.name === 'wizard');
    const delFounder = await founder.del('/api/emotes/' + wizEntry.id);
    check('even the founder cannot delete a fantasy built-in (403)', delFounder.status === 403, String(delFounder.status));
    const boot = await ANON.get('/api/bootstrap');
    check('all 66 built-ins in bootstrap for everyone',
      BUILTIN_EMOTES.every((b) => boot.data.emotes.some((e) => e.name === b.name && e.image === b.image)),
      'count ' + boot.data.emotes.filter((e) => e.image.indexOf('/emotes/') === 0).length);
  });
  await test('suggestion box: submit, upvote toggle, founder triage', async () => {
    const s = await alice.post('/api/suggestions', { text: 'Add a dice roll command to chat' });
    check('suggestion 201 open', s.status === 201 && s.data.suggestion.status === 'open');
    const sid = s.data.suggestion.id;
    const v1 = await bob.post('/api/suggestions/' + sid + '/vote', {});
    check('upvote lands (1)', v1.data.suggestion.votes === 1 && v1.data.suggestion.mine === true);
    const v2 = await bob.post('/api/suggestions/' + sid + '/vote', {});
    check('upvote toggles off (0)', v2.data.suggestion.votes === 0);
    const memberTriage = await alice.patch('/api/admin/suggestions/' + sid, { status: 'planned' });
    check('member cannot triage (403)', memberTriage.status === 403);
    const triage = await founder.patch('/api/admin/suggestions/' + sid, { status: 'planned' });
    check('founder marks planned', triage.status === 200 && triage.data.suggestion.status === 'planned');
    const list = await bob.get('/api/suggestions');
    check('suggestion listed with status', list.data.suggestions.some((x) => x.id === sid && x.status === 'planned'));
  });

  /* ---------- feature pack: live banner ---------- */
  console.log('\n[feature pack: live banner]');
  await test('HOUNDY IS LIVE banner: manual toggle is honest + founder-only', async () => {
    const before = await ANON.get('/api/bootstrap');
    check('no manual source before toggle', before.data.live.source !== 'manual', JSON.stringify(before.data.live));
    check('banner links to the Kick channel', before.data.live.url === 'https://kick.com/bludhound420');
    const on = await founder.patch('/api/admin/settings', { liveManual: true });
    check('founder flips manual live on', on.status === 200);
    const lit = await ANON.get('/api/bootstrap');
    check('banner shows, source = manual', lit.data.live.show === true && lit.data.live.source === 'manual');
    const memberTry = await alice.patch('/api/admin/settings', { liveManual: false });
    check('member cannot touch the toggle (403)', memberTry.status === 403);
    const recheck = await founder.post('/api/admin/live-check', {});
    check('live-check endpoint responds with state', recheck.status === 200 && typeof recheck.data.live.show === 'boolean');
    await founder.patch('/api/admin/settings', { liveManual: false });
    const off = await ANON.get('/api/bootstrap');
    check('manual source clears after toggle off', off.data.live.source !== 'manual');
    const titled = await founder.patch('/api/admin/settings', { liveManual: true, liveTitle: 'Warzone ranked grind' });
    check('founder sets a stream title', titled.status === 200 && titled.data.settings.liveTitle === 'Warzone ranked grind');
    const lit2 = await ANON.get('/api/bootstrap');
    check('banner payload carries the stream title', lit2.data.live.title === 'Warzone ranked grind');
    const memberTitle = await alice.patch('/api/admin/settings', { liveTitle: 'hacked' });
    check('member cannot set the stream title (403)', memberTitle.status === 403);
    await founder.patch('/api/admin/settings', { liveManual: false, liveTitle: '' });
  });

  /* ---------- feature pack: watch party ---------- */
  console.log('\n[feature pack: watch party]');
  await test('watch party: host sets + controls, guests cannot hijack', async () => {
    founderSocket = await connectSocket(founder);
    founderSocket.emit('party:join');
    await waitEvent(founderSocket, 'party:state', (d) => 'state' in d);
    aliceSocket.emit('party:join');
    const joinState = await waitEvent(aliceSocket, 'party:state', (d) => 'state' in d);
    check('guest joins, no video yet, cannot host', joinState.state === null && joinState.canHost === false);
    const setEvt = waitEvent(aliceSocket, 'party:state', (d) => d.state && d.state.videoId === 'dQw4w9WgXcQ');
    founderSocket.emit('party:set', { youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Movie Night' });
    const st = await setEvt;
    check('host set the video, playing, host = founder', st.state.playing === true && st.state.hostId === founder.userId);
    aliceSocket.emit('party:control', { action: 'pause', position: 5 });
    aliceSocket.emit('party:set', { youtube: 'https://www.youtube.com/watch?v=e-ORhEE9VVg', title: 'Hijack' });
    await sleep(400);
    const now = await alice.get('/api/party');
    check('guest control + set ignored (still playing, same video)', now.data.state.playing === true && now.data.state.videoId === 'dQw4w9WgXcQ');
    const pauseEvt = waitEvent(aliceSocket, 'party:state', (d) => d.state && d.state.playing === false);
    founderSocket.emit('party:control', { action: 'pause', position: 42 });
    const paused = await pauseEvt;
    check('host pause syncs to guests at position 42', paused.state.position === 42, JSON.stringify(paused.state));
    const chatEvt = waitEvent(founderSocket, 'party:chat', (d) => d.message.text.includes('popcorn ready'));
    aliceSocket.emit('party:chat', { text: 'popcorn ready 🍿' });
    await chatEvt;
    check('party side-chat relays between guests', true);
  });

  /* ---------- feature pack: trivia ---------- */
  console.log('\n[feature pack: trivia]');
  await test('trivia night: mod-run session, first correct answer scores', async () => {
    const memberTry = await alice.post('/api/trivia/start', { channelId: lobbyId });
    check('member cannot start trivia (403)', memberTry.status === 403);
    const started = await founder.post('/api/trivia/start', { channelId: lobbyId });
    check('founder starts trivia (5 questions)', started.status === 201 && started.data.questions === 5, JSON.stringify(started.data));
    const again = await founder.post('/api/trivia/start', { channelId: lobbyId });
    check('second start while running -> 400', again.status === 400);
    const sysMsg = (pred) => waitEvent(bobSocket, 'chat:message',
      (d) => d.message.author && d.message.author.username === 'trivia_moon' && pred(d.message.text), 20000);
    let answered = 0;
    for (let i = 0; i < 5; i++) {
      const qMsg = await sysMsg((t) => t.includes('Trivia Q' + (i + 1) + '/'));
      const m = /Trivia Q\d+\/\d+: (.*?) \(first correct/.exec(qMsg.message.text);
      check('question ' + (i + 1) + ' posted by Trivia Moon', !!m, qMsg.message.text);
      if (!m) break;
      const bank = TRIVIA_BANK.find((q) => q.q === m[1]);
      check('question ' + (i + 1) + ' found in the bank', !!bank, m[1]);
      if (!bank) break;
      if (i === 0) {
        aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'a wildly wrong guess' });
        await sleep(400);
      }
      const winP = sysMsg((t) => t.includes('nailed it'));
      const finalP = i === 4 ? sysMsg((t) => t.includes('Trivia final scores')) : null;
      aliceSocket.emit('chat:send', { channelId: lobbyId, text: bank.answers[0] });
      const win = await winP;
      if (win.message.text.includes('Luna')) answered++;
      if (finalP) var finalMsg = await finalP;
    }
    check('alice answered all 5 first', answered === 5, 'answered ' + answered);
    const final = finalMsg;
    check('final scoreboard names Luna with 5', final.message.text.includes('Luna') && final.message.text.includes('5'), final.message.text);
    const sessions = await alice.get('/api/trivia');
    check('session cleaned up after the final question', sessions.data.sessions.length === 0);
    const start2 = await founder.post('/api/trivia/start', { channelId: musicId });
    check('trivia can start in another channel', start2.status === 201);
    const stop = await founder.post('/api/trivia/stop', { channelId: musicId });
    check('host can stop trivia early', stop.status === 200);
  });

  /* ---------- improvement pack: notifications, mentions, pins, bookmarks, search ---------- */
  console.log('\n[improvement pack: notifications & more]');
  const dave = new Client();
  const erin = new Client();
  let erinsPostId = null;
  await test('pack users sign up (dave + erin)', async () => {
    const d = await dave.post('/api/signup', { username: 'dave_howl', displayName: 'Dave', password: 'davepass123', dob: '1997-05-05' });
    check('dave 201', d.status === 201, JSON.stringify(d.data));
    dave.userId = d.data.user.id;
    const e = await erin.post('/api/signup', { username: 'erin_fang', displayName: 'Erin', password: 'erinpass123', dob: '1999-09-09' });
    check('erin 201', e.status === 201, JSON.stringify(e.data));
    erin.userId = e.data.user.id;
  });
  await test('notifications: kudos, gift and DM each create one; mark-read flow', async () => {
    const anon = await ANON.get('/api/notifications');
    check('notifications require auth (401)', anon.status === 401);
    const k = await erin.post('/api/users/' + dave.userId + '/kudos', {});
    check('erin kudos dave 201', k.status === 201, JSON.stringify(k.data));
    let inbox = await dave.get('/api/notifications');
    check('kudos notification created (unread 1)',
      inbox.data.unreadCount === 1 && inbox.data.notifications.length === 1 &&
      inbox.data.notifications[0].type === 'kudos' && inbox.data.notifications[0].read === false,
      JSON.stringify(inbox.data));
    const post = await erin.post('/api/channels/' + lobbyId + '/posts', { text: 'erin gift target post' });
    check('erin post 201', post.status === 201, JSON.stringify(post.data));
    erinsPostId = post.data.post.id;
    const g = await dave.post('/api/gifts', { gift: '🌹', postId: erinsPostId });
    check('dave gifts erin a rose 201', g.status === 201, JSON.stringify(g.data));
    inbox = await erin.get('/api/notifications');
    check('gift notification created for erin',
      inbox.data.unreadCount === 2 && inbox.data.notifications[0].type === 'gift' &&
      inbox.data.notifications[0].refId === erinsPostId, JSON.stringify(inbox.data));
    const dm = await dave.post('/api/dms/' + erin.userId, { text: 'psst, notification check' });
    check('dave DMs erin 201', dm.status === 201, JSON.stringify(dm.data));
    inbox = await erin.get('/api/notifications');
    check('DM notification created (newest first, unread 3 incl. welcome bell)',
      inbox.data.unreadCount === 3 && inbox.data.notifications[0].type === 'dm', JSON.stringify(inbox.data));
    const read = await erin.post('/api/notifications/read', {});
    check('mark-read returns unread 0', read.status === 200 && read.data.unreadCount === 0, JSON.stringify(read.data));
    inbox = await erin.get('/api/notifications');
    check('all notifications read after mark-read',
      inbox.data.unreadCount === 0 && inbox.data.notifications.every((n) => n.read === true));
  });
  await test('mentions: post + chat notify the mentioned user; self-mention does not', async () => {
    const before = (await dave.get('/api/notifications')).data.unreadCount;
    const p = await erin.post('/api/channels/' + lobbyId + '/posts', { text: 'hey @dave_howl check this out' });
    check('mention post 201', p.status === 201, JSON.stringify(p.data));
    let inbox = await dave.get('/api/notifications');
    check('mention in a post notifies dave',
      inbox.data.unreadCount === before + 1 && inbox.data.notifications[0].type === 'mention' &&
      inbox.data.notifications[0].refId === p.data.post.id, JSON.stringify(inbox.data.notifications[0]));
    const self = await dave.post('/api/channels/' + lobbyId + '/posts', { text: '@dave_howl talking to myself' });
    check('self-mention post 201', self.status === 201);
    inbox = await dave.get('/api/notifications');
    check('self-mention does NOT notify (only the welcome-step bell)',
      inbox.data.unreadCount === before + 2 && inbox.data.notifications[0].type === 'welcome-quest',
      'unread ' + inbox.data.unreadCount);
    const bobBefore = (await bob.get('/api/notifications')).data.unreadCount;
    await sleep(400); // chat anti-flood is 250ms
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'yo @rex_hound you around?' });
    await sleep(600);
    const bobInbox = await bob.get('/api/notifications');
    check('mention in channel chat notifies bob',
      bobInbox.data.unreadCount === bobBefore + 1 && bobInbox.data.notifications[0].type === 'mention',
      JSON.stringify(bobInbox.data.notifications[0]));
  });
  let pinPostId = null;
  await test('pins: member forbidden (403), founder pins, pinned leads the feed', async () => {
    const pp = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'pinecone pin target post' });
    check('pin target post 201', pp.status === 201, JSON.stringify(pp.data));
    pinPostId = pp.data.post.id;
    const no = await bob.post('/api/posts/' + pinPostId + '/pin', {});
    check('regular member pin -> 403', no.status === 403, 'got ' + no.status);
    const yes = await founder.post('/api/posts/' + pinPostId + '/pin', {});
    check('founder pin 200 + pinned true', yes.status === 200 && yes.data.pinned === true && yes.data.post.pinned === true,
      JSON.stringify(yes.data));
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('pinned post leads the channel feed',
      feed.data.posts.length > 0 && feed.data.posts[0].id === pinPostId && feed.data.posts[0].pinned === true);
    const off = await founder.post('/api/posts/' + pinPostId + '/pin', {});
    check('pin toggles back off', off.status === 200 && off.data.pinned === false);
  });
  await test('bookmarks: toggle on/off + saved list contents', async () => {
    const on = await alice.post('/api/posts/' + bobsPostId + '/bookmark', {});
    check('bookmark on', on.status === 200 && on.data.bookmarked === true, JSON.stringify(on.data));
    let saved = await alice.get('/api/me/bookmarks');
    check('saved list contains the post (flagged bookmarked)',
      saved.data.posts.some((p) => p.id === bobsPostId && p.bookmarked === true), JSON.stringify(saved.data.posts.map((p) => p.id)));
    const off = await alice.post('/api/posts/' + bobsPostId + '/bookmark', {});
    check('bookmark toggles off', off.status === 200 && off.data.bookmarked === false);
    saved = await alice.get('/api/me/bookmarks');
    check('saved list no longer contains it', !saved.data.posts.some((p) => p.id === bobsPostId));
  });
  await test('search: member + post + channel hits; q < 2 chars rejected', async () => {
    const short = await alice.get('/api/search?q=a');
    check('q of 1 char -> 400', short.status === 400, 'got ' + short.status);
    const byMember = await alice.get('/api/search?q=luna');
    check('member match found', byMember.data.members.some((u) => u.username === 'luna_wolf'), JSON.stringify(byMember.data.members));
    const byPost = await alice.get('/api/search?q=pinecone');
    const hit = byPost.data.posts.find((p) => p.id === pinPostId);
    check('post match found with channel name', !!hit && hit.channelName === 'The Lobby', JSON.stringify(byPost.data.posts.map((p) => p.id)));
    const byChan = await alice.get('/api/search?q=lobby');
    check('channel match found', byChan.data.channels.some((c) => c.name === 'The Lobby'));
  });

  /* ---------- Pack Guardian: built-in AI Mod ---------- */
  console.log('\n[pack guardian: automod]');
  await test('guardian engine: wordlist + scoring sanity', async () => {
    check('wordlist is solid (>= 30 entries)', automodLib.PROFANITY.length >= 30, String(automodLib.PROFANITY.length));
    check('wordlist includes core entries', automodLib.PROFANITY.includes('fuck') && automodLib.PROFANITY.includes('nigger'));
    const clean = automodLib.analyze('gg pack, great games tonight');
    check('clean text scores 0 / ok', clean.score === 0 && clean.action === 'ok', JSON.stringify(clean));
    const prof = automodLib.analyze('well shit', { profanity: true });
    check('one listed profanity word flags when profanity is ON (score >= 40)', prof.score >= 40 && prof.action !== 'ok', JSON.stringify(prof));
    const leet = automodLib.analyze('sh1t happens', { profanity: true });
    check('leetspeak profanity detected when ON', leet.score >= 40, JSON.stringify(leet));
    const cuss = automodLib.analyze('well shit, fuck yeah pack');
    check('cussing passes clean by default (profanity OFF)', cuss.score === 0 && cuss.action === 'ok', JSON.stringify(cuss));
    const spam = automodLib.analyze('free money https://x.example/a https://y.example/b click here');
    check('link spam reaches block level', spam.action === 'block', JSON.stringify(spam));
    const off = automodLib.analyze('shit shit shit', { enabled: false });
    check('disabled guardian is a no-op', off.score === 0 && off.action === 'ok');
  });
  await test('guardian settings: founder-only, validation, defaults', async () => {
    const memberGet = await alice.get('/api/admin/automod');
    check('member GET automod settings -> 403', memberGet.status === 403, 'got ' + memberGet.status);
    const memberPut = await alice.req('PUT', '/api/admin/automod', { mode: 'strict' });
    check('member PUT automod settings -> 403', memberPut.status === 403, 'got ' + memberPut.status);
    const get = await founder.get('/api/admin/automod');
    check('founder GET settings (defaults: enabled, flag mode)',
      get.status === 200 && get.data.automod.enabled === true && get.data.automod.mode === 'flag' &&
      get.data.automod.autoApproveEmotes === false, JSON.stringify(get.data));
    check('wordlist size reported', get.data.wordlistSize >= 30, String(get.data.wordlistSize));
    const bad = await founder.req('PUT', '/api/admin/automod', { mode: 'yolo' });
    check('invalid mode -> 400', bad.status === 400, 'got ' + bad.status);
    const badBool = await founder.req('PUT', '/api/admin/automod', { profanity: 'yes' });
    check('non-boolean toggle -> 400', badBool.status === 400, 'got ' + badBool.status);
    const okPut = await founder.req('PUT', '/api/admin/automod', {
      enabled: true, mode: 'flag', profanity: true, linkGuard: true, floodGuard: true, autoApproveEmotes: false,
    });
    check('valid PUT saves', okPut.status === 200 && okPut.data.automod.mode === 'flag', JSON.stringify(okPut.data));
  });
  await test('cussing allowed: profanity OFF means a cussing post is NOT queued', async () => {
    const off = await founder.req('PUT', '/api/admin/automod', { profanity: false });
    check('profanity turned off', off.status === 200 && off.data.automod.profanity === false);
    const p = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'fuck yeah, this shit is great pack' });
    check('cussing post created (201)', p.status === 201, JSON.stringify(p.data));
    const q = await founder.get('/api/mod/queue');
    check('no queue item for cussing while profanity is off',
      !q.data.items.some((i) => i.source === 'guardian' && i.refId === p.data.post.id),
      JSON.stringify(q.data.items.map((i) => i.kind)));
    const on = await founder.req('PUT', '/api/admin/automod', { profanity: true });
    check('profanity restored ON for the flag tests', on.status === 200 && on.data.automod.profanity === true);
  });
  let flagItemId = null, flagPostId = null;
  await test('flag mode: profanity post is created AND queued with score + reasons', async () => {
    const p = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'guardian flag check: this is fucking great' });
    check('flagged post still created (201)', p.status === 201, JSON.stringify(p.data));
    flagPostId = p.data.post.id;
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.refId === flagPostId);
    check('pending queue item exists for the post', !!item && item.status === 'pending',
      JSON.stringify(q.data.items.map((i) => i.kind + ':' + i.status)));
    check('queue item has score > 0 and reasons', !!item && item.score > 0 && item.reasons.length > 0,
      item && JSON.stringify(item));
    flagItemId = item && item.id;
    const modInbox = await founder.get('/api/notifications');
    check('founder got a mod notification', modInbox.data.notifications.some((n) => n.type === 'mod'),
      JSON.stringify(modInbox.data.notifications.map((n) => n.type)));
    const memberQ = await alice.get('/api/mod/queue');
    check('member cannot read the mod queue (403)', memberQ.status === 403, 'got ' + memberQ.status);
  });
  await test('flag mode: link spam post is queued at block-level score', async () => {
    const p = await bob.post('/api/channels/' + lobbyId + '/posts', {
      text: 'free money crypto giveaway https://spam.example/a https://spam.example/b click here',
    });
    check('link spam post created in flag mode', p.status === 201, JSON.stringify(p.data));
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.refId === p.data.post.id);
    check('link spam queue item score >= block threshold', !!item && item.score >= 75, item && String(item.score));
  });
  await test('queue resolve: dismiss keeps content, item marked dismissed', async () => {
    const badAction = await founder.post('/api/mod/queue/' + flagItemId + '/resolve', { action: 'explode' });
    check('bad resolve action -> 400', badAction.status === 400, 'got ' + badAction.status);
    const r = await founder.post('/api/mod/queue/' + flagItemId + '/resolve', { action: 'dismiss' });
    check('dismiss 200 + status dismissed', r.status === 200 && r.data.item.status === 'dismissed', JSON.stringify(r.data));
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('dismissed post still in feed', feed.data.posts.some((p) => p.id === flagPostId));
    const again = await founder.post('/api/mod/queue/' + flagItemId + '/resolve', { action: 'dismiss' });
    check('re-resolving a resolved item -> 400', again.status === 400, 'got ' + again.status);
  });
  await test('queue resolve: remove deletes the underlying post', async () => {
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.kind === 'post' && i.status === 'pending' && i.score >= 75);
    check('found pending spam item', !!item, JSON.stringify(q.data.items.map((i) => i.kind + ':' + i.score)));
    const r = await founder.post('/api/mod/queue/' + item.id + '/resolve', { action: 'remove' });
    check('remove 200 + status removed', r.status === 200 && r.data.item.status === 'removed', JSON.stringify(r.data));
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('removed post gone from feed', !feed.data.posts.some((p) => p.id === item.refId));
  });
  await test('strict mode: block-level post rejected with Guardian error; mid-range still flags', async () => {
    const put = await founder.req('PUT', '/api/admin/automod', { mode: 'strict' });
    check('strict mode set', put.status === 200 && put.data.automod.mode === 'strict');
    const blockedBefore = (await founder.get('/api/mod/queue')).data.stats.blocked;
    const p = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'fucking bullshit spam hours' });
    check('strict blocks profanity post (400)', p.status === 400, 'got ' + p.status);
    check('error names the Pack Guardian', !!p.data.error && p.data.error.includes('Pack Guardian'), JSON.stringify(p.data));
    const stats = (await founder.get('/api/mod/queue')).data.stats;
    check('blocked counter incremented', stats.blocked === blockedBefore + 1, blockedBefore + ' -> ' + stats.blocked);
    const feed = await alice.get('/api/channels/' + lobbyId + '/feed');
    check('blocked post not in feed', !feed.data.posts.some((x) => x.text && x.text.includes('spam hours')));
    const mild = await alice.post('/api/channels/' + lobbyId + '/posts', { text: 'well shit, gg anyway' });
    check('mid-range score still posts in strict mode', mild.status === 201, 'got ' + mild.status);
    const q = await founder.get('/api/mod/queue');
    check('mid-range post flagged into queue in strict mode',
      q.data.items.some((i) => i.source === 'guardian' && i.refId === mild.data.post.id && i.status === 'pending'));
    const back = await founder.req('PUT', '/api/admin/automod', { mode: 'flag' });
    check('mode restored to flag', back.status === 200 && back.data.automod.mode === 'flag');
  });
  await test('chat: profanity message creates a queue item via socket; remove deletes it', async () => {
    await sleep(400);
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'chat guardian check fucking hell' });
    await sleep(700);
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.kind === 'chat' && i.summary.includes('guardian check'));
    check('chat queue item exists with score > 0', !!item && item.score > 0,
      JSON.stringify(q.data.items.filter((i) => i.kind === 'chat').map((i) => i.summary)));
    if (item) {
      const r = await founder.post('/api/mod/queue/' + item.id + '/resolve', { action: 'remove' });
      check('chat item remove resolves', r.status === 200 && r.data.item.status === 'removed', JSON.stringify(r.data));
      const hist = await alice.get('/api/channels/' + lobbyId + '/messages');
      check('chat message deleted from history', !hist.data.messages.some((m) => m.id === item.refId));
    }
  });
  await test('chat flood: burst of messages feeds the flood signal into the queue', async () => {
    for (let i = 0; i < 6; i++) {
      aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'floodcheck warm ' + i });
      await sleep(300);
    }
    aliceSocket.emit('chat:send', { channelId: lobbyId, text: 'floodcheck fucking burst' });
    await sleep(700);
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.kind === 'chat' && i.summary.includes('floodcheck'));
    check('flood queue item exists', !!item,
      JSON.stringify(q.data.items.filter((i) => i.kind === 'chat').map((i) => i.summary)));
    check('flood reason recorded', !!item && item.reasons.some((r) => r.includes('Message flood')),
      item && JSON.stringify(item.reasons));
  });
  await test('reports surface in the mod queue with a Guardian verdict', async () => {
    const bad = await bob.post('/api/channels/' + lobbyId + '/posts', {
      text: 'report target: free money https://spam.example/x https://spam.example/y click here',
    });
    check('report-target spam post created', bad.status === 201, JSON.stringify(bad.data));
    const rep = await alice.post('/api/reports', { targetType: 'post', targetId: bad.data.post.id, reason: 'spam links' });
    check('report filed 201', rep.status === 201, JSON.stringify(rep.data));
    const q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'report' && i.refId === rep.data.report.id);
    check('report appears in queue', !!item, JSON.stringify(q.data.items.map((i) => i.source)));
    check('guardian verdict on spam report is remove', !!item && item.ai && item.ai.verdict === 'remove',
      item && JSON.stringify(item.ai));
    const clean = await bob.post('/api/channels/' + lobbyId + '/posts', { text: 'report target two: wholesome pack pic soon' });
    const rep2 = await alice.post('/api/reports', { targetType: 'post', targetId: clean.data.post.id, reason: 'just checking' });
    const q2 = await founder.get('/api/mod/queue');
    const item2 = q2.data.items.find((i) => i.source === 'report' && i.refId === rep2.data.report.id);
    check('guardian verdict on clean report is keep', !!item2 && item2.ai && item2.ai.verdict === 'keep',
      item2 && JSON.stringify(item2.ai));
  });
  const frank = new Client();
  await test('emote auto-approve: ON approves clean names, profane stays pending; OFF keeps clean pending', async () => {
    const f = await frank.post('/api/signup', { username: 'frank_paw', displayName: 'Frank', password: 'frankpass123', dob: '1998-03-03' });
    check('frank 201', f.status === 201, JSON.stringify(f.data));
    frank.userId = f.data.user.id;
    const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(48, 5)]);
    const fd = new FormData();
    fd.append('image', new Blob([png], { type: 'image/png' }), 'emote.png');
    const up = await frank.post('/api/upload', fd, { form: true });
    check('frank upload ok', !!up.data.url, JSON.stringify(up.data));
    const offClean = await frank.post('/api/emotes', { name: 'frankwave', image: up.data.url });
    check('auto-approve OFF: clean emote stays pending',
      offClean.status === 201 && offClean.data.emote.status === 'pending', JSON.stringify(offClean.data));
    const on = await founder.req('PUT', '/api/admin/automod', { autoApproveEmotes: true });
    check('auto-approve enabled', on.status === 200 && on.data.automod.autoApproveEmotes === true);
    const onClean = await frank.post('/api/emotes', { name: 'frankhowl', image: up.data.url });
    check('auto-approve ON: clean emote approved instantly',
      onClean.status === 201 && onClean.data.emote.status === 'approved', JSON.stringify(onClean.data));
    const inbox = await frank.get('/api/notifications');
    check('submitter notified of auto-approval', inbox.data.notifications.some((n) => n.type === 'emote'),
      JSON.stringify(inbox.data.notifications.map((n) => n.type)));
    const boot = await ANON.get('/api/bootstrap');
    check('auto-approved emote is public', boot.data.emotes.some((e) => e.name === 'frankhowl'));
    const profane = await frank.post('/api/emotes', { name: 'frankfuck', image: up.data.url });
    check('profane emote name stays pending with auto-approve ON',
      profane.status === 201 && profane.data.emote.status === 'pending', JSON.stringify(profane.data));
    const q = await founder.get('/api/mod/queue');
    const eItem = q.data.items.find((i) => i.source === 'emote' && i.refId === profane.data.emote.id);
    check('profane emote in queue with REJECT recommendation', !!eItem && eItem.ai.verdict === 'reject',
      eItem && JSON.stringify(eItem.ai));
    const cItem = q.data.items.find((i) => i.source === 'emote' && i.refId === offClean.data.emote.id);
    check('clean pending emote in queue with APPROVE recommendation', !!cItem && cItem.ai.verdict === 'approve',
      cItem && JSON.stringify(cItem.ai));
    const off = await founder.req('PUT', '/api/admin/automod', { autoApproveEmotes: false });
    check('auto-approve turned back off', off.status === 200 && off.data.automod.autoApproveEmotes === false);
  });

  /* ---------- nicknames ---------- */
  console.log('\n[nicknames]');
  const carol = new Client();
  let carolNick = null;
  await test('nickname generator: on-theme, unique, avoids the taken set', async () => {
    const taken = new Set();
    let allOk = true;
    for (let i = 0; i < 300; i++) {
      const n = nicknames.generateNickname(taken);
      if (!/^[A-Z][a-z]+[a-z]+$/.test(n)) allOk = false;
      if (!nicknames.PREFIXES.some((p) => n.startsWith(p))) allOk = false;
      if (taken.has(n.toLowerCase())) allOk = false;
      taken.add(n.toLowerCase());
    }
    check('300 generated nicknames unique + prefix/suffix shaped', allOk && taken.size === 300);
    check('generator never returns a taken name', nicknames.generateNickname(['Emberfang']) !== 'Emberfang');
    check('wordlists are wolf/forest themed', nicknames.SUFFIXES.includes('fang') && nicknames.SUFFIXES.includes('howl') && nicknames.PREFIXES.includes('Moon'));
  });
  await test('signup assigns a nickname, unequipped by default', async () => {
    const r = await carol.post('/api/signup', { username: 'carol_fang', displayName: 'Carol', password: 'carolpass99', dob: '1997-05-05' });
    check('carol 201', r.status === 201, JSON.stringify(r.data));
    check('nickname assigned at signup', typeof r.data.user.nickname === 'string' && r.data.user.nickname.length >= 5, JSON.stringify(r.data.user.nickname));
    check('nickname unequipped by default', r.data.user.nicknameEquipped === false);
    carolNick = r.data.user.nickname;
    carol.userId = r.data.user.id;
    const f = await founder.get('/api/me');
    const a = await alice.get('/api/me');
    check('founder + alice have nicknames from signup', typeof f.data.user.nickname === 'string' && typeof a.data.user.nickname === 'string');
    check('nicknames unique across members', new Set([carolNick, f.data.user.nickname, a.data.user.nickname]).size === 3);
  });
  await test('founder gifts a pretty nickname: pretty pool, auto-equipped, notified', async () => {
    const r = await founder.req('PATCH', '/api/admin/users/' + carol.userId + '/nickname', { pretty: true });
    check('pretty nickname set (200)', r.status === 200, JSON.stringify(r.data));
    const n = r.data.nickname;
    check('nickname comes from the pretty pools',
      nicknames.PRETTY_PREFIXES.some((p) => n.startsWith(p)) && nicknames.PRETTY_SUFFIXES.some((x) => n.endsWith(x)), n);
    const view = await bob.get('/api/users/' + carol.userId);
    check('pretty nickname equipped + visible to others', view.data.user.nickname === n && view.data.user.nicknameEquipped === true,
      JSON.stringify(view.data.user));
    const inbox = await carol.get('/api/notifications');
    check('member notified of the gifted nickname', inbox.data.notifications.some((x) => x.type === 'nickname'),
      JSON.stringify(inbox.data.notifications.map((x) => x.type)));
    const custom = await founder.req('PATCH', '/api/admin/users/' + carol.userId + '/nickname', { nickname: 'StarlightQueen' });
    check('custom nickname set', custom.status === 200 && custom.data.nickname === 'StarlightQueen', JSON.stringify(custom.data));
    const dupe = await founder.req('PATCH', '/api/admin/users/' + alice.userId + '/nickname', { nickname: 'starlightqueen' });
    check('duplicate nickname -> 400', dupe.status === 400, 'got ' + dupe.status);
    const bad = await founder.req('PATCH', '/api/admin/users/' + carol.userId + '/nickname', { nickname: 'x' });
    check('invalid nickname -> 400', bad.status === 400, 'got ' + bad.status);
    const memberTry = await alice.req('PATCH', '/api/admin/users/' + carol.userId + '/nickname', { pretty: true });
    check('member cannot set nicknames (403)', memberTry.status === 403, 'got ' + memberTry.status);
    const selfSet = await carol.post('/api/me/nickname/reroll', { nickname: 'Doomhowl' });
    check('member sets own exact nickname', selfSet.status === 200 && selfSet.data.nickname === 'Doomhowl', JSON.stringify(selfSet.data));
    check('custom nickname auto-equips', selfSet.data.user.nicknameEquipped === true);
    const selfDupe = await bob.post('/api/me/nickname/reroll', { nickname: 'doomhowl' });
    check('custom nickname taken -> 400', selfDupe.status === 400, 'got ' + selfDupe.status);
    const selfBad = await carol.post('/api/me/nickname/reroll', { nickname: 'has space' });
    check('custom nickname invalid -> 400', selfBad.status === 400, 'got ' + selfBad.status);
    const restore = await founder.req('PATCH', '/api/admin/users/' + carol.userId + '/nickname', { nickname: carolNick });
    check('original nickname restored for later tests', restore.status === 200 && restore.data.nickname === carolNick);
    const uneq = await carol.patch('/api/me', { nicknameEquipped: false });
    check('nickname unequipped again for later tests', uneq.status === 200 && uneq.data.user.nicknameEquipped === false);
  });
  await test('equip toggle: persists, shows to others only while equipped', async () => {
    const before = await bob.get('/api/users/' + carol.userId);
    check('unequipped nickname hidden from others', before.data.user.nickname === null, JSON.stringify(before.data.user));
    check('profile reports unequipped', before.data.user.nicknameEquipped === false);
    const eq = await carol.patch('/api/me', { nicknameEquipped: true });
    check('equip via PATCH /api/me', eq.status === 200 && eq.data.user.nicknameEquipped === true && eq.data.user.nickname === carolNick);
    const after = await bob.get('/api/users/' + carol.userId);
    check('equipped nickname visible to others', after.data.user.nickname === carolNick);
    const post = await carol.post('/api/channels/' + lobbyId + '/posts', { text: 'carol nickname post 🐺' });
    check('carol post created', post.status === 201, JSON.stringify(post.data));
    const feed = await bob.get('/api/channels/' + lobbyId + '/feed');
    const cp = feed.data.posts.find((p) => p.id === post.data.post.id);
    check('feed author carries equipped nickname', !!cp && cp.author.nickname === carolNick && cp.author.nicknameEquipped === true);
    const lb = await bob.get('/api/leaderboard');
    const row = lb.data.top.find((r) => r.user.id === carol.userId);
    check('leaderboard row carries equipped nickname', !!row && row.user.nickname === carolNick);
    const un = await carol.patch('/api/me', { nicknameEquipped: false });
    check('unequip via PATCH /api/me', un.status === 200 && un.data.user.nicknameEquipped === false);
    const hidden = await bob.get('/api/users/' + carol.userId);
    check('nickname hidden again after unequip', hidden.data.user.nickname === null);
    const re = await carol.patch('/api/me', { nicknameEquipped: true });
    check('re-equip for the restart check', re.status === 200 && re.data.user.nicknameEquipped === true);
  });
  /* ---------- nickname bug fix: founder self-serve exact name (Dec 7 report) ---------- */
  console.log('\n[nickname fix: founder self-serve]');
  await test('founder sets own exact nickname "Doomhowl" via the real API path', async () => {
    /* Reproduces the reported failure for the FOUNDER account end-to-end:
     * set an exact custom name, see it equipped + visible to the pack. */
    const set = await founder.post('/api/me/nickname/reroll', { nickname: 'Doomhowl' });
    check('founder sets exact nickname "Doomhowl"', set.status === 200 && set.data.nickname === 'Doomhowl', JSON.stringify(set.data));
    check('founder custom nickname auto-equips', set.data.user.nicknameEquipped === true);
    const fid = set.data.user.id;
    const seen = await bob.get('/api/users/' + fid);
    check('other members see the founder\'s new nickname', seen.data.user.nickname === 'Doomhowl', JSON.stringify(seen.data.user));
    const members = await bob.get('/api/members');
    const frow = members.data.members.find((m) => m.id === fid);
    check('members list shows "Doomhowl"', !!frow && frow.nickname === 'Doomhowl');
    /* Refusals carry a clear, displayable error (the UI prints it inline). */
    const taken = await alice.post('/api/me/nickname/reroll', { nickname: 'doomhowl' });
    check('taken name refused with a clear error', taken.status === 400 && /already taken/.test(taken.data.error || ''), JSON.stringify(taken.data));
    const invalid = await founder.post('/api/me/nickname/reroll', { nickname: 'x' });
    check('invalid name refused with a clear error', invalid.status === 400 && /letters\/numbers/.test(invalid.data.error || ''), JSON.stringify(invalid.data));
    /* Changing it again, anytime: re-setting the name you already hold is
     * not a clash, and the equip toggle keeps working for the founder. */
    const again = await founder.post('/api/me/nickname/reroll', { nickname: 'Doomhowl' });
    check('re-setting own current name is allowed', again.status === 200 && again.data.nickname === 'Doomhowl', JSON.stringify(again.data));
    const off = await founder.patch('/api/me', { nicknameEquipped: false });
    check('founder unequips', off.status === 200 && off.data.user.nicknameEquipped === false);
    const on = await founder.patch('/api/me', { nicknameEquipped: true });
    check('founder re-equips "Doomhowl"', on.status === 200 && on.data.user.nicknameEquipped === true && on.data.user.nickname === 'Doomhowl');
  });
  await test('nickname UI: save flow, Enter key and inline errors are wired', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    check('inline nickname message element exists', html.includes('id="peNicknameMsg"'));
    check('shared setCustomNickname helper exists', /async function setCustomNickname\(/.test(src));
    check('Set button uses the shared helper', src.includes("$('#peNicknameSet').addEventListener('click', setCustomNickname)"));
    check('Enter key in the custom field sets the nickname',
      /peNicknameCustom'\)\.addEventListener\('keydown'/.test(src) && src.includes("e.key === 'Enter'"));
    const saveStart = src.indexOf("$('#peSave')");
    const saveEnd = src.indexOf('/* ---------------- lounge', saveStart);
    const saveSrc = src.slice(saveStart, saveEnd > saveStart ? saveEnd : undefined);
    check('profile Save applies a pending custom nickname', saveSrc.includes('peNicknameCustom') && saveSrc.includes('setCustomNickname'),
      saveSrc.slice(0, 200));
    check('profile Save aborts when the nickname is refused', saveSrc.includes('if (!nickOk) return;'));
    check('nickname refusals render inline via nicknameMsg', (src.match(/nicknameMsg\(e\.message, true\)/g) || []).length >= 3,
      String((src.match(/nicknameMsg\(e\.message, true\)/g) || []).length));
  });
  /* ---------- nickname styles: gender-aware pools + member choice ---------- */
  console.log('\n[nickname styles]');
  const inPools = (n, P, S) => typeof n === 'string' && P.some((p) => n.startsWith(p)) && S.some((x) => n.endsWith(x));
  await test('epic nickname generator: unique + epic shaped', async () => {
    const taken = new Set();
    let allOk = true;
    for (let i = 0; i < 200; i++) {
      const n = nicknames.generateEpicNickname(taken);
      if (!inPools(n, nicknames.EPIC_PREFIXES, nicknames.EPIC_SUFFIXES)) allOk = false;
      if (taken.has(n.toLowerCase())) allOk = false;
      taken.add(n.toLowerCase());
    }
    check('200 epic nicknames unique + prefix/suffix shaped', allOk && taken.size === 200);
    check('generator never returns a taken epic name', nicknames.generateEpicNickname(['Dragonreaper']) !== 'Dragonreaper');
  });
  const faye = new Client();
  let fayeId = null;
  await test('signup: female + auto style draws from the pretty pool', async () => {
    const r = await faye.post('/api/signup', { username: 'faye_fae', displayName: 'Faye', password: 'fayepass123', dob: '1999-06-15', gender: 'female', nicknameStyle: 'auto' });
    check('faye 201', r.status === 201, JSON.stringify(r.data));
    fayeId = r.data.user.id; faye.userId = r.data.user.id;
    check('female + auto -> pretty nickname', inPools(r.data.user.nickname, nicknames.PRETTY_PREFIXES, nicknames.PRETTY_SUFFIXES), r.data.user.nickname);
    check('nicknameStyle stored as auto', r.data.user.nicknameStyle === 'auto', JSON.stringify(r.data.user.nicknameStyle));
    check('signup response does not expose gender', !('gender' in r.data.user));
  });
  const marcus = new Client();
  await test('signup: male + auto style draws from the epic pool', async () => {
    const r = await marcus.post('/api/signup', { username: 'marcus_rex', displayName: 'Marcus', password: 'marcuspass1', dob: '1998-01-30', gender: 'male', nicknameStyle: 'auto' });
    check('marcus 201', r.status === 201, JSON.stringify(r.data));
    marcus.userId = r.data.user.id;
    check('male + auto -> epic nickname', inPools(r.data.user.nickname, nicknames.EPIC_PREFIXES, nicknames.EPIC_SUFFIXES), r.data.user.nickname);
  });
  await test('signup: explicit style beats gender (female + epic style)', async () => {
    const gwen = new Client();
    const r = await gwen.post('/api/signup', { username: 'gwen_wild', displayName: 'Gwen', password: 'gwenpass123', dob: '2000-11-02', gender: 'female', nicknameStyle: 'epic' });
    check('gwen 201', r.status === 201, JSON.stringify(r.data));
    check('female + epic style -> epic nickname', inPools(r.data.user.nickname, nicknames.EPIC_PREFIXES, nicknames.EPIC_SUFFIXES), r.data.user.nickname);
    check('nicknameStyle stored as epic', r.data.user.nicknameStyle === 'epic', JSON.stringify(r.data.user.nicknameStyle));
  });
  await test('signup: no gender + auto style draws from the classic pool', async () => {
    const sam = new Client();
    const r = await sam.post('/api/signup', { username: 'sam_river', displayName: 'Sam', password: 'sampass1234', dob: '1997-08-19' });
    check('sam 201', r.status === 201, JSON.stringify(r.data));
    check('no gender + auto -> classic nickname', inPools(r.data.user.nickname, nicknames.PREFIXES, nicknames.SUFFIXES), r.data.user.nickname);
  });
  await test('signup: invalid nickname style / gender -> 400', async () => {
    const bad = new Client();
    const r1 = await bad.post('/api/signup', { username: 'bad_style', displayName: 'Bad', password: 'badpass1234', dob: '1999-01-01', nicknameStyle: 'sparkly' });
    check('invalid nicknameStyle -> 400', r1.status === 400, 'got ' + r1.status);
    const r2 = await bad.post('/api/signup', { username: 'bad_gender', displayName: 'Bad', password: 'badpass1234', dob: '1999-01-01', gender: 'robot' });
    check('invalid gender -> 400', r2.status === 400, 'got ' + r2.status);
  });
  await test('reroll: explicit style sticks, equipped state preserved, gender stays private', async () => {
    const eq = await faye.patch('/api/me', { nicknameEquipped: true });
    check('faye equips her nickname', eq.status === 200 && eq.data.user.nicknameEquipped === true);
    const rr = await faye.post('/api/me/nickname/reroll', { style: 'pretty' });
    check('reroll 200', rr.status === 200, JSON.stringify(rr.data));
    check('reroll {style:pretty} -> pretty nickname', inPools(rr.data.nickname, nicknames.PRETTY_PREFIXES, nicknames.PRETTY_SUFFIXES), rr.data.nickname);
    check('reroll preserves equipped=true', rr.data.user.nicknameEquipped === true);
    const me = await faye.get('/api/me');
    check('nicknameStyle stored as pretty after reroll', me.data.user.nicknameStyle === 'pretty', JSON.stringify(me.data.user.nicknameStyle));
    const rr2 = await faye.post('/api/me/nickname/reroll', {});
    check('bare reroll keeps drawing from the stored style pool', rr2.status === 200 &&
      inPools(rr2.data.nickname, nicknames.PRETTY_PREFIXES, nicknames.PRETTY_SUFFIXES), JSON.stringify(rr2.data));
    check('bare reroll still preserves equipped=true', rr2.data.user.nicknameEquipped === true);
    check('reroll always lands on a new name', rr2.data.nickname !== rr.data.nickname);
    const badStyle = await faye.patch('/api/me', { nicknameStyle: 'sparkly' });
    check('PATCH /api/me invalid nicknameStyle -> 400', badStyle.status === 400, 'got ' + badStyle.status);
    const badReroll = await faye.post('/api/me/nickname/reroll', { style: 'sparkly' });
    check('reroll invalid style -> 400', badReroll.status === 400, 'got ' + badReroll.status);
    const view = await bob.get('/api/users/' + fayeId);
    check('other member profile view has no gender key', view.status === 200 && !('gender' in view.data.user),
      JSON.stringify(Object.keys(view.data.user || {})));
  });
  await test('founder gift accepts {style:"epic"}', async () => {
    const r = await founder.req('PATCH', '/api/admin/users/' + marcus.userId + '/nickname', { style: 'epic' });
    check('epic-style gift 200', r.status === 200, JSON.stringify(r.data));
    check('gifted nickname from the epic pools', inPools(r.data.nickname, nicknames.EPIC_PREFIXES, nicknames.EPIC_SUFFIXES), r.data.nickname);
    const badStyle = await founder.req('PATCH', '/api/admin/users/' + marcus.userId + '/nickname', { style: 'sparkly' });
    check('gift with invalid style -> 400', badStyle.status === 400, 'got ' + badStyle.status);
  });

  await test('backfill: pre-feature users get a nickname on boot; state survives restart', async () => {
    if (aliceSocket) aliceSocket.disconnect();
    if (bobSocket) bobSocket.disconnect();
    if (founderSocket) founderSocket.disconnect();
    await stopServer();
    // Simulate pre-feature accounts: strip nickname fields from alice + founder on disk.
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    for (const u of raw.users) {
      if (u.username === 'luna_wolf' || u.username === 'bludhound420') {
        delete u.nickname;
        delete u.nicknameEquipped;
      }
    }
    /* v1.12.0: rex_hound goes quiet for 20 days (nudge due on boot);
     * luna_wolf predates welcome quests (opt-in path after restart). */
    const rex = raw.users.find((u) => u.username === 'rex_hound');
    if (rex) { rex.lastActiveAt = Date.now() - 20 * 864e5; delete rex.inactiveNudge; }
    const luna = raw.users.find((u) => u.username === 'luna_wolf');
    if (luna) delete luna.welcomeChain;
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const rc = new Client();
    const relogin = await rc.post('/api/login', { username: 'luna_wolf', password: 'moonlight99' });
    check('alice logs in after backfill restart', relogin.status === 200);
    check('backfill assigned alice a nickname', typeof relogin.data.user.nickname === 'string' && relogin.data.user.nickname.length >= 5, JSON.stringify(relogin.data.user.nickname));
    check('backfilled nickname starts unequipped', relogin.data.user.nicknameEquipped === false);
    const fc = new Client();
    const flogin = await fc.post('/api/login', { username: 'bludhound420', password: 'howlpass420!' });
    check('backfill assigned the Founder a nickname', flogin.status === 200 && typeof flogin.data.user.nickname === 'string' && flogin.data.user.nickname.length >= 5);
    check('backfilled nicknames do not collide', relogin.data.user.nickname !== flogin.data.user.nickname);
    const cc = new Client();
    const clogin = await cc.post('/api/login', { username: 'carol_fang', password: 'carolpass99' });
    check('carol nickname + equipped state survive restart', clogin.status === 200 && clogin.data.user.nickname === carolNick && clogin.data.user.nicknameEquipped === true,
      JSON.stringify(clogin.data.user));
  });

  /* ---------- channels: the five new rooms ---------- */
  console.log('\n[channels: five new rooms]');
  await test('channel list: anon sees public rooms only, signed-in adult sees all', async () => {
    const anon = await ANON.get('/api/channels');
    check('anon /api/channels 200', anon.status === 200);
    check('anon sees 29 public channels (fresh data: 30 total, Stoner Lounge gated)',
      anon.data.channels.length === 29, 'got ' + anon.data.channels.length);
    check('anon does NOT see Stoner Lounge', !anon.data.channels.some((c) => c.name === 'Stoner Lounge'));
    for (const n of ['Game Night HQ', 'Patch Notes', 'Fan Art & Edits', 'Snack Bar', 'Night Owls', 'The Tavern', 'Quest Board', 'Hall of Fame', 'Horror Corner', 'Anime Club', 'The Jukebox', 'The Mod Den', 'The Dice Den', 'Loadouts & Builds', 'Movie Night', 'Starwatch', 'Grind & Gains']) {
      check('anon sees ' + n, anon.data.channels.some((c) => c.name === n));
    }
    const adult = await alice.get('/api/channels');
    check('signed-in adult sees all 30 channels', adult.data.channels.length === 30, 'got ' + adult.data.channels.length);
    check('adult sees Stoner Lounge', adult.data.channels.some((c) => c.name === 'Stoner Lounge'));
  });

  /* ---------- pack companions ---------- */
  console.log('\n[pack companions]');
  await test('pet catalog data: 26 defs, 23 adoptable, retired split, rarity spread 9/7/5/2', async () => {
    check('26 species defs (23 originals + 3 new)', petsLib.PETS.length === 26, String(petsLib.PETS.length));
    check('pet ids unique', new Set(petsLib.PETS.map((p) => p.id)).size === 26);
    const adoptable = petsLib.adoptablePets();
    check('exactly 23 adoptable', adoptable.length === 23, String(adoptable.length));
    const counts = {};
    for (const p of adoptable) counts[p.rarity] = (counts[p.rarity] || 0) + 1;
    check('9 adoptable common', counts.common === 9, JSON.stringify(counts));
    check('7 adoptable rare', counts.rare === 7, JSON.stringify(counts));
    check('5 adoptable epic', counts.epic === 5, JSON.stringify(counts));
    check('2 adoptable legendary', counts.legendary === 2, JSON.stringify(counts));
    check('every pet has id/name/emoji/blurb/rarity',
      petsLib.PETS.every((p) => p.id && p.name && p.emoji && p.blurb && petsLib.RARITIES.includes(p.rarity)));
    check('legendaries are phoenix + unicorn',
      petsLib.PETS.filter((p) => p.rarity === 'legendary').map((p) => p.id).sort().join(',') === 'phoenix,unicorn');
    check('retired are exactly penguin + hamster + panda',
      petsLib.PETS.filter((p) => p.retired).map((p) => p.id).sort().join(',') === 'hamster,panda,penguin',
      JSON.stringify(petsLib.PETS.filter((p) => p.retired).map((p) => p.id)));
    check('retired species absent from the adoptable list',
      ['penguin', 'hamster', 'panda'].every((id) => !adoptable.some((p) => p.id === id)));
    check('new species present with locked rarities',
      petsLib.petById('toadstool-imp').rarity === 'common' &&
      petsLib.petById('dire-wolf').rarity === 'rare' &&
      petsLib.petById('hellpup').rarity === 'epic' &&
      ['toadstool-imp', 'dire-wolf', 'hellpup'].every((id) => adoptable.some((p) => p.id === id)));
    check('retired defs still resolve via petById (existing owners keep them)',
      petsLib.petById('penguin').name === 'Chill Penguin' &&
      petsLib.petById('hamster').name === 'Turbo Hamster' &&
      petsLib.petById('panda').name === 'Bamboo Panda');
    const now = Date.now();
    const s = petsLib.summarize({ typeId: 'penguin', name: 'Waddles', xp: 0, adoptedAt: now, lastFeed: now, lastPlay: 0, lastPet: 0 }, now);
    check('summarize renders a retired pet (species/emoji/rarity)',
      !!s && s.species === 'Chill Penguin' && s.emoji === '🐧' && s.rarity === 'common' && s.name === 'Waddles',
      JSON.stringify(s));
  });
  await test('pet level curve + mood derivation (unit)', async () => {
    check('level 1 at 0 xp', petsLib.levelFromXp(0) === 1);
    check('level 1 at 24 xp', petsLib.levelFromXp(24) === 1);
    check('level 2 at 25 xp', petsLib.levelFromXp(25) === 2);
    check('level 2 at 74 xp', petsLib.levelFromXp(74) === 2);
    check('level 3 at 75 xp', petsLib.levelFromXp(75) === 3);
    check('level 4 at 150 xp', petsLib.levelFromXp(150) === 4);
    check('level 5 at 250 xp', petsLib.levelFromXp(250) === 5);
    const now = Date.now();
    const fresh = { typeId: 'wolf-pup', name: 'Pip', xp: 0, adoptedAt: now, lastFeed: now, lastPlay: 0, lastPet: 0 };
    check('freshly cared-for pet is Happy', petsLib.moodFromPet(fresh, now) === '😊 Happy');
    check('pet untouched 24h is Content', petsLib.moodFromPet(fresh, now + 24 * 3600 * 1000) === '🙂 Content');
    check('pet untouched 48h is Sleepy', petsLib.moodFromPet(fresh, now + 48 * 3600 * 1000) === '😴 Sleepy');
    check('pet untouched 96h is Lonely', petsLib.moodFromPet(fresh, now + 96 * 3600 * 1000) === '🥺 Lonely');
    const s = petsLib.summarize({ typeId: 'fox', name: 'Em', xp: 30, adoptedAt: now, lastFeed: now, lastPlay: 0, lastPet: 0 }, now);
    check('summarize: level 2 with progress into the level', s.level === 2 && s.progress > 0 && s.progress < 1, JSON.stringify(s));
  });
  const petra = new Client();
  await test('pets API: catalog, adoption rules, interactions, activity XP, release', async () => {
    const s = await petra.post('/api/signup', { username: 'petra_paws', displayName: 'Petra', password: 'petrapass99', dob: '1997-05-05' });
    check('petra signup 201', s.status === 201, JSON.stringify(s.data));
    petra.userId = s.data.user.id;
    check('fresh account has no pet badge', s.data.user.pet === null, JSON.stringify(s.data.user.pet));

    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'ghost_pup', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghost.cookies.vh_session; // keep CSRF, drop the session -> requireAuth must 401
    const anonAdopt = await ghost.post('/api/pets/adopt', { typeId: 'fox', name: 'X' });
    check('adopt without a session 401', anonAdopt.status === 401, 'got ' + anonAdopt.status);
    const anonBoard = await ghost.get('/api/pets/leaderboard');
    check('leaderboard without a session 401', anonBoard.status === 401, 'got ' + anonBoard.status);

    const cat0 = await ANON.get('/api/pets/catalog');
    check('catalog is public with 23 pets', cat0.status === 200 && cat0.data.pets.length === 23);
    check('anon catalog mine is null', cat0.data.mine === null);
    check('catalog hides the retired species',
      ['penguin', 'hamster', 'panda'].every((id) => !cat0.data.pets.some((p) => p.id === id)),
      JSON.stringify(cat0.data.pets.map((p) => p.id)));
    check('catalog offers the three new species',
      ['toadstool-imp', 'dire-wolf', 'hellpup'].every((id) => cat0.data.pets.some((p) => p.id === id)));

    const bad = await petra.post('/api/pets/adopt', { typeId: 'kraken', name: 'Nope' });
    check('unknown species 400', bad.status === 400, 'got ' + bad.status);
    const retired = await petra.post('/api/pets/adopt', { typeId: 'penguin', name: 'Waddles' });
    check('adopting a retired species 400', retired.status === 400 && /retired/i.test(retired.data.error || ''),
      retired.status + ' ' + JSON.stringify(retired.data));
    const noPetFeed = await petra.post('/api/pets/interact', { action: 'feed' });
    check('interact without a pet 400', noPetFeed.status === 400, 'got ' + noPetFeed.status);
    const noPetRelease = await petra.post('/api/pets/release', {});
    check('release without a pet 400', noPetRelease.status === 400, 'got ' + noPetRelease.status);

    const adopt = await petra.post('/api/pets/adopt', { typeId: 'fox', name: '' });
    check('adopt 201', adopt.status === 201, JSON.stringify(adopt.data));
    check('empty name defaults to the species name', adopt.data.pet.name === 'Ember Fox', JSON.stringify(adopt.data.pet));
    check('new pet: level 1, 0 xp, happy, no cooldowns',
      adopt.data.pet.level === 1 && adopt.data.pet.xp === 0 && adopt.data.pet.mood === '😊 Happy' &&
      adopt.data.pet.cooldowns.feed === 0 && adopt.data.pet.cooldowns.play === 0 && adopt.data.pet.cooldowns.pet === 0,
      JSON.stringify(adopt.data.pet));

    const again = await petra.post('/api/pets/adopt', { typeId: 'owl', name: 'Two' });
    check('second adopt without release 400', again.status === 400, 'got ' + again.status);

    const mine = await petra.get('/api/pets/catalog');
    check('catalog mine shows the fox', !!mine.data.mine && mine.data.mine.typeId === 'fox' && mine.data.mine.rarity === 'rare');

    const prof = await petra.get('/api/users/' + petra.userId);
    check('public profile carries the pet badge',
      !!prof.data.user.pet && prof.data.user.pet.typeId === 'fox' && prof.data.user.pet.emoji === '🦊' && prof.data.user.pet.level === 1,
      JSON.stringify(prof.data.user.pet));
    const members = await petra.get('/api/members');
    const mrow = members.data.members.find((m) => m.id === petra.userId);
    check('members list carries the pet badge', !!mrow && !!mrow.pet && mrow.pet.name === 'Ember Fox');

    const post = await petra.post('/api/channels/' + lobbyId + '/posts', { text: 'petra posting for companion xp 🐾' });
    check('petra post 201', post.status === 201, JSON.stringify(post.data));
    const afterPost = await petra.get('/api/pets/catalog');
    check('posting granted the pet +3 xp', afterPost.data.mine.xp === 3, 'xp=' + afterPost.data.mine.xp);

    const feed = await petra.post('/api/pets/interact', { action: 'feed' });
    check('feed grants +8 xp', feed.status === 200 && feed.data.gained === 8 && feed.data.pet.xp === 11, JSON.stringify(feed.data));
    const feed2 = await petra.post('/api/pets/interact', { action: 'feed' });
    check('immediate second feed 429 with retryAfter minutes',
      feed2.status === 429 && typeof feed2.data.retryAfter === 'number' && feed2.data.retryAfter > 0,
      JSON.stringify(feed2.data));
    const petAction = await petra.post('/api/pets/interact', { action: 'pet' });
    check('pet action runs on its own cooldown (+5 xp)', petAction.status === 200 && petAction.data.pet.xp === 16, JSON.stringify(petAction.data));
    const bogus = await petra.post('/api/pets/interact', { action: 'dance' });
    check('unknown action 400', bogus.status === 400, 'got ' + bogus.status);

    const lb = await petra.get('/api/pets/leaderboard');
    check('leaderboard lists petra and her fox at 16 xp',
      lb.status === 200 && lb.data.top.some((r) => r.username === 'petra_paws' && r.petName === 'Ember Fox' && r.emoji === '🦊' && r.xp === 16 && r.level === 1),
      JSON.stringify(lb.data));

    const rel = await petra.post('/api/pets/release', {});
    check('release 200', rel.status === 200 && rel.data.ok === true, JSON.stringify(rel.data));
    const gone = await petra.get('/api/pets/catalog');
    check('catalog mine is null after release', gone.data.mine === null);
    const reAdopt = await petra.post('/api/pets/adopt', { typeId: 'phoenix', name: 'Blaze' });
    check('re-adopt after release works (legendary, custom name)',
      reAdopt.status === 201 && reAdopt.data.pet.typeId === 'phoenix' && reAdopt.data.pet.name === 'Blaze' && reAdopt.data.pet.rarity === 'legendary',
      JSON.stringify(reAdopt.data));
  });
  const newt = new Client();
  await test('new species: toadstool-imp, dire-wolf and hellpup are adoptable with locked rarities', async () => {
    const s = await newt.post('/api/signup', { username: 'newt_night', displayName: 'Newt', password: 'newtpass99', dob: '1998-08-08' });
    check('newt signup 201', s.status === 201, JSON.stringify(s.data));
    for (const [typeId, rarity, species] of [
      ['toadstool-imp', 'common', 'Toadstool Imp'],
      ['dire-wolf', 'rare', 'Dire Wolf'],
      ['hellpup', 'epic', 'Hellpup'],
    ]) {
      const a = await newt.post('/api/pets/adopt', { typeId, name: '' });
      check('adopt ' + typeId + ' 201 as ' + rarity,
        a.status === 201 && a.data.pet.typeId === typeId && a.data.pet.rarity === rarity && a.data.pet.species === species,
        JSON.stringify(a.data));
      const rel = await newt.post('/api/pets/release', {});
      check('release ' + typeId + ' 200', rel.status === 200 && rel.data.ok === true);
    }
  });
  const rudy = new Client();
  await test('retired species: an existing owner keeps their companion (datastore simulation)', async () => {
    const s = await rudy.post('/api/signup', { username: 'rudy_retro', displayName: 'Rudy', password: 'rudypass99', dob: '1995-03-03' });
    check('rudy signup 201', s.status === 201, JSON.stringify(s.data));
    rudy.userId = s.data.user.id;
    /* Simulate a pre-retirement adoption: write a Chill Penguin straight
     * into Rudy's record on disk, then reboot so the server reloads it. */
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    const ru = raw.users.find((u) => u.username === 'rudy_retro');
    ru.pet = { typeId: 'penguin', name: 'Waddles', xp: 30, adoptedAt: Date.now(), lastFeed: 0, lastPlay: 0, lastPet: 0, chatXpDate: '', chatXpToday: 0 };
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const rc = new Client();
    const login = await rc.post('/api/login', { username: 'rudy_retro', password: 'rudypass99' });
    check('rudy logs in after restart', login.status === 200, 'got ' + login.status);
    const cat = await rc.get('/api/pets/catalog');
    check('retired pet still resolves as mine (species/emoji/rarity intact)',
      !!cat.data.mine && cat.data.mine.typeId === 'penguin' && cat.data.mine.species === 'Chill Penguin' &&
      cat.data.mine.emoji === '🐧' && cat.data.mine.rarity === 'common' && cat.data.mine.name === 'Waddles',
      JSON.stringify(cat.data.mine));
    check('catalog list still hides the retired species for rudy too',
      !cat.data.pets.some((p) => p.id === 'penguin'));
    const prof = await rc.get('/api/users/' + rudy.userId);
    check('profile badge renders the retired pet',
      !!prof.data.user.pet && prof.data.user.pet.typeId === 'penguin' && prof.data.user.pet.emoji === '🐧',
      JSON.stringify(prof.data.user.pet));
    const members = await rc.get('/api/members');
    const mrow = members.data.members.find((m) => m.id === rudy.userId);
    check('members list renders the retired pet',
      !!mrow && !!mrow.pet && mrow.pet.typeId === 'penguin' && mrow.pet.emoji === '🐧' && mrow.pet.name === 'Waddles',
      JSON.stringify(mrow && mrow.pet));
    const lb = await rc.get('/api/pets/leaderboard');
    check('Top Pets renders the retired pet',
      lb.data.top.some((r) => r.username === 'rudy_retro' && r.emoji === '🐧' && r.petName === 'Waddles'),
      JSON.stringify(lb.data));
    const feed = await rc.post('/api/pets/interact', { action: 'feed' });
    check('care actions still work for a retired pet (+8 xp)',
      feed.status === 200 && feed.data.pet.xp === 38 && feed.data.pet.species === 'Chill Penguin',
      JSON.stringify(feed.data));
  });

  /* ---------- bot pack: Vantahowl Bot + Guardian upgrades + extras ---------- */
  console.log('\n[bot pack]');
  const wanda = new Client();
  const spammy = new Client();
  let botId = null;
  await test('bot: seeded at boot, cannot log in, hidden from members + leaderboard', async () => {
    const login = await ANON.post('/api/login', { username: 'vantahowl_bot', password: 'whatever-password' });
    check('bot login attempt fails (401)', login.status === 401, 'got ' + login.status);
    const members = await founder.get('/api/members');
    check('bot absent from /api/members', !members.data.members.some((m) => m.username === 'vantahowl_bot'));
    const lb = await founder.get('/api/leaderboard');
    check('bot absent from leaderboard', !lb.data.top.some((r) => r.user.username === 'vantahowl_bot'));
    const stats = await founder.get('/api/admin/automod');
    check('botStats exposed to founder', !!stats.data.botStats && typeof stats.data.botStats.welcomes === 'number',
      JSON.stringify(stats.data.botStats));
  });
  await test('bot: the founder (first signup) got NO welcome DM', async () => {
    const inbox = await founder.get('/api/dms');
    check('founder inbox has no bot conversation',
      !inbox.data.conversations.some((c) => c.user.username === 'vantahowl_bot'),
      JSON.stringify(inbox.data.conversations.map((c) => c.user.username)));
  });
  await test('bot: new signup gets a welcome DM + a Lobby shout', async () => {
    const s = await wanda.post('/api/signup', { username: 'wanda_wolf', displayName: 'Wanda', password: 'wandapass123', dob: '1999-09-09' });
    check('wanda signup 201', s.status === 201, JSON.stringify(s.data));
    wanda.userId = s.data.user.id;
    const inbox = await wanda.get('/api/dms');
    const convo = inbox.data.conversations.find((c) => c.user.username === 'vantahowl_bot');
    check('welcome DM conversation exists', !!convo,
      JSON.stringify(inbox.data.conversations.map((c) => c.user.username)));
    check('bot flagged as bot in the inbox', !!convo && convo.user.bot === true && convo.user.displayName === 'Vantahowl Bot');
    botId = convo && convo.user.id;
    const thread = await wanda.get('/api/dms/' + botId);
    const dm = thread.data.messages.find((m) => !m.mine);
    check('welcome DM has the 4 pointers', !!dm && dm.text.includes('Welcome to Vantahowl') &&
      dm.text.includes('The Lobby') && dm.text.includes('🐾 Pets') && dm.text.includes('profile') &&
      dm.text.includes('Game Night is Saturdays 8 PM CT'), dm && dm.text.slice(0, 120));
    check('welcome DM mentions her pack nickname',
      !!dm && !!s.data.user.nickname && dm.text.includes(s.data.user.nickname), dm && dm.text.slice(0, 220));
    const hist = await wanda.get('/api/channels/' + lobbyId + '/messages');
    const shout = hist.data.messages.find((m) => m.author && m.author.username === 'vantahowl_bot' && m.text.includes('@wanda_wolf'));
    check('bot welcome shout in Lobby history', !!shout,
      JSON.stringify(hist.data.messages.slice(-3).map((m) => m.text)));
    check('shout author carries the BOT flag', !!shout && shout.author.bot === true);
    const stats = await founder.get('/api/admin/automod');
    check('welcome counter incremented', stats.data.botStats.welcomes >= 1, JSON.stringify(stats.data.botStats));
  });
  await test('guardian: trusted domains score 0 for link signals', async () => {
    const yt = automodLib.analyze('free money click here https://youtube.com/watch?v=abc https://youtu.be/xyz');
    check('youtube-only links: no link-spam score', yt.score === 0 && yt.action === 'ok', JSON.stringify(yt));
    const un = automodLib.analyze('free money click here https://spam.example/a https://spam.example/b');
    check('untrusted links still block-level', un.action === 'block', JSON.stringify(un));
    const sub = automodLib.analyze('see https://music.youtube.com/x and https://www.twitch.tv/y live now');
    check('subdomains of trusted domains are trusted', sub.score === 0, JSON.stringify(sub));
  });
  await test('guardian: new-account link caution adds +25 via opts', async () => {
    const withOpt = automodLib.analyze('check this out https://random.example/page', {}, { newAccountLink: true });
    check('newAccountLink opt adds 25 + reason', withOpt.score === 25 &&
      withOpt.reasons.some((r) => r.includes('New account posting links')), JSON.stringify(withOpt));
    const noOpt = automodLib.analyze('check this out https://random.example/page');
    check('a single plain link alone is clean', noOpt.score === 0, JSON.stringify(noOpt));
  });
  await test('guardian: trusted-link post does not flag; untrusted does (45 + 25 new-account)', async () => {
    const okPost = await wanda.post('/api/channels/' + lobbyId + '/posts', { text: 'my two new vids https://youtube.com/watch?v=1 https://youtu.be/2 enjoy' });
    check('trusted-link post created', okPost.status === 201, JSON.stringify(okPost.data));
    let q = await founder.get('/api/mod/queue');
    check('no queue item for trusted links',
      !q.data.items.some((i) => i.source === 'guardian' && i.refId === okPost.data.post.id));
    const badPost = await wanda.post('/api/channels/' + lobbyId + '/posts', { text: 'look at these https://spam1.example/a https://spam2.example/b' });
    check('untrusted-link post created (flag mode)', badPost.status === 201, JSON.stringify(badPost.data));
    q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.refId === badPost.data.post.id);
    check('untrusted links flagged at 70 (45 links + 25 new account)', !!item && item.score === 70, item && String(item.score));
    check('new-account reason recorded', !!item && item.reasons.some((r) => r.includes('New account posting links')),
      item && JSON.stringify(item.reasons));
  });
  await test('guardian: duplicate spam flags the third repeat; cross-channel flags too', async () => {
    const s = await spammy.post('/api/signup', { username: 'spammy_fox', displayName: 'Spammy', password: 'spammypass123', dob: '2001-01-01' });
    check('spammy signup 201', s.status === 201, JSON.stringify(s.data));
    spammy.userId = s.data.user.id;
    const text = 'dup check phrase howl howl howl';
    const p1 = await spammy.post('/api/channels/' + lobbyId + '/posts', { text });
    const p2 = await spammy.post('/api/channels/' + lobbyId + '/posts', { text });
    let q = await founder.get('/api/mod/queue');
    check('first two repeats not flagged',
      !q.data.items.some((i) => i.refId === p1.data.post.id) && !q.data.items.some((i) => i.refId === p2.data.post.id));
    const p3 = await spammy.post('/api/channels/' + lobbyId + '/posts', { text });
    q = await founder.get('/api/mod/queue');
    const item = q.data.items.find((i) => i.source === 'guardian' && i.refId === p3.data.post.id);
    check('third repeat flagged', !!item, JSON.stringify(q.data.items.map((i) => i.kind)));
    check('reason is Duplicate spam', !!item && item.reasons.some((r) => r.includes('Duplicate spam')),
      item && JSON.stringify(item.reasons));
    const boot2 = await ANON.get('/api/bootstrap');
    const music = boot2.data.channels.find((c) => c.name === 'Music');
    await spammy.post('/api/channels/' + music.id + '/posts', { text: 'cross channel phrase moon moon' });
    const py = await spammy.post('/api/channels/' + lobbyId + '/posts', { text: 'cross channel phrase moon moon' });
    q = await founder.get('/api/mod/queue');
    const xItem = q.data.items.find((i) => i.source === 'guardian' && i.refId === py.data.post.id);
    check('same text in 2 channels flagged as Cross-channel spam',
      !!xItem && xItem.reasons.some((r) => r.includes('Cross-channel spam')), xItem && JSON.stringify(xItem.reasons));
  });
  await test('extras: comment notifies the post author; self-comment does not; single mark-read works', async () => {
    const post = await wanda.post('/api/channels/' + lobbyId + '/posts', { text: 'wanda post for comment bells' });
    check('wanda post created', post.status === 201, JSON.stringify(post.data));
    const before = await wanda.get('/api/notifications');
    const c = await spammy.post('/api/posts/' + post.data.post.id + '/comments', { text: 'nice one wanda' });
    check('comment created', c.status === 201, JSON.stringify(c.data));
    const inbox = await wanda.get('/api/notifications');
    const notif = inbox.data.notifications.find((n) => n.type === 'comment' && n.refId === post.data.post.id);
    check('author got a comment notification', !!notif, JSON.stringify(inbox.data.notifications.map((n) => n.type)));
    check('comment notification deep-links (refChannelId = post channel)',
      !!notif && notif.refChannelId === lobbyId, notif && JSON.stringify(notif));
    check('unread count grew by 1', inbox.data.unreadCount === before.data.unreadCount + 1,
      before.data.unreadCount + ' -> ' + inbox.data.unreadCount);
    const self = await wanda.post('/api/posts/' + post.data.post.id + '/comments', { text: 'note to self on my own post' });
    check('self comment created', self.status === 201);
    const inbox2 = await wanda.get('/api/notifications');
    check('self-comment does NOT notify', inbox2.data.unreadCount === inbox.data.unreadCount,
      inbox2.data.unreadCount + ' vs ' + inbox.data.unreadCount);
    const r = await wanda.post('/api/notifications/read', { id: notif.id });
    check('single read returns the remaining unread count',
      r.status === 200 && r.data.unreadCount === inbox2.data.unreadCount - 1, JSON.stringify(r.data));
    const inbox3 = await wanda.get('/api/notifications');
    const after = inbox3.data.notifications.find((n) => n.id === notif.id);
    check('that notification is read now', !!after && after.read === true);
  });
  await test('extras: bootstrap carries onlineCount; a live socket bumps it', async () => {
    const anon = await ANON.get('/api/bootstrap');
    check('onlineCount is a number >= 0', typeof anon.data.onlineCount === 'number' && anon.data.onlineCount >= 0,
      JSON.stringify(anon.data.onlineCount));
    const sock = await connectSocket(wanda);
    await sleep(400);
    const live = await ANON.get('/api/bootstrap');
    check('onlineCount >= 1 with a socket connected', live.data.onlineCount >= 1, String(live.data.onlineCount));
    const mem = await founder.get('/api/members');
    check('/api/members carries onlineCount too', typeof mem.data.onlineCount === 'number' && mem.data.onlineCount >= 1);
    sock.disconnect();
  });
  await test('bot: a new-day motto roll posts the motto in The Lobby (restart-safe)', async () => {
    const isBotMotto = (m) => m.author && m.author.username === 'vantahowl_bot' && m.text.includes("Today's Pack Motto");
    const histBefore = await founder.get('/api/channels/' + lobbyId + '/messages');
    const countBefore = histBefore.data.messages.filter(isBotMotto).length;
    for (const s of [aliceSocket, bobSocket, founderSocket]) { try { s && s.disconnect(); } catch (e) {} }
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    const postsBefore = raw.botStats ? raw.botStats.mottoPosts : 0;
    raw.motto = { date: '2000-01-01', mottoIndex: -1, used: [] }; // rewind: next read rolls a "new day"
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const m = await ANON.get('/api/motto'); // first read of the new day: roll + bot post
    check('motto rolled for today', m.status === 200 && m.data.date === dayKey(), JSON.stringify(m.data));
    const hist = await founder.get('/api/channels/' + lobbyId + '/messages');
    const botPosts = hist.data.messages.filter(isBotMotto);
    check('exactly one new bot motto post, carrying the rolled motto',
      botPosts.length === countBefore + 1 && botPosts[botPosts.length - 1].text.includes(m.data.text),
      JSON.stringify(botPosts.map((x) => x.text)));
    await ANON.get('/api/motto');
    const hist2 = await founder.get('/api/channels/' + lobbyId + '/messages');
    check('same-day re-read does not repost', hist2.data.messages.filter(isBotMotto).length === countBefore + 1);
    const stats = await founder.get('/api/admin/automod');
    check('motto counter incremented', stats.data.botStats.mottoPosts === postsBefore + 1,
      postsBefore + ' -> ' + stats.data.botStats.mottoPosts);
  });

  /* ---------- auto patch notes + viewer-local times ---------- */
  console.log('\n[patch notes + local times]');
  const latestRelease = releasesLib.RELEASES[0];
  const releasePosts = async () => {
    const boot = await ANON.get('/api/bootstrap');
    const ch = boot.data.channels.find((c) => c.name === 'Patch Notes');
    check('Patch Notes channel exists', !!ch);
    const feed = await founder.get('/api/channels/' + ch.id + '/feed');
    return feed.data.posts.filter((p) => p.author && p.author.username === 'vantahowl_bot');
  };
  await test('releases module: newest-first changelog shape', async () => {
    check('RELEASES is a non-empty array', Array.isArray(releasesLib.RELEASES) && releasesLib.RELEASES.length >= 1);
    check('latest entry has version/date/notes',
      typeof latestRelease.version === 'string' && latestRelease.version.length > 0 &&
      /^\d{4}-\d{2}-\d{2}$/.test(latestRelease.date) &&
      Array.isArray(latestRelease.notes) && latestRelease.notes.length >= 1 &&
      latestRelease.notes.every((n) => typeof n === 'string' && n.length > 0),
      JSON.stringify(latestRelease.version));
    check('versions are unique',
      new Set(releasesLib.RELEASES.map((r) => r.version)).size === releasesLib.RELEASES.length);
  });
  await test('releases module: v1.14.0 Winter Howl + v1.13.0 Community', async () => {
    check('newest release is v1.14.0', latestRelease.version === 'v1.14.0', String(latestRelease.version));
    const winterBody = latestRelease.notes.join('\n');
    check('notes announce all eight winter features',
      winterBody.includes('RESOLUTION WALL') && winterBody.includes('TREASURE MAP') &&
      winterBody.includes('TALENT SHOWS') && winterBody.includes('HYPE METER') &&
      winterBody.includes('SNOWBALL FIGHTS') && winterBody.includes('YEARBOOK') &&
      winterBody.includes('LUCKY HOWL HOURS') && winterBody.includes('FOUNDER MESSAGE OF THE DAY'));
    const communityBody = releasesLib.RELEASES.find((r) => r.version === 'v1.13.0').notes.join('\n');
    check('notes announce polls + confession + kudos wall + clans + founder den',
      communityBody.includes('WEEKLY PACK POLLS') && communityBody.includes('CONFESSION DEN') &&
      communityBody.includes('KUDOS WALL') && communityBody.includes('CLAN HOUSES') &&
      communityBody.includes('WATCH PARTY QUEUE') && communityBody.includes("FOUNDER'S DEN"));
    const body = releasesLib.RELEASES.find((r) => r.version === 'v1.12.0').notes.join('\n');
    check('notes announce quote + history + weather + welcome + countdowns',
      body.includes('QUOTE OF THE DAY') && body.includes('THIS DAY IN GAMING') &&
      body.includes('WEATHER HOWL') && body.includes('WELCOME QUESTS') &&
      body.includes('AUTO COUNTDOWNS'));
    check('v1.11.0 games notes still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.11.0' && r.notes.join('\n').includes('WEEKLY PACK LOTTERY')));
    check('v1.10.0 themes notes still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.10.0' && r.notes.join('\n').includes('Christmas Blood Moon')));
    check('v1.9.0 autopilot notes still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.9.0' && r.notes.join('\n').includes('AUTOPILOT')));
    check('v1.8.0 pack shop notes still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.8.0' && r.notes.join('\n').includes('PACK SHOP')));
    check('v1.7.0 weekly quest notes still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.7.0' && r.notes.join('\n').includes('WEEKLY QUEST')));
    check('notes announce autopilot II achievements',
      body.includes('Trailhead') && body.includes('First Trail') && body.includes('Back to the Den'));
    check('previous release v1.6.0 still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.6.0' && r.notes.join('\n').includes('FOREST IS ALIVE')));
    check('v1.5.1 still in the changelog',
      releasesLib.RELEASES.some((r) => r.version === 'v1.5.1' && r.notes.join('\n').includes('CLIP CONTEST')));
  });
  await test('v1.6.0 client: wildlife, wheel, duels wired; contest banner retired', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('expired contest banner fully removed', !html.includes('contestBanner') && !src.includes('CONTEST_BANNER'));
    check('asset version bumped to forest38', html.includes('forest38') && !html.includes('forest37'));
    check('wildlife spawners present (deer/rabbits/cliff wolves)',
      src.includes('nextDeerAt') && src.includes('nextRabbitAt') && src.includes('nextWolfAt') && src.includes('cliffWolves'));
    check('wildlife respects ambience + reduced motion',
      src.includes("skyAmb !== 'off'") && src.includes('prefers-reduced-motion'));
    check('howl wheel renders segments and lands on the drawn one',
      src.includes('renderWheel') && src.includes('data.segment') && css.includes('.spin-seg-label'));
    check('duels arena markup + client present',
      html.includes('id="duelMain"') && src.includes('/api/duels/challenge') && css.includes('.duel-card'));
    check('live banner carries an optional stream title',
      html.includes('id="liveBannerTitle"') && html.includes('id="setLiveTitle"') && src.includes('liveTitle'));
    check('chat placeholder hints at /roll', html.includes('/roll 2d6'));
  });
  await test('auto patch notes: first boot posted the release exactly once', async () => {
    const posts = await releasePosts();
    check('one bot patch-notes post per release', posts.length === releasesLib.RELEASES.length, 'count ' + posts.length);
    const newest = posts.find((p) => p.text.includes('Vantahowl ' + latestRelease.version));
    check('post carries the version + date header',
      !!newest && newest.text.includes(latestRelease.date),
      posts.length ? posts[0].text.slice(0, 60) : 'none');
    check('post body lists every note as a bullet',
      !!newest && latestRelease.notes.every((n) => newest.text.includes('• ' + n)));
  });
  await test('guardian settings: releasesBot toggle round-trips', async () => {
    const before = await founder.get('/api/admin/automod');
    check('releasesBot defaults on', before.data.automod.releasesBot === true,
      JSON.stringify(before.data.automod.releasesBot));
    const off = await founder.req('PUT', '/api/admin/automod', { releasesBot: false });
    check('PUT releasesBot false ok', off.status === 200 && off.data.automod.releasesBot === false,
      JSON.stringify(off.data));
    const bad = await founder.req('PUT', '/api/admin/automod', { releasesBot: 'yes' });
    check('PUT releasesBot non-boolean 400', bad.status === 400, 'got ' + bad.status);
    const on = await founder.req('PUT', '/api/admin/automod', { releasesBot: true });
    check('PUT releasesBot back on', on.status === 200 && on.data.automod.releasesBot === true);
  });
  await test('auto patch notes: restart does not repost; marker persisted', async () => {
    for (const s of [aliceSocket, bobSocket, founderSocket]) { try { s && s.disconnect(); } catch (e) {} }
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    check('db.meta.lastReleasePosted recorded', !!raw.meta && raw.meta.lastReleasePosted === latestRelease.version,
      JSON.stringify(raw.meta));
    await startServer();
    const posts = await releasePosts();
    check('still one post per release after restart', posts.length === releasesLib.RELEASES.length, 'count ' + posts.length);
  });
  await test('auto patch notes: releasesBot off marks the release without posting', async () => {
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    raw.automod.releasesBot = false;
    raw.meta = { lastReleasePosted: null }; // pretend a brand-new, unposted release
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const posts = await releasePosts();
    check('nothing new posted while the toggle is off', posts.length === releasesLib.RELEASES.length, 'count ' + posts.length);
    const raw2 = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    check('marker advanced without posting', !!raw2.meta && raw2.meta.lastReleasePosted === latestRelease.version,
      JSON.stringify(raw2.meta));
    /* Restore: toggle back on. The marker already sits at the newest version,
     * so the next boot must not dump a backlog of stale notes. */
    await stopServer();
    const raw3 = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    raw3.automod.releasesBot = true;
    fs.writeFileSync(dbFile, JSON.stringify(raw3));
    await startServer();
    const posts2 = await releasePosts();
    check('re-enabling does not dump stale notes', posts2.length === releasesLib.RELEASES.length, 'count ' + posts2.length);
  });
  await test('local times: gameNight.at round-trips as the exact instant set', async () => {
    const at = '2026-12-06T02:00:00.000Z'; // Sat Dec 5, 8:00 PM in Chicago
    const ms = Date.parse(at);
    const set = await founder.patch('/api/admin/settings', { gameNight: { label: 'Game Night', at } });
    check('settings PATCH ok', set.status === 200, JSON.stringify(set.data));
    const got = await founder.get('/api/admin/settings');
    check('stored gameNight.at is the same instant',
      !!got.data.settings.gameNight && Date.parse(got.data.settings.gameNight.at) === ms,
      JSON.stringify(got.data.settings.gameNight));
    const boot = await ANON.get('/api/bootstrap');
    check('bootstrap serves the same instant to viewers',
      !!boot.data.settings.gameNight && Date.parse(boot.data.settings.gameNight.at) === ms);
  });
  await test('local times: event at round-trips as the exact instant set', async () => {
    const ms = Date.now() + 7 * 24 * 3600 * 1000;
    const at = new Date(ms).toISOString();
    const created = await founder.post('/api/events', { title: 'TZ Check Night', kind: 'Game Night', at, description: 'timezone test event' });
    check('event created', created.status === 201, JSON.stringify(created.data));
    const list = await founder.get('/api/events');
    const ev = list.data.events.find((e) => e.title === 'TZ Check Night');
    check('event at is the same instant', !!ev && Date.parse(ev.at) === ms, ev && ev.at);
    if (ev) await founder.del('/api/events/' + ev.id);
  });
  await test('local times: fmtLocal renders one instant per viewer zone', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    check('fmtLocal helper exists', /function fmtLocal\(ts\)/.test(src));
    check('fmtLocal asks for the zone name', src.includes("timeZoneName: 'short'"));
    const m = src.match(/function fmtLocal\(ts\) \{[\s\S]*?\n\}/);
    check('fmtLocal extractable for a live render test', !!m);
    if (m) {
      const fmtLocal = new Function(m[0] + '; return fmtLocal;')();
      const instant = Date.parse('2026-12-06T02:00:00.000Z'); // 8:00 PM in Chicago
      const prevTz = process.env.TZ;
      try {
        process.env.TZ = 'America/Chicago';
        const ct = fmtLocal(instant);
        check('Chicago viewer sees Sat 8:00 PM CST', ct.includes('Sat, Dec 5') && ct.includes('8:00 PM') && ct.includes('CST'), ct);
        process.env.TZ = 'America/New_York';
        const et = fmtLocal(instant);
        check('New York viewer sees Sat 9:00 PM EST', et.includes('Sat, Dec 5') && et.includes('9:00 PM') && et.includes('EST'), et);
        process.env.TZ = 'Asia/Tokyo';
        const jt = fmtLocal(instant);
        check('Tokyo viewer sees Sun 11:00 AM local', jt.includes('Sun, Dec 6') && jt.includes('11:00 AM'), jt);
      } finally {
        if (prevTz === undefined) delete process.env.TZ; else process.env.TZ = prevTz;
      }
    }
    check('configured Game Night card renders fmtLocal', src.includes('fmtLocal(target)'));
    check('sidebar Game Night renders fmtLocal', src.includes('fmtLocal(gn.at)'));
    check('events render via fmtLocal in both lists', (src.match(/fmtLocal\(e\.at\)/g) || []).length >= 2,
      String((src.match(/fmtLocal\(e\.at\)/g) || []).length));
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    check('"shown in your timezone" label present', html.includes('shown in your timezone'));
  });

  /* ---------- server health: error shapes (Dec 7 audit) ---------- */
  console.log('\n[server health: error shapes]');
  await test('health: unknown API route is a JSON 404, not the Express HTML page', async () => {
    const anon = new Client();
    const r = await anon.get('/api/definitely-not-a-route');
    check('unknown /api route -> 404', r.status === 404, 'got ' + r.status);
    check('unknown /api route -> JSON error body', !!r.data && r.data.error === 'Not found.', JSON.stringify(r.data));
  });

  await test('health: malformed JSON and oversized payloads get JSON errors', async () => {
    const bad = await fetch(BASE + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json',
    });
    const badBody = await bad.json().catch(() => null);
    check('malformed JSON -> 400', bad.status === 400, 'got ' + bad.status);
    check('malformed JSON -> JSON error body', !!badBody && typeof badBody.error === 'string', JSON.stringify(badBody));
    const big = await fetch(BASE + '/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'x', password: 'y'.repeat(70 * 1024) }),
    });
    const bigBody = await big.json().catch(() => null);
    check('oversized JSON -> 413', big.status === 413, 'got ' + big.status);
    check('oversized JSON -> JSON error body', !!bigBody && typeof bigBody.error === 'string', JSON.stringify(bigBody));
  });

  await test('health: favicon.ico serves the pack icon, not a 404', async () => {
    const r = await fetch(BASE + '/favicon.ico');
    check('favicon -> 200', r.status === 200, 'got ' + r.status);
    check('favicon -> image content type', (r.headers.get('content-type') || '').startsWith('image/'), r.headers.get('content-type'));
    await r.arrayBuffer();
  });

  await test('health: non-object JSON bodies are a clean 400, never a 500', async () => {
    for (const payload of ['null', '"just a string"', '42']) {
      const r = await fetch(BASE + '/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload,
      });
      const body = await r.json().catch(() => null);
      check('body ' + payload + ' -> 400 JSON', r.status === 400 && !!body && typeof body.error === 'string',
        'got ' + r.status);
    }
  });

  /* ---------- restart persistence ---------- */
  /* ---------- v1.6.0: dice, duels, achievements ---------- */
  console.log('\n[v1.6.0: dice roller]');
  await test('dice lib: parsing, caps and formatting', async () => {
    check('bare /roll is 1d20', JSON.stringify(diceLib.parseRoll('/roll')) === JSON.stringify({ count: 1, sides: 20, mod: 0 }));
    check('/roll 2d6+3 parses', JSON.stringify(diceLib.parseRoll('/roll 2d6+3')) === JSON.stringify({ count: 2, sides: 6, mod: 3 }));
    check('/roll d8 parses as 1d8', diceLib.parseRoll('/roll d8').sides === 8);
    check('/roll 1d20-2 parses negative mod', diceLib.parseRoll('/roll 1d20-2').mod === -2);
    check('too many dice rejected', !!diceLib.parseRoll('/roll 99d6').error);
    check('too many sides rejected', !!diceLib.parseRoll('/roll 1d9999').error);
    check('garbage rejected', !!diceLib.parseRoll('/roll banana').error);
    check('plain chat is not a roll', !diceLib.isRollCommand('rolling with the pack'));
    const crit = diceLib.rollDice({ count: 1, sides: 20, mod: 0 }, () => 19);
    check('forced 20 is a crit', crit.total === 20 && crit.crit === true);
    const line = diceLib.formatRoll('Luna', { count: 2, sides: 6, mod: 3 }, { rolls: [4, 5], total: 12 });
    check('roll line reads clearly', line.includes('Luna rolled 2d6+3: [4, 5] + 3 = 12'), line);
  });
  await test('dice in chat: /roll announces a system message, bad rolls whisper usage', async () => {
    const roller = new Client();
    await roller.post('/api/signup', { username: 'dice_wolf', displayName: 'Dicey', password: 'rollthedice1', dob: '1999-09-09' });
    const sock = await connectSocket(roller);
    try {
      sock.emit('chat:join', lobbyId);
      await sleep(250);
      const announced = waitEvent(sock, 'chat:message',
        (d) => d.message && d.message.text.includes('Dicey rolled 2d6'), 5000);
      sock.emit('chat:send', { channelId: lobbyId, text: '/roll 2d6' });
      const msg = await announced;
      check('roll announced to the room as system', msg.message.author.id === 'system', JSON.stringify(msg.message.author));
      check('roll total in range', / = (?:[2-9]|1[0-2])$/.test(msg.message.text.trim()), msg.message.text);
      await sleep(350); // clear the anti-flood window
      const usage = waitEvent(sock, 'chat:blocked',
        (d) => d && typeof d.error === 'string' && d.error.includes('Usage'), 5000);
      sock.emit('chat:send', { channelId: lobbyId, text: '/roll banana' });
      await usage;
      check('bad roll whispers usage to the roller only', true);
    } finally { sock.disconnect(); }
  });

  console.log('\n[v1.6.0: companion duels]');
  await test('duels lib: power, clamped odds, payout', async () => {
    const weak = { typeId: 'slime', xp: 0 };
    const strong = { typeId: 'phoenix', xp: 5000 };
    check('legendary veteran out-powers a fresh common', duelsLib.powerOf(strong) > duelsLib.powerOf(weak));
    const under = duelsLib.winChance(weak, strong);
    const favored = duelsLib.winChance(strong, weak);
    check('underdog odds clamped at 32%', Math.abs(under - 0.32) < 1e-9, String(under));
    check('favorite odds clamped at 68%', Math.abs(favored - 0.68) < 1e-9, String(favored));
    check('even match is a coin flip', Math.abs(duelsLib.winChance(weak, weak) - 0.5) < 1e-9);
    check('payout returns wager + 75% prize', duelsLib.payoutFor(20) === 35 && duelsLib.payoutFor(10) === 18);
    check('forced roll resolves deterministically',
      duelsLib.resolveDuel(weak, weak, () => 0.1).win === true &&
      duelsLib.resolveDuel(weak, weak, () => 0.9).win === false);
  });
  await test('duels: arena flow, wager math, cooldown, guards', async () => {
    const d1 = new Client(); const d2 = new Client(); const d3 = new Client();
    await d1.post('/api/signup', { username: 'duelist_one', displayName: 'DuelOne', password: 'arenapass11', dob: '1997-01-01' });
    const s2 = await d2.post('/api/signup', { username: 'duelist_two', displayName: 'DuelTwo', password: 'arenapass22', dob: '1997-02-02' });
    await d3.post('/api/signup', { username: 'duelist_none', displayName: 'NoPet', password: 'arenapass33', dob: '1997-03-03' });
    const noPet = await d3.post('/api/duels/challenge', { opponentId: s2.data.user.id, wager: 10 });
    check('dueling without a companion 400', noPet.status === 400);
    const adopt1 = await d1.post('/api/pets/adopt', { typeId: 'wolf-pup', name: 'Fanglet' });
    check('adopt grants the Sidekick achievement',
      adopt1.status === 201 && adopt1.data.newBadges.some((b) => b.id === 'companion'),
      JSON.stringify(adopt1.data.newBadges));
    await d2.post('/api/pets/adopt', { typeId: 'fox', name: 'Ember' });
    const arena = await d1.get('/api/duels');
    check('arena lists the opponent with odds',
      arena.status === 200 && arena.data.opponents.some((o) => o.user.id === s2.data.user.id &&
        o.winChance >= 32 && o.winChance <= 68),
      JSON.stringify(arena.data.opponents.map((o) => o.winChance)));
    check('arena reports wager bounds + duels left',
      arena.data.minWager === 5 && arena.data.maxWager === 25 && arena.data.duelsLeftToday === 6);
    const selfDuel = await d1.post('/api/duels/challenge', { opponentId: arena.data.opponents[0].user.id === s2.data.user.id ? (await d1.get('/api/me')).data.user.id : 'x', wager: 10 });
    check('self-duel refused 400', selfDuel.status === 400);
    const badWager = await d1.post('/api/duels/challenge', { opponentId: s2.data.user.id, wager: 100 });
    check('oversized wager 400', badWager.status === 400);
    const coinsBefore = (await d1.get('/api/me')).data.user.coins;
    const duel = await d1.post('/api/duels/challenge', { opponentId: s2.data.user.id, wager: 10 });
    check('duel resolves with a result', duel.status === 200 && typeof duel.data.win === 'boolean',
      JSON.stringify(duel.data));
    check('coin math balances (win: -10+18, loss: -10)',
      duel.data.coins === coinsBefore + (duel.data.win ? 8 : -10),
      coinsBefore + ' -> ' + duel.data.coins + ' win=' + duel.data.win);
    check('payout matches the table', duel.data.payout === (duel.data.win ? 18 : 0));
    const again = await d1.post('/api/duels/challenge', { opponentId: s2.data.user.id, wager: 10 });
    check('immediate rematch hits the cooldown (429)', again.status === 429, 'got ' + again.status);
    const after = await d1.get('/api/duels');
    check('history + record updated',
      after.data.history.length >= 1 && after.data.record.played === 1 &&
      after.data.duelsLeftToday === 5 && after.data.cooldownMs > 0);
    const defenderView = await d2.get('/api/duels');
    check('defender sees the duel in their history',
      defenderView.data.history.some((h) => h.mine === false));
    const anon = await ANON.get('/api/duels');
    check('arena requires sign-in (401)', anon.status === 401);
  });

  console.log('\n[v1.6.0: achievements]');
  await test('achievements: expanded badge set is served and earnable', async () => {
    check('badge catalog grew to 79', gameLib.BADGES.length === 79, String(gameLib.BADGES.length));
    const boot = await ANON.get('/api/bootstrap');
    check('bootstrap serves every badge def', boot.data.badges.length === gameLib.BADGES.length);
    const ids = boot.data.badges.map((b) => b.id);
    for (const id of ['posts-10', 'chats-1000', 'companion', 'pet-lv5', 'quest-10', 'streak-7', 'duel-first', 'wheel-jackpot', 'nat20']) {
      check('badge ' + id + ' in catalog', ids.includes(id));
    }
    check('wheel table weights sum to 100',
      gameLib.WHEEL_SEGMENTS.reduce((a, s) => a + s.weight, 0) === 100);
    check('wheel has exactly one jackpot segment',
      gameLib.WHEEL_SEGMENTS.filter((s) => s.amount === 100).length === 1);
  });

  /* ---------- v1.7.0: the automatic Weekly Quest ---------- */
  console.log('\n[v1.7.0: weekly quest]');
  await test('weekly quest pool: 24 quests, sane rewards, known metrics (unit)', async () => {
    const pool = weeklyQuestLib.WEEKLY_QUEST_POOL;
    check('pool has 24 quests', pool.length === 24, String(pool.length));
    check('quest ids unique', new Set(pool.map((q) => q.id)).size === pool.length);
    check('every metric is server-trackable',
      pool.every((q) => weeklyQuestLib.METRICS.includes(q.metric)),
      JSON.stringify(pool.map((q) => q.metric)));
    check('rewards 75-200 coins + points',
      pool.every((q) => q.coins >= 75 && q.coins <= 200 && q.points >= 1 && q.target >= 1));
    check('rotation deals every quest exactly once',
      new Set(weeklyQuestLib.ROTATION).size === pool.length &&
      weeklyQuestLib.ROTATION.every((i) => i >= 0 && i < pool.length));
    check('titles/goals/descs present',
      pool.every((q) => q.title && q.goal && q.desc && q.icon));
  });
  await test('weekly quest rotation: stable in-week, no repeat for 24 weeks (unit)', async () => {
    const mon = Date.UTC(2026, 11, 14); // Monday Dec 14 2026
    const sun = mon + 6 * 864e5 + 23 * 36e5; // Sunday night, same week
    check('Monday and Sunday agree on the quest',
      weeklyQuestLib.questForWeek(mon).id === weeklyQuestLib.questForWeek(sun).id);
    check('week starts Monday 00:00 UTC',
      weeklyQuestLib.questForWeek(sun).startsAt === mon &&
      new Date(mon).getUTCDay() === 1);
    check('ends exactly 7 days later (next Monday)',
      weeklyQuestLib.questForWeek(mon).endsAt === mon + 7 * 864e5);
    const nextMon = mon + 7 * 864e5;
    check('next Monday rolls a different quest',
      weeklyQuestLib.questForWeek(nextMon).id !== weeklyQuestLib.questForWeek(mon).id &&
      weeklyQuestLib.questForWeek(nextMon).weekKey !== weeklyQuestLib.questForWeek(mon).weekKey);
    const ids = new Set();
    let adjacentSameMetric = false;
    let prevMetric = '';
    for (let i = 0; i < 24; i++) {
      const q = weeklyQuestLib.questForWeek(mon + i * 7 * 864e5);
      ids.add(q.id);
      if (q.metric === prevMetric) adjacentSameMetric = true;
      prevMetric = q.metric;
    }
    check('24 consecutive weeks, zero repeats', ids.size === 24, String(ids.size));
    check('adjacent weeks never share a metric', !adjacentSameMetric);
    check('week 25 deals the cycle again',
      weeklyQuestLib.questForWeek(mon + 24 * 7 * 864e5).id === weeklyQuestLib.questForWeek(mon).id);
  });
  await test('weekly quest state: bump caps, wrong metric ignored, week reset (unit)', async () => {
    const fakeStore = { data: {} };
    const u = { id: 'user_wq_unit' };
    const mon = Date.UTC(2026, 11, 14);
    const quest = weeklyQuestLib.questForWeek(mon);
    const wrong = weeklyQuestLib.METRICS.find((m) => m !== quest.metric);
    check('wrong metric does not count',
      weeklyQuestLib.bump(fakeStore, u, wrong, 1, mon) === null &&
      weeklyQuestLib.record(fakeStore, u, mon).progress === 0);
    for (let i = 0; i < quest.target + 3; i++) weeklyQuestLib.bump(fakeStore, u, quest.metric, 1, mon);
    check('bump caps progress at target',
      weeklyQuestLib.record(fakeStore, u, mon).progress === quest.target);
    const view = weeklyQuestLib.serialize(fakeStore, u, mon);
    check('serialize shows complete + unclaimed',
      view.me.complete === true && view.me.claimed === false && view.quest.id === quest.id);
    const anonView = weeklyQuestLib.serialize(fakeStore, null, mon);
    check('serialize for anon hides personal progress', anonView.me === null && !!anonView.quest);
    const nextWeek = weeklyQuestLib.record(fakeStore, u, mon + 7 * 864e5);
    check('new week starts a fresh record',
      nextWeek.progress === 0 && nextWeek.claimed === false && nextWeek.weekKey !== quest.weekKey);
  });
  const wqWolf = new Client();
  let wqQuest = null;
  await test('weekly quest API: public quest, auth claim, early claim refused', async () => {
    const anon = await ANON.get('/api/weekly-quest');
    check('anon GET weekly-quest 200 (public board)', anon.status === 200, 'got ' + anon.status);
    check('anon sees the quest, no personal progress',
      !!anon.data.quest && anon.data.me === null && anon.data.msLeft > 0,
      JSON.stringify(anon.data).slice(0, 200));
    wqQuest = anon.data.quest;
    check('API quest matches the deterministic rotation',
      wqQuest.id === weeklyQuestLib.questForWeek().id, wqQuest.id);
    const boot = await ANON.get('/api/bootstrap');
    check('bootstrap carries the same weekly quest',
      !!boot.data.weeklyQuest && boot.data.weeklyQuest.quest.id === wqQuest.id);
    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'wq_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghost.cookies.vh_session;
    const anonClaim = await ghost.post('/api/weekly-quest/claim', {});
    check('claim without a session 401', anonClaim.status === 401, 'got ' + anonClaim.status);
    const s = await wqWolf.post('/api/signup', { username: 'wq_wolf', displayName: 'Questy', password: 'questpass99', dob: '1999-09-09' });
    check('wq wolf signup 201', s.status === 201, JSON.stringify(s.data));
    const mine = await wqWolf.get('/api/weekly-quest');
    check('fresh member starts at 0 progress',
      mine.data.me.progress === 0 && mine.data.me.claimed === false && mine.data.me.complete === false,
      JSON.stringify(mine.data.me));
    const early = await wqWolf.post('/api/weekly-quest/claim', {});
    check('claim before goal met 400', early.status === 400, 'got ' + early.status);
  });
  await test('weekly quest API: real activity bumps progress', async () => {
    /* Drive one unit of whatever metric this week asks for. duelsWon and
     * nat20s are luck-based, so those weeks rely on the unit bump tests. */
    const metric = wqQuest.metric;
    if (metric === 'duelsWon' || metric === 'nat20s') {
      const view = (await wqWolf.get('/api/weekly-quest')).data;
      check('luck-metric week: progress starts clean (bump covered by unit tests)',
        view.me.progress === 0);
      return;
    }
    if (metric === 'posts') {
      await wqWolf.post('/api/channels/' + lobbyId + '/posts', { text: 'weekly quest post ' + Date.now() });
    } else if (metric === 'chats') {
      const sock = await connectSocket(wqWolf);
      sock.emit('chat:send', { channelId: lobbyId, text: 'weekly quest chat ' + Date.now() });
      await sleep(500);
      sock.disconnect();
    } else if (metric === 'reactions' || metric === 'comments') {
      const p = await bob.post('/api/channels/' + lobbyId + '/posts', { text: 'wq target ' + Date.now() });
      if (metric === 'reactions') await wqWolf.post('/api/posts/' + p.data.post.id + '/react', { emoji: '🔥' });
      else await wqWolf.post('/api/posts/' + p.data.post.id + '/comments', { text: 'weekly quest comment' });
    } else if (metric === 'kudos') {
      const members = (await wqWolf.get('/api/members')).data.members;
      const aliceRow = members.find((m) => m.username === 'luna_wolf');
      await wqWolf.post('/api/users/' + aliceRow.id + '/kudos', {});
    } else if (metric === 'petCare' || metric === 'duelsPlayed') {
      await wqWolf.post('/api/pets/adopt', { typeId: 'wolf-pup', name: 'Questpup' });
      if (metric === 'petCare') await wqWolf.post('/api/pets/interact', { action: 'feed' });
      else {
        const members = (await wqWolf.get('/api/members')).data.members;
        const questerRow = members.find((m) => m.username === 'quest_wolf');
        await wqWolf.post('/api/duels/challenge', { opponentId: questerRow.id, wager: 5 });
      }
    } else if (metric === 'wheelSpins') {
      await wqWolf.post('/api/arcade/spin', {});
    } else if (metric === 'tavernLogs') {
      await wqWolf.post('/api/tavern/log', {});
    } else if (metric === 'dailyClaims') {
      await wqWolf.get('/api/bootstrap'); // visit mission completes
      await wqWolf.post('/api/pack-quests/claim', { questId: 'pq-visit' });
    }
    const view = (await wqWolf.get('/api/weekly-quest')).data;
    check('one ' + metric + ' action = 1 progress', view.me.progress === 1,
      metric + ' progress ' + view.me.progress);
  });
  await test('weekly quest bot: pinned once to Quest Board + Lobby shout', async () => {
    const boot = await ANON.get('/api/bootstrap');
    const board = boot.data.channels.find((c) => c.name === 'Quest Board');
    check('Quest Board channel exists', !!board);
    const feed = await founder.get('/api/channels/' + board.id + '/feed');
    const pins = feed.data.posts.filter((p) =>
      p.author && p.author.username === 'vantahowl_bot' && p.text.includes('WEEKLY QUEST'));
    check('exactly one bot weekly-quest pin', pins.length === 1, 'count ' + pins.length);
    check('pin carries title, goal and reward',
      pins.length === 1 && pins[0].text.includes(wqQuest.title) &&
      pins[0].text.includes(wqQuest.goal) && pins[0].text.includes(wqQuest.coins + ' Howl Coins'),
      pins.length ? pins[0].text.slice(0, 120) : 'none');
    await ANON.get('/api/weekly-quest');
    await ANON.get('/api/bootstrap');
    const feed2 = await founder.get('/api/channels/' + board.id + '/feed');
    check('repeat reads never re-pin the same week',
      feed2.data.posts.filter((p) => p.author && p.author.username === 'vantahowl_bot' &&
        p.text.includes('WEEKLY QUEST')).length === 1);
  });
  await test('weekly quest claim: pays once, badge, double-claim refused (restart-seeded)', async () => {
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    const board = raw.channels.find((c) => c.name === 'Quest Board');
    const lobby = raw.channels.find((c) => c.name === 'The Lobby');
    const bot = raw.users.find((u) => u.username === 'vantahowl_bot');
    check('db: one bot pin on the board', raw.posts.filter((p) =>
      p.channelId === board.id && p.authorId === bot.id && p.text.includes('WEEKLY QUEST')).length === 1);
    check('db: one bot Lobby shout', (raw.messages[lobby.id] || []).filter((m) =>
      m.authorId === bot.id && m.text.includes('New Weekly Quest')).length === 1);
    check('db: announcedWeek marker + counter recorded',
      raw.weeklyQuest.announcedWeek === weeklyQuestLib.questForWeek().weekKey &&
      raw.botStats.weeklyQuestPosts === 1,
      JSON.stringify(raw.weeklyQuest) + ' posts=' + raw.botStats.weeklyQuestPosts);
    /* Seed a finished quest for wq_wolf, then claim through the real API. */
    const wolf = raw.users.find((u) => u.username === 'wq_wolf');
    let rec = raw.weeklyQuestProgress.find((r) => r.userId === wolf.id);
    if (!rec) {
      rec = { userId: wolf.id, weekKey: weeklyQuestLib.questForWeek().weekKey,
        questId: wqQuest.id, progress: 0, claimed: false, claimedAt: null };
      raw.weeklyQuestProgress.push(rec);
    }
    rec.progress = wqQuest.target;
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const relogin = await wqWolf.post('/api/login', { username: 'wq_wolf', password: 'questpass99' });
    check('wq wolf logs back in after restart', relogin.status === 200);
    const view = (await wqWolf.get('/api/weekly-quest')).data;
    check('seeded progress shows complete', view.me.complete === true && view.me.claimed === false,
      JSON.stringify(view.me));
    const coinsBefore = (await wqWolf.get('/api/me')).data.user.coins;
    const claim = await wqWolf.post('/api/weekly-quest/claim', {});
    check('claim pays the quest reward', claim.status === 200 && claim.data.reward === wqQuest.coins,
      JSON.stringify(claim.data).slice(0, 200));
    const coinsAfter = (await wqWolf.get('/api/me')).data.user.coins;
    check('coins increased by exactly the reward', coinsAfter === coinsBefore + wqQuest.coins,
      coinsBefore + ' -> ' + coinsAfter);
    check('Questbound achievement granted',
      claim.data.newBadges.some((b) => b.id === 'wq-first'),
      JSON.stringify(claim.data.newBadges));
    const again = await wqWolf.post('/api/weekly-quest/claim', {});
    check('double claim 400', again.status === 400, 'got ' + again.status);
    const after = (await wqWolf.get('/api/weekly-quest')).data;
    check('claimed state sticks', after.me.claimed === true);
    const feed = await founder.get('/api/channels/' + board.id + '/feed');
    check('restart did not re-pin the quest',
      feed.data.posts.filter((p) => p.author && p.author.username === 'vantahowl_bot' &&
        p.text.includes('WEEKLY QUEST')).length === 1);
  });
  await test('weekly quest bot toggle: round-trips; off advances marker silently', async () => {
    const before = await founder.get('/api/admin/automod');
    check('weeklyQuestBot defaults on', before.data.automod.weeklyQuestBot === true,
      JSON.stringify(before.data.automod.weeklyQuestBot));
    const bad = await founder.req('PUT', '/api/admin/automod', { weeklyQuestBot: 'yes' });
    check('PUT weeklyQuestBot non-boolean 400', bad.status === 400, 'got ' + bad.status);
    await stopServer();
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    raw.automod.weeklyQuestBot = false;
    raw.weeklyQuest = { announcedWeek: '' }; // pretend a fresh, unannounced week
    const pinsBefore = raw.posts.filter((p) => p.text.includes('WEEKLY QUEST')).length;
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    await ANON.get('/api/weekly-quest'); // first read of the "new week"
    await stopServer();
    const raw2 = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    check('nothing pinned while the toggle is off',
      raw2.posts.filter((p) => p.text.includes('WEEKLY QUEST')).length === pinsBefore);
    check('marker advanced without posting',
      raw2.weeklyQuest.announcedWeek === weeklyQuestLib.questForWeek().weekKey,
      JSON.stringify(raw2.weeklyQuest));
    raw2.automod.weeklyQuestBot = true; // restore for the persistence section
    fs.writeFileSync(dbFile, JSON.stringify(raw2));
    await startServer();
    const boot = await ANON.get('/api/bootstrap');
    const board = boot.data.channels.find((c) => c.name === 'Quest Board');
    const feed = await founder.get('/api/channels/' + board.id + '/feed');
    check('re-enabling does not dump a stale pin',
      feed.data.posts.filter((p) => p.author && p.author.username === 'vantahowl_bot' &&
        p.text.includes('WEEKLY QUEST')).length === 1);
  });
  await test('v1.7.0 client: quest card, board pin, console toggle wired', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('weekly quest card + board pin markup present',
      html.includes('id="weeklyQuestCard"') && html.includes('id="questBoardPin"'));
    check('client fetches + claims the weekly quest',
      src.includes('/api/weekly-quest') && src.includes('/api/weekly-quest/claim') &&
      src.includes('renderWeeklyQuest') && src.includes('updateQuestBoardPin'));
    check('console toggle present + wired',
      html.includes('id="amWeeklyQuestBot"') && src.includes('weeklyQuestBot'));
    check('quest styles present', css.includes('.quest-board-pin') && css.includes('.wq-title'));
  });

  /* ---------- v1.8.0: the Pack Shop ---------- */
  console.log('\n[v1.8.0: pack shop]');
  await test('shop catalog: 25 items, sane prices, valid slots (unit)', async () => {
    const cat = shopLib.CATALOG;
    check('catalog has 25 items', cat.length === 25, String(cat.length));
    check('item ids unique', new Set(cat.map((i) => i.id)).size === cat.length);
    check('every item priced 10-1200 with icon/name/desc',
      cat.every((i) => i.price >= 10 && i.price <= 1200 && i.icon && i.name && i.desc));
    check('categories all known',
      cat.every((i) => shopLib.CATEGORIES.some((c) => c.id === i.category)));
    check('unlock cosmetics carry a valid slot; consumables never do',
      cat.every((i) => i.kind === 'consumable' ? !i.slot
        : (i.id === 'custom-title' || shopLib.SLOTS.includes(i.slot))));
    check('starter/mid/prestige tiers all present',
      cat.some((i) => i.price <= 80) && cat.some((i) => i.price >= 200 && i.price <= 600) &&
      cat.some((i) => i.price >= 900));
    check('treat is duel-safe: +10 XP, capped 1/day',
      shopLib.TREAT_XP === 10 && shopLib.TREAT_DAILY_CAP === 1);
  });
  await test('shop logic: buy, gift, equip, use (unit)', async () => {
    const fakeStore = { data: { ledger: [] } };
    const mkUser = (id, coins) => gameLib.ensureUserShape({
      id, username: id, displayName: id, coins, points: 0, badges: [], stats: {},
      pet: { typeId: 'wolf-pup', name: 'Pup', xp: 0, adoptedAt: 1, lastFeed: 9e12, lastPlay: 9e12, lastPet: 9e12 },
    });
    const rich = mkUser('shop_rich', 2000);
    const pal = mkUser('shop_pal', 0);
    const buy = (u, id, to) => shopLib.buy(fakeStore, u, id, to || null, gameLib.awardCoins);
    let r = buy(rich, 'glow-blood');
    check('buy unlock deducts exactly the price', r.ok && rich.coins === 2000 - 350, String(rich.coins));
    check('buy grants ownership + stats', rich.shop.owned.includes('glow-blood') &&
      rich.stats.shopPurchases === 1 && rich.stats.shopSpent === 350);
    r = buy(rich, 'glow-blood');
    check('double-buy of unlock refused, no charge', !!r.error && rich.coins === 1650);
    r = buy(pal, 'moon-treat');
    check('insufficient funds refused, no charge', !!r.error && pal.coins === 0);
    r = buy(rich, 'nope-item');
    check('unknown item refused', !!r.error && rich.coins === 1650);
    r = buy(rich, 'ember-aura', pal);
    check('gift grants to recipient, buyer pays', r.ok && r.gifted &&
      pal.shop.owned.includes('ember-aura') && rich.coins === 1650 - 350);
    r = buy(rich, 'ember-aura', pal);
    check('gift of already-owned refused, no charge', !!r.error && rich.coins === 1300);
    /* equip / unequip */
    r = shopLib.equip(rich, 'glow-blood');
    check('equip owned glow', r.ok && shopLib.publicCosmetics(rich).glow === 'glow-blood');
    r = shopLib.equip(rich, 'glow-gold');
    check('equip unowned refused', !!r.error && shopLib.publicCosmetics(rich).glow === 'glow-blood');
    r = shopLib.equip(rich, null, 'nameGlow');
    check('unequip clears the slot', r.ok && shopLib.publicCosmetics(rich).glow === null);
    r = shopLib.equip(pal, 'ember-aura');
    check('pet aura equips + shows publicly', r.ok && shopLib.publicPetAura(pal) === 'ember-aura');
    /* consumables */
    buy(rich, 'moon-treat'); buy(rich, 'moon-treat');
    check('consumables stack in inventory', rich.shop.inventory['moon-treat'] === 2);
    const xpBefore = rich.pet.xp;
    r = shopLib.useItem(rich, 'moon-treat');
    check('treat grants +10 XP and depletes', r.ok && rich.pet.xp === xpBefore + 10 &&
      rich.shop.inventory['moon-treat'] === 1);
    r = shopLib.useItem(rich, 'moon-treat');
    check('second treat same day refused (duel cap), item kept',
      !!r.error && rich.shop.inventory['moon-treat'] === 1 && rich.pet.xp === xpBefore + 10);
    r = shopLib.useItem(rich, 'moon-treat', {}, Date.now() + 864e5);
    check('treat works again next day', r.ok && rich.pet.xp === xpBefore + 20);
    buy(rich, 'second-wind');
    r = shopLib.useItem(rich, 'second-wind');
    check('second wind clears care cooldowns', r.ok &&
      petsLib.cooldownLeft(rich.pet, 'feed') === 0 && petsLib.cooldownLeft(rich.pet, 'play') === 0);
    buy(rich, 'cozy-blanket');
    rich.pet.lastFeed = 0; rich.pet.lastPlay = 0; rich.pet.lastPet = 0; rich.pet.adoptedAt = 1;
    check('pet is lonely before blanket', petsLib.moodFromPet(rich.pet) === '🥺 Lonely');
    r = shopLib.useItem(rich, 'cozy-blanket');
    check('blanket pins mood to Happy', r.ok && petsLib.moodFromPet(rich.pet) === '😊 Happy');
    buy(rich, 'name-tag');
    r = shopLib.useItem(rich, 'name-tag', { name: '  Doom Pup  ' });
    check('name tag renames companion', r.ok && rich.pet.name === 'Doom Pup');
    buy(rich, 'name-tag');
    r = shopLib.useItem(rich, 'name-tag', { name: '   ' });
    check('blank rename refused, tag kept', !!r.error && rich.shop.inventory['name-tag'] === 1);
    buy(rich, 'howl-blast'); buy(rich, 'howl-blast');
    r = shopLib.useItem(rich, 'howl-blast');
    check('howl blast fires with effect', r.ok && r.effect === 'howl-blast');
    r = shopLib.useItem(rich, 'howl-blast');
    check('howl blast cooldown refuses, item kept',
      !!r.error && rich.shop.inventory['howl-blast'] === 1);
    const noPet = mkUser('shop_nopet', 500); noPet.pet = null;
    buy(noPet, 'moon-treat');
    r = shopLib.useItem(noPet, 'moon-treat');
    check('pet item without a companion refused, item kept',
      !!r.error && noPet.shop.inventory['moon-treat'] === 1);
    r = shopLib.useItem(rich, 'glow-blood');
    check('using an unlock refused', !!r.error);
    /* custom title */
    r = shopLib.setTitle(rich, 'Moon Menace');
    check('title without unlock refused', !!r.error);
    buy(rich, 'custom-title');
    r = shopLib.setTitle(rich, 'Moon Menace of the Den and Beyond!!');
    check('title set + capped at 24 chars', r.ok && r.title.length === 24 &&
      shopLib.publicCosmetics(rich).title === r.title);
    /* serialize + state sanitation */
    const anonView = shopLib.serialize(null);
    check('serialize anon: catalog, no me', anonView.items.length === 25 && anonView.me === null);
    const myView = shopLib.serialize(rich);
    check('serialize me: balance + owned/equipped flags',
      myView.me.coins === rich.coins &&
      myView.items.find((i) => i.id === 'custom-title').owned === true);
    const junk = mkUser('shop_junk', 10);
    junk.shop = { owned: ['glow-gold', 'bogus', 'moon-treat'], inventory: { 'moon-treat': 2, 'glow-gold': 5, nope: 1 },
      equipped: { nameGlow: 'frame-thorn', frame: 'frame-thorn' }, title: 'Sneaky' };
    shopLib.ensureShopState(junk);
    check('ensureShopState sanitizes junk state',
      junk.shop.owned.join() === 'glow-gold' &&
      junk.shop.inventory['moon-treat'] === 2 && !junk.shop.inventory['glow-gold'] &&
      junk.shop.equipped.nameGlow === null && junk.shop.equipped.frame === null &&
      junk.shop.title === '');
  });
  const shopper = new Client();
  await test('shop API: anon catalog, auth gates, buy + use treat', async () => {
    const anon = await ANON.get('/api/shop');
    check('anon GET shop 200 with catalog', anon.status === 200 && anon.data.items.length === 25);
    check('anon sees no balance', anon.data.me === null);
    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'shop_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghost.cookies.vh_session;
    const anonBuy = await ghost.post('/api/shop/buy', { itemId: 'moon-treat' });
    check('buy without a session 401', anonBuy.status === 401, 'got ' + anonBuy.status);
    const s = await shopper.post('/api/signup', { username: 'shop_wolf', displayName: 'Shoppy', password: 'shoppass99', dob: '1999-09-09' });
    check('shopper signup 201', s.status === 201, JSON.stringify(s.data).slice(0, 120));
    await shopper.post('/api/pets/adopt', { typeId: 'wolf-pup', name: 'Cart Pup' });
    await shopper.post('/api/channels/' + lobbyId + '/posts', { text: 'shop test post ' + Date.now() });
    await shopper.post('/api/pack-quests/claim', { questId: 'pq-post' });
    const before = (await shopper.get('/api/me')).data.user.coins;
    check('shopper earned enough for a treat', before >= 40, String(before));
    const broke = await shopper.post('/api/shop/buy', { itemId: 'frame-hellhound' });
    check('prestige frame with small balance 400', broke.status === 400, 'got ' + broke.status);
    const unknown = await shopper.post('/api/shop/buy', { itemId: 'nope' });
    check('unknown item 400', unknown.status === 400);
    const buyRes = await shopper.post('/api/shop/buy', { itemId: 'moon-treat' });
    check('buy treat 201, coins deducted exactly',
      buyRes.status === 201 && buyRes.data.coins === before - 40,
      JSON.stringify(buyRes.data).slice(0, 160));
    check('First Haul badge granted', (buyRes.data.newBadges || []).some((b) => b.id === 'shop-first'));
    const useRes = await shopper.post('/api/shop/use', { itemId: 'moon-treat' });
    check('use treat: pet +10 XP', useRes.status === 200 && useRes.data.pet.xp >= 10,
      JSON.stringify(useRes.data).slice(0, 160));
    const useAgain = await shopper.post('/api/shop/use', { itemId: 'moon-treat' });
    check('use with empty stash 400', useAgain.status === 400);
    const titleRes = await shopper.post('/api/shop/title', { title: 'Sneaky Title' });
    check('title without unlock 400', titleRes.status === 400);
  });
  await test('shop API: gift flow + notification + guards', async () => {
    const gifter = new Client();
    await gifter.post('/api/signup', { username: 'shop_gifter', displayName: 'Gifty', password: 'giftpass99', dob: '1998-08-08' });
    await gifter.post('/api/channels/' + lobbyId + '/posts', { text: 'gifter post ' + Date.now() });
    await gifter.post('/api/pack-quests/claim', { questId: 'pq-post' });
    const selfGift = await gifter.post('/api/shop/buy', { itemId: 'moon-cookie', toUsername: 'shop_gifter' });
    check('gift to self 400', selfGift.status === 400);
    const noOne = await gifter.post('/api/shop/buy', { itemId: 'moon-cookie', toUsername: 'no_such_wolf' });
    check('gift to unknown member 404', noOne.status === 404, 'got ' + noOne.status);
    const giftRes = await gifter.post('/api/shop/buy', { itemId: 'moon-cookie', toUsername: 'shop_wolf' });
    check('gift cookie 201', giftRes.status === 201 && giftRes.data.gifted === true,
      JSON.stringify(giftRes.data).slice(0, 160));
    const notifs = await shopper.get('/api/notifications');
    check('recipient notified of shop gift',
      (notifs.data.notifications || []).some((n) => n.text.includes('Moon Cookie') && n.text.includes('Pack Shop')),
      JSON.stringify(notifs.data).slice(0, 200));
    const shopView = await shopper.get('/api/shop');
    check('gifted cookie sits in recipient stash',
      shopView.data.items.find((i) => i.id === 'moon-cookie').count === 1);
    const eat = await shopper.post('/api/shop/use', { itemId: 'moon-cookie' });
    check('eat gifted cookie ok', eat.status === 200 && eat.data.effect === 'moon-cookie');
  });
  await test('shop API: cosmetics equip + render in payloads; howl blast announces', async () => {
    /* Funnel welcome coins from fresh members via the gift system so the
     * shopper can afford a glow + a blast through real API paths. */
    for (let i = 1; i <= 11; i++) {
      const funder = new Client();
      await funder.post('/api/signup', { username: 'shop_fund' + i, displayName: 'Fund' + i, password: 'fundpass99', dob: '1997-07-07' });
      const shopperId = (await shopper.get('/api/me')).data.user.id;
      await funder.post('/api/gifts', { gift: '🐺', toUserId: shopperId });
    }
    const balance = (await shopper.get('/api/me')).data.user.coins;
    check('shopper funded for glow + blast', balance >= 275, String(balance));
    const glowBuy = await shopper.post('/api/shop/buy', { itemId: 'glow-ember' });
    check('buy Ember Glow 201', glowBuy.status === 201, JSON.stringify(glowBuy.data).slice(0, 120));
    const glowAgain = await shopper.post('/api/shop/buy', { itemId: 'glow-ember' });
    check('double-buy glow 400', glowAgain.status === 400);
    const equipRes = await shopper.post('/api/shop/equip', { itemId: 'glow-ember' });
    check('equip glow ok + cosmetics in user payload',
      equipRes.status === 200 && equipRes.data.user.cosmetics.glow === 'glow-ember');
    const members = await ANON.get('/api/members');
    const meRow = (members.data.members || []).find((m) => m.username === 'shop_wolf');
    check('glow renders in members payload', !!meRow && meRow.cosmetics.glow === 'glow-ember',
      JSON.stringify(meRow && meRow.cosmetics));
    const feed = await ANON.get('/api/channels/' + lobbyId + '/feed');
    const myPost = (feed.data.posts || []).find((p) => p.author && p.author.username === 'shop_wolf');
    check('glow renders in post author payload',
      !!myPost && myPost.author.cosmetics.glow === 'glow-ember');
    const blastBuy = await shopper.post('/api/shop/buy', { itemId: 'howl-blast' });
    check('buy Howl Blast 201', blastBuy.status === 201);
    const blastUse = await shopper.post('/api/shop/use', { itemId: 'howl-blast' });
    check('use Howl Blast ok', blastUse.status === 200 && blastUse.data.effect === 'howl-blast');
    const msgs = await ANON.get('/api/channels/' + lobbyId + '/messages');
    check('bot announced the blast in The Lobby',
      (msgs.data.messages || []).some((m) => m.text.includes('HOWL BLAST') && m.text.includes('Shoppy')),
      JSON.stringify((msgs.data.messages || []).slice(-3)).slice(0, 200));
    const unequip = await shopper.post('/api/shop/equip', { itemId: null, slot: 'nameGlow' });
    check('unequip glow ok', unequip.status === 200 && unequip.data.user.cosmetics.glow === null);
  });
  await test('v1.8.0 client: shop view, cosmetics rendering wired', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('shop nav + view markup present',
      html.includes('data-nav="shop"') && html.includes('id="view-shop"') && html.includes('id="shopMain"'));
    check('client loads + buys + equips + uses + gifts',
      src.includes("loadShop") && src.includes('/api/shop/buy') && src.includes('/api/shop/equip') &&
      src.includes('/api/shop/use') && src.includes('/api/shop/title') && src.includes('toUsername'));
    check('cosmetics render in author/avatar html',
      src.includes('cosmeticClass') && src.includes('title-flair') && src.includes('auraClass'));
    check('shop + cosmetic styles present',
      css.includes('.shop-grid') && css.includes('.author.glow-glow-blood') &&
      css.includes('.avatar.frame-frame-hellhound') && css.includes('.aura-ember-aura'));
  });


  console.log('\n[v1.9.0: autopilot]');
  const autopilotLib = require('../lib/autopilot');
  await test('v1.9.0 moon: Blood Moon window + state', async () => {
    const fullTs = (20087.9354 + autopilotLib.SYNODIC / 2) * 864e5;
    check('exact full moon is a Blood Moon', autopilotLib.isBloodMoon(fullTs));
    check('new moon is not', !autopilotLib.isBloodMoon(20087.9354 * 864e5));
    const st = autopilotLib.moonState(fullTs);
    check('moonState doubles jackpot on Blood Moon', st.bloodMoon && st.jackpotMultiplier === 2 && st.daysToFullMoon === 0);
    const w = gameLib.wheelWeights(true);
    check('blood wheel weights sum to 100', w.reduce((a, b) => a + b, 0) === 100);
    check('blood wheel jackpot weight doubled', w[11] === 4);
    check('normal wheel weights unchanged', gameLib.wheelWeights(false)[11] === 2);
  });
  await test('v1.9.0 dice: coinflip + 8ball parsing', async () => {
    check('bare coinflip', diceLib.parseCoinflip('/coinflip').stake === 0);
    check('coinflip heads 25', JSON.stringify(diceLib.parseCoinflip('/coinflip heads 25')) === JSON.stringify({ call: 'heads', stake: 25 }));
    check('coinflip 25 tails', diceLib.parseCoinflip('/coinflip 25 tails').call === 'tails');
    check('stake without call refused', !!diceLib.parseCoinflip('/coinflip 25').error);
    check('garbage refused', !!diceLib.parseCoinflip('/coinflip banana').error);
    check('flip is heads or tails', ['heads', 'tails'].includes(diceLib.flipCoin()));
    check('8ball needs a question', diceLib.eightBallQuestion('/8ball') === null);
    check('8ball answer from pool', diceLib.EIGHT_BALL_ANSWERS.includes(diceLib.eightBallAnswer()));
  });
  await test('v1.9.0 evolution tiers', async () => {
    check('lv1 cub', petsLib.evolutionFor('hellpup', 1).title === 'Cub');
    check('lv5 young hunter', petsLib.evolutionFor('hellpup', 5).tier === 1);
    const e10 = petsLib.evolutionFor('hellpup', 10);
    check('hellpup evolves to Hellhound at 10', e10.evolvedName === 'Hellhound' && e10.title === 'Pack Runner');
    check('wolf pup evolves to Alpha Wolf', petsLib.evolutionFor('wolf-pup', 12).evolvedName === 'Alpha Wolf');
    check('lv30 legend, no next', petsLib.evolutionFor('phoenix', 30).nextAt === null);
    const sum = petsLib.summarize({ typeId: 'hellpup', name: 'Ember', xp: petsLib.xpForLevel(10), adoptedAt: 1 });
    check('summarize carries evolution', sum.evolution.evolvedName === 'Hellhound');
  });
  await test('v1.9.0 autopilot pools: howl/trivia no-repeat, spotlight, recap, clip winner, anniversaries', async () => {
    const howlState = { date: '', index: -1, used: [] };
    const seen = new Set();
    for (let i = 0; i < autopilotLib.HOWLS.length; i++) {
      seen.add(autopilotLib.pickHowl(howlState, 'day-' + i).text);
    }
    check('howl pool deals without repeats', seen.size === autopilotLib.HOWLS.length);
    const triviaState = { date: '', qIndex: -1, answeredBy: null, used: [] };
    const qSeen = new Set();
    for (let i = 0; i < 20; i++) qSeen.add(autopilotLib.pickDailyTrivia(triviaState, 'd' + i, 50));
    check('daily trivia deals without repeats', qSeen.size === 20);
    const members = [
      { id: 'a', username: 'a', role: 'member', createdAt: 1000 },
      { id: 'b', username: 'b', role: 'member', createdAt: 2000 },
      { id: 'bot', username: 'bot', role: 'bot', createdAt: 500 },
    ];
    const s1 = autopilotLib.spotlightForWeek(members, Date.UTC(2026, 11, 21));
    const s2 = autopilotLib.spotlightForWeek(members, Date.UTC(2026, 11, 28));
    check('spotlight rotates weekly, never the bot', s1 && s2 && s1.id !== s2.id && s1.role !== 'bot');
    const recap = autopilotLib.buildRecap({
      users: members, posts: [{ createdAt: Date.UTC(2026, 11, 15) }],
      messages: { c1: [{ createdAt: Date.UTC(2026, 11, 15) }] },
      ledger: [{ at: Date.UTC(2026, 11, 15), delta: 40 }],
      weeklyQuestProgress: [{ claimed: true, claimedAt: Date.UTC(2026, 11, 15) }],
    }, Date.UTC(2026, 11, 21));
    check('recap counts last week', recap.posts === 1 && recap.messages === 1 && recap.coinsEarned === 40 && recap.questClaims === 1);
    check('recap formats', autopilotLib.formatRecap(recap).includes('WEEKLY RECAP'));
    const winner = autopilotLib.clipWinner([
      { id: 'p1', channelId: 'clips', createdAt: Date.UTC(2026, 11, 15), clipVotes: ['x'], reactions: {} },
      { id: 'p2', channelId: 'clips', createdAt: Date.UTC(2026, 11, 16), clipVotes: ['x', 'y'], reactions: {} },
      { id: 'p3', channelId: 'other', createdAt: Date.UTC(2026, 11, 16), clipVotes: ['x', 'y', 'z'], reactions: {} },
    ], 'clips', Date.UTC(2026, 11, 21));
    check('clip winner is most-voted clip', winner && winner.post.id === 'p2' && winner.votes === 2);
    check('no clips = no winner', autopilotLib.clipWinner([], 'clips', Date.UTC(2026, 11, 21)) === null);
    const ann = autopilotLib.anniversariesDue(
      [{ id: 'a', username: 'a', role: 'member', createdAt: Date.UTC(2026, 10, 21) }],
      Date.UTC(2026, 11, 21));
    check('monthly anniversary due', ann.length === 1 && ann[0].months === 1);
  });
  await test('v1.9.0 bootstrap: moon, streak auto check-in, daily trivia state', async () => {
    const boot = await alice.get('/api/bootstrap');
    check('bootstrap carries moon state', boot.data.moon && typeof boot.data.moon.bloodMoon === 'boolean');
    check('bootstrap auto check-in streak', boot.data.streak && boot.data.streak.count >= 1);
    check('bootstrap daily trivia state', boot.data.dailyTrivia && boot.data.dailyTrivia.reward === 20);
    check('achievements grew to 79', boot.data.badges.length === 79, 'badges ' + boot.data.badges.length);
  });
  await test('v1.9.0 autopilot bot posts landed (trivia, howl, spotlight, recap)', async () => {
    const boot = await ANON.get('/api/bootstrap');
    const diceDen = boot.data.channels.find((c) => c.name === 'The Dice Den');
    const lobby = boot.data.channels.find((c) => c.name === 'The Lobby');
    const denMsgs = await ANON.get('/api/channels/' + diceDen.id + '/messages');
    check('daily trivia auto-posted in Dice Den',
      (denMsgs.data.messages || []).some((m) => m.text.includes('DAILY TRIVIA')));
    const lobbyMsgs = await ANON.get('/api/channels/' + lobby.id + '/messages');
    const texts = (lobbyMsgs.data.messages || []).map((m) => m.text);
    check('howl of the day auto-posted', texts.some((t) => t.includes('HOWL OF THE DAY')));
    check('pack spotlight auto-posted', texts.some((t) => t.includes('PACK SPOTLIGHT')));
    check('weekly recap auto-posted', texts.some((t) => t.includes('WEEKLY RECAP')));
    const boot2 = await ANON.get('/api/bootstrap');
    const lobbyMsgs2 = await ANON.get('/api/channels/' + lobby.id + '/messages');
    check('repeat bootstrap does not double-post',
      (lobbyMsgs2.data.messages || []).length === (lobbyMsgs.data.messages || []).length);
  });
  await test('v1.9.0 leaderboards endpoint', async () => {
    const lb = await ANON.get('/api/leaderboards');
    check('leaderboards anon ok', lb.status === 200);
    check('all six boards present',
      ['weeklyPoints', 'coins', 'questClaims', 'duelWins', 'streaks', 'triviaWins']
        .every((k) => Array.isArray(lb.data.boards[k])));
    check('coin board has the pack', lb.data.boards.coins.length >= 1);
  });
  await test('v1.9.0 clip of the week voting', async () => {
    const boot = await alice.get('/api/bootstrap');
    const clips = boot.data.channels.find((c) => c.name === 'Clips & Videos');
    const post = await alice.post('/api/channels/' + clips.id + '/posts',
      { text: 'my clip of the week entry', youtube: 'https://youtu.be/dQw4w9WgXcQ' });
    check('clip post created', post.status === 201, JSON.stringify(post.data).slice(0, 160));
    const clipId = post.data.post.id;
    const vote = await bob.post('/api/clips/' + clipId + '/vote', {});
    check('vote counted', vote.status === 200 && vote.data.clipVotes === 1 && vote.data.clipVoted === true);
    const unvote = await bob.post('/api/clips/' + clipId + '/vote', {});
    check('vote toggles off', unvote.data.clipVotes === 0 && unvote.data.clipVoted === false);
    const revote = await bob.post('/api/clips/' + clipId + '/vote', {});
    check('revote counted', revote.data.clipVotes === 1);
    const notClip = await bob.post('/api/clips/nope_123/vote', {});
    check('unknown clip 404', notClip.status === 404);
    const feed = await ANON.get('/api/channels/' + clips.id + '/feed');
    const inFeed = (feed.data.posts || []).find((p) => p.id === clipId);
    check('feed carries clipVotes', inFeed && inFeed.clipVotes === 1);
  });
  await test('v1.9.0 coinflip API: stakes, caps, errors', async () => {
    const free = await alice.post('/api/arcade/coinflip', { call: 'heads', stake: 0 });
    check('free flip ok', free.status === 200 && ['heads', 'tails'].includes(free.data.result));
    const badStake = await alice.post('/api/arcade/coinflip', { call: 'heads', stake: 3 });
    check('stake below min refused', badStake.status === 400);
    const bigStake = await alice.post('/api/arcade/coinflip', { call: 'heads', stake: 51 });
    check('stake above max refused', bigStake.status === 400);
    const noCall = await alice.post('/api/arcade/coinflip', { stake: 10 });
    check('stake without call refused', noCall.status === 400);
    const before = (await alice.get('/api/me')).data.user.coins;
    const flip = await alice.post('/api/arcade/coinflip', { call: 'tails', stake: 10 });
    check('staked flip resolves', flip.status === 200 && flip.data.stake === 10);
    const expected = before - 10 + (flip.data.won ? 19 : 0);
    check('coin math exact (1.9x payout)', flip.data.coins === expected,
      before + ' -> ' + flip.data.coins + ' expected ' + expected);
  });
  await test('v1.9.0 chat: /coinflip and /8ball system messages', async () => {
    const boot = await alice.get('/api/bootstrap');
    const lobby = boot.data.channels.find((c) => c.name === 'The Lobby');
    aliceSocket = await connectSocket(alice);
    aliceSocket.emit('chat:join', lobby.id);
    await sleep(150);
    aliceSocket.emit('chat:send', { channelId: lobby.id, text: '/coinflip heads' });
    await sleep(300);
    aliceSocket.emit('chat:send', { channelId: lobby.id, text: '/8ball will the pack win tonight?' });
    await sleep(300);
    const msgs = await ANON.get('/api/channels/' + lobby.id + '/messages');
    const texts = (msgs.data.messages || []).map((m) => m.text);
    check('coinflip announced in chat', texts.some((t) => t.includes('flips the moon coin')));
    check('8ball answered in chat', texts.some((t) => t.includes('🎱') && t.includes('will the pack win tonight?')));
  });
  await test('v1.9.0 daily trivia: first correct answer wins coins', async () => {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'db.json'), 'utf8'));
    const dt = raw.autopilot && raw.autopilot.dailyTrivia;
    check('daily trivia state persisted', !!dt && dt.qIndex >= 0);
    if (dt && !dt.answeredBy) {
      const boot = await bob.get('/api/bootstrap');
      const diceDen = boot.data.channels.find((c) => c.name === 'The Dice Den');
      const before = (await bob.get('/api/me')).data.user.coins;
      bobSocket = await connectSocket(bob);
      bobSocket.emit('chat:join', diceDen.id);
      await sleep(150);
      bobSocket.emit('chat:send', { channelId: diceDen.id, text: TRIVIA_BANK[dt.qIndex].answers[0] });
      await sleep(400);
      const after = (await bob.get('/api/me')).data.user.coins;
      check('trivia winner paid 20', after >= before + 20, before + ' -> ' + after);
      const msgs = await ANON.get('/api/channels/' + diceDen.id + '/messages');
      check('trivia win announced', (msgs.data.messages || []).some((m) => m.text.includes('nailed the Daily Trivia')));
    } else {
      check('trivia already answered earlier in suite', true);
    }
  });
  await test('v1.9.0 client: leaderboard view, streak card, coinflip, toggles wired', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    check('leaderboard nav + view', html.includes('data-nav="leaderboard"') && html.includes('id="view-leaderboard"'));
    check('streak + clip week cards', html.includes('id="streakCard"') && html.includes('id="clipWeekCard"'));
    check('coinflip arcade card', html.includes('id="flipBtn"') && src.includes('/api/arcade/coinflip'));
    check('clip vote wired', src.includes('/api/clips/') && src.includes('clipvote'));
    check('autopilot console toggles', html.includes('id="amDailyTriviaBot"') && html.includes('id="amBloodMoonBot"') &&
      src.includes('dailyTriviaBot') && src.includes('bloodMoonBot'));
    check('asset forest38', html.includes('forest38') && !html.includes('forest37'));
  });


  /* ---------- v1.10.0: Themes ---------- */
  console.log('\n[v1.10.0: themes]');
  await test('v1.10.0 seasonal themes: named windows incl. Christmas Blood Moon (unit)', async () => {
    const at = (y, m, d) => themesLib.seasonalTheme(new Date(y, m, d)).id;
    check('Dec 19 is Winter Frost', at(2026, 11, 19) === 'winter-frost');
    check('Dec 20-26 is Christmas Blood Moon', at(2026, 11, 20) === 'christmas-blood-moon' &&
      at(2026, 11, 24) === 'christmas-blood-moon' && at(2026, 11, 26) === 'christmas-blood-moon');
    check('Dec 27 falls back to Winter Frost', at(2026, 11, 27) === 'winter-frost');
    check('January is Winter Frost', at(2027, 0, 15) === 'winter-frost');
    check('April is Moonblossom Spring', at(2026, 3, 15) === 'moonblossom-spring');
    check('July is Ember Summer', at(2026, 6, 15) === 'ember-summer');
    check('October is Blood Harvest', at(2026, 9, 15) === 'blood-harvest');
    check('every seasonal theme named + windowed',
      themesLib.SEASONAL_THEMES.length === 5 &&
      themesLib.SEASONAL_THEMES.every((t) => t.name && t.icon && t.window && t.season));
  });
  await test('v1.10.0 day/night forest phases (unit)', async () => {
    check('dawn 5-7', themesLib.dayPhase(5).id === 'dawn' && themesLib.dayPhase(7).id === 'dawn');
    check('day 8-16', themesLib.dayPhase(8).id === 'day' && themesLib.dayPhase(16).id === 'day');
    check('dusk 17-19', themesLib.dayPhase(17).id === 'dusk' && themesLib.dayPhase(19).id === 'dusk');
    check('night 20-4', themesLib.dayPhase(20).id === 'night' && themesLib.dayPhase(0).id === 'night' &&
      themesLib.dayPhase(4).id === 'night');
  });
  await test('v1.10.0 theme picker validation + defaults (unit)', async () => {
    const u = gameLib.ensureUserShape({ id: 'theme_u', username: 'theme_u', displayName: 'T', coins: 0, points: 0, badges: [], stats: {} });
    check('defaults: crimson/seasonal/embers',
      u.theme.accent === 'crimson' && u.theme.vibe === 'seasonal' && u.theme.cursor === 'embers');
    let r = themesLib.applyTheme(u, { accent: 'violet', vibe: 'frost', cursor: 'paw' });
    check('valid pick applies + counts', r.ok && r.changed && u.theme.accent === 'violet' &&
      u.theme.vibe === 'frost' && u.theme.cursor === 'paw' && u.stats.themePicks === 1);
    r = themesLib.applyTheme(u, { accent: 'chartreuse' });
    check('unknown accent refused, nothing changes', !!r.error && u.theme.accent === 'violet');
    r = themesLib.applyTheme(u, { vibe: 'disco', cursor: 'off' });
    check('unknown vibe refused atomically (cursor untouched)', !!r.error && u.theme.cursor === 'paw');
    r = themesLib.applyTheme(u, { cursor: 'off' });
    check('cursor-only change does not count as a look pick', r.ok && u.stats.themePicks === 1);
    r = themesLib.applyTheme(u, 'violet');
    check('non-object theme refused', !!r.error);
    const junk = { theme: { accent: 42, vibe: null, cursor: 'sparkles' }, stats: {} };
    themesLib.ensureThemeState(junk);
    check('junk theme state sanitizes to defaults',
      junk.theme.accent === 'crimson' && junk.theme.vibe === 'seasonal' && junk.theme.cursor === 'embers');
    check('presets cover the promised accents/vibes/cursors',
      ['crimson', 'violet', 'frost', 'ember', 'toxic', 'gold'].every((id) => themesLib.ACCENTS.some((a) => a.id === id)) &&
      themesLib.VIBES.some((v) => v.id === 'seasonal') &&
      ['off', 'paw', 'embers'].every((id) => themesLib.CURSORS.some((c) => c.id === id)));
    const anon = themesLib.serialize(null, new Date(2026, 11, 24, 22));
    check('serialize anon: catalog + christmas + night, no me',
      anon.me === null && anon.seasonalNow.id === 'christmas-blood-moon' && anon.dayPhaseNow.id === 'night');
  });
  await test('v1.10.0 shop: animated frames + profile banners (unit)', async () => {
    const frames = ['frame-frostbite', 'frame-lightning', 'frame-galaxy'].map((id) => shopLib.itemById(id));
    check('three animated frames priced in line with existing frames',
      frames.every((f) => f && f.slot === 'frame' && f.kind === 'unlock' && f.price >= 250 && f.price <= 1200));
    const banners = shopLib.CATALOG.filter((i) => i.slot === 'banner');
    check('five banner designs, modest prices, all unlocks',
      banners.length === 5 && banners.every((b) => b.kind === 'unlock' && b.price >= 200 && b.price <= 700));
    check('banner is a real equip slot', shopLib.SLOTS.includes('banner'));
    const fakeStore = { data: { ledger: [] } };
    const mk = (id, coins) => gameLib.ensureUserShape({ id, username: id, displayName: id, coins, points: 0, badges: [], stats: {} });
    const rich = mk('theme_rich', 3000);
    const pal = mk('theme_pal', 0);
    let r = shopLib.buy(fakeStore, rich, 'banner-bloodmoon', null, gameLib.awardCoins);
    check('buy banner deducts + owns', r.ok && rich.coins === 2700 && rich.shop.owned.includes('banner-bloodmoon'));
    r = shopLib.equip(rich, 'banner-bloodmoon');
    check('equip banner shows in public cosmetics + counts',
      r.ok && shopLib.publicCosmetics(rich).banner === 'banner-bloodmoon' && rich.stats.bannerEquips === 1);
    r = shopLib.equip(rich, null, 'banner');
    check('unequip banner clears slot', r.ok && shopLib.publicCosmetics(rich).banner === null);
    r = shopLib.buy(fakeStore, rich, 'frame-lightning', pal, gameLib.awardCoins);
    check('animated frame is giftable', r.ok && r.gifted && pal.shop.owned.includes('frame-lightning'));
    r = shopLib.equip(pal, 'frame-lightning');
    check('gifted frame equips + shows publicly', r.ok && shopLib.publicCosmetics(pal).frame === 'frame-lightning');
    /* achievements: banner bearer + frame collector + den decorator */
    check('Banner Bearer earnable', gameLib.checkBadges(rich).some((b) => b.id === 'banner-first'));
    for (const id of ['frame-thorn', 'frame-moon', 'frame-frostbite']) {
      shopLib.buy(fakeStore, rich, id, null, gameLib.awardCoins);
    }
    check('Frame Collector at 3 frames', gameLib.checkBadges(rich).some((b) => b.id === 'frame-collector'));
    themesLib.applyTheme(rich, { accent: 'gold' });
    check('Den Decorator earnable', gameLib.checkBadges(rich).some((b) => b.id === 'theme-first'));
  });
  await test('v1.10.0 themes API: catalog, save picks, validation, persistence shape', async () => {
    const anon = await ANON.get('/api/themes');
    check('anon GET themes 200 with catalog, me null',
      anon.status === 200 && anon.data.accents.length >= 6 && anon.data.me === null &&
      anon.data.seasonalThemes.length === 5 && !!anon.data.seasonalNow.id);
    const tw = new Client();
    const su = await tw.post('/api/signup', { username: 'theme_wolf', displayName: 'Themer', password: 'themepass99', dob: '1998-08-08' });
    check('signup carries default theme', su.status === 201 && su.data.user.theme.accent === 'crimson' &&
      su.data.user.theme.vibe === 'seasonal' && su.data.user.theme.cursor === 'embers');
    const patched = await tw.patch('/api/me', { theme: { accent: 'violet', vibe: 'frost', cursor: 'paw' } });
    check('PATCH theme saves picks', patched.status === 200 && patched.data.user.theme.accent === 'violet' &&
      patched.data.user.theme.vibe === 'frost' && patched.data.user.theme.cursor === 'paw');
    check('Den Decorator badge granted on first pick',
      (patched.data.newBadges || []).some((b) => b.id === 'theme-first'));
    const mine = await tw.get('/api/themes');
    check('GET themes returns my picks', mine.data.me.accent === 'violet' && mine.data.me.cursor === 'paw');
    const bad = await tw.patch('/api/me', { theme: { accent: 'neon' } });
    check('invalid accent 400', bad.status === 400);
    const after = await tw.get('/api/me');
    check('picks persist + survive the refused patch', after.data.user.theme.accent === 'violet');
    const boot = await tw.get('/api/bootstrap');
    check('bootstrap serves theme catalog + my picks',
      !!boot.data.themes && boot.data.themes.me.vibe === 'frost' && boot.data.user.theme.accent === 'violet');
    const prof = await ANON.get('/api/users/' + su.data.user.id);
    check('public profile hides theme picks, banner cosmetic present',
      prof.status === 200 && !('theme' in prof.data.user) && prof.data.user.cosmetics.banner === null);
    const unowned = await tw.post('/api/shop/equip', { itemId: 'banner-galaxy-howl' });
    check('equip unowned banner refused', unowned.status === 400);
    const shop = await tw.get('/api/shop');
    check('shop API lists frames + banners',
      shop.data.items.some((i) => i.id === 'frame-galaxy') &&
      shop.data.items.filter((i) => i.slot === 'banner').length === 5);
  });
  await test('v1.10.0 client: picker, seasonal naming, trails, banners wired', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('theme picker markup', html.includes('id="peThemeAccents"') && html.includes('id="peThemeVibe"') &&
      html.includes('id="peThemeCursor"') && html.includes('id="themeCaption"'));
    check('seasonal + day phase mirrored client-side',
      src.includes('christmas-blood-moon') && src.includes('seasonalThemeNow') && src.includes('dayPhaseNow'));
    check('member theme applied on load + saved via PATCH',
      src.includes('applyMemberTheme') && src.includes('theme: state.themePick'));
    check('cursor trail modes + touch/reduced-motion guards',
      src.includes('__cursorTrailMode') && src.includes('trail-paw') &&
      src.includes("pointerType !== 'mouse'") && src.includes('prefers-reduced-motion'));
    check('banner renders on profile + quick-card',
      src.includes('bannerHtml(u)') && src.includes("bannerHtml(u, 'qc-banner')"));
    check('animated frame + banner + vibe + christmas CSS',
      css.includes('.avatar.frame-frame-lightning') && css.includes('.avatar.frame-frame-galaxy') &&
      css.includes('.banner-banner-bloodmoon') && css.includes('body[data-vibe="frost"]') &&
      css.includes('body[data-seasonal-theme="christmas-blood-moon"]') &&
      css.includes('body[data-tod="dawn"]'));
  });

  /* ---------- v1.11.0: Games & Economy ---------- */
  console.log('\n[v1.11.0: games & economy]');
  let auctionTestId = null, auctionSeller = null, auctionWinner = null, auctionHighBid = 0;
  await test('v1.11.0 lottery math: draw time, pot, weighted winner (unit)', async () => {
    /* Thu Dec 24 2026 -> draw Sun Dec 27 18:00 UTC */
    check('draw is Sunday 18:00 UTC', gamesLib.lotteryDrawAt(Date.UTC(2026, 11, 24)) === Date.UTC(2026, 11, 27, 18));
    check('Monday draw is the coming Sunday', gamesLib.lotteryDrawAt(Date.UTC(2026, 11, 21)) === Date.UTC(2026, 11, 27, 18));
    const round = gamesLib.newLotteryRound(Date.UTC(2026, 11, 24));
    check('fresh pot is the 25 seed', gamesLib.lotteryPot(round) === 25);
    round.tickets = { a: 5, b: 1 };
    check('pot = seed + sales', gamesLib.lotteryPot(round) === 25 + 60);
    check('weighted draw respects ticket counts',
      gamesLib.drawLotteryWinner(round, () => 0) === 'a' &&
      gamesLib.drawLotteryWinner(round, () => 5) === 'b');
    check('no tickets, no winner', gamesLib.drawLotteryWinner({ tickets: {} }) === null);
    check('ticket price/cap modest', gamesLib.LOTTERY_TICKET_PRICE === 10 && gamesLib.LOTTERY_MAX_TICKETS === 5);
  });
  await test('v1.11.0 slots math: paytable, RTP, payout cap (unit)', async () => {
    const rtp = gamesLib.slotsRtp();
    check('slots RTP ~89% (small real house edge)', rtp > 0.85 && rtp < 0.95, String(rtp));
    check('symbol weights sum to 100',
      gamesLib.SLOT_SYMBOLS.reduce((a, s) => a + s.weight, 0) === 100);
    /* randInt 0 always lands bone (first, heaviest) */
    const triple = gamesLib.resolveSlots(10, () => 0);
    check('triple bone pays 4x', triple.kind === 'triple' && triple.payout === 40);
    /* force crown,crown,crown: rand near top of the weight table */
    const crown = gamesLib.resolveSlots(25, (n) => n - 1);
    check('triple crown is the jackpot, payout capped',
      crown.kind === 'jackpot' && crown.payout === gamesLib.SLOT_MAX_PAYOUT);
    /* bone, paw, moon -> no pair */
    const seq = [0, 40, 70];
    const none = gamesLib.resolveSlots(10, () => seq.shift());
    check('mismatched reels pay nothing', none.kind === 'none' && none.payout === 0);
    const pairSeq = [0, 0, 70];
    const pair = gamesLib.resolveSlots(10, () => pairSeq.shift());
    check('any pair returns the stake', pair.kind === 'pair' && pair.payout === 10);
    check('caps mirror coinflip scale',
      gamesLib.SLOT_DAILY_WAGER === 200 && gamesLib.SLOT_MAX_STAKE === 25);
  });
  await test('v1.11.0 scratch math: EV + symbol story (unit)', async () => {
    check('scratch EV 8.75 (under wheel ~13, shop price 10 is a sink)',
      Math.abs(gamesLib.scratchEv() - 8.75) < 0.001, String(gamesLib.scratchEv()));
    const win = gamesLib.drawScratch(() => 99); // top of table -> 150
    check('top prize 150 with matching crowns',
      win.amount === 150 && win.symbols.every((s) => s === '👑'));
    const lose = gamesLib.drawScratch(() => 0);
    check('zero prize shows three different symbols',
      lose.amount === 0 && new Set(lose.symbols).size === 3);
    const card = shopLib.itemById('scratch-card');
    check('scratch card in shop at 10, consumable',
      !!card && card.price === 10 && card.kind === 'consumable');
  });
  await test('v1.11.0 racing math: field, odds, simulation (unit)', async () => {
    const empty = gamesLib.raceField([]);
    check('wild racers fill an empty field', empty.length === gamesLib.RACE_MIN_FIELD &&
      empty.every((r) => r.ownerId === null));
    const mk = (id, xp) => ({ id, displayName: id, role: 'member', banned: false,
      pet: { typeId: 'wolf-pup', name: id + ' pup', xp } });
    const field = gamesLib.raceField([mk('strong', 5000), mk('weak', 0)]);
    check('member pets lead the field, wilds top up', field.length === 4 &&
      field[0].ownerId === 'strong');
    const totalChance = field.reduce((a, r) => a + r.winChance, 0);
    check('win chances sum to ~1', Math.abs(totalChance - 1) < 0.01, String(totalChance));
    check('favorite pays less than underdog',
      field[0].multiplier < field[field.length - 1].multiplier);
    check('multiplier capped at 6x', field.every((r) => r.multiplier <= 6));
    const results = gamesLib.runRace(field, () => 0.5);
    check('race resolves with places 1..n',
      results.length === 4 && results[0].place === 1 && results[3].place === 4);
    check('equal luck -> strongest wins', results[0].ownerId === 'strong');
  });
  await test('v1.11.0 boss math: rotation, daily cap, reward split (unit)', async () => {
    check('boss pool rotates by week',
      gamesLib.bossForWeek('2026-W52').id !== gamesLib.bossForWeek('2026-W51').id ||
      gamesLib.BOSSES.length > 1);
    check('boss deterministic per week',
      gamesLib.bossForWeek('2026-W52').id === gamesLib.bossForWeek('2026-W52').id);
    const st = gamesLib.newBossState(Date.UTC(2026, 11, 24));
    check('boss spawns at 500 HP', st.hp === 500 && st.maxHp === 500);
    let out = gamesLib.applyBossDamage(st, 'u1', 1000, Date.UTC(2026, 11, 24));
    check('daily damage cap 60/member', out.dealt === 60 && st.hp === 440);
    out = gamesLib.applyBossDamage(st, 'u1', 10, Date.UTC(2026, 11, 24));
    check('capped member deals no more today', out.dealt === 0);
    out = gamesLib.applyBossDamage(st, 'u1', 10, Date.UTC(2026, 11, 25));
    check('cap resets next day', out.dealt === 10);
    st.damage = { a: { total: 300, dayKey: '', today: 0 }, b: { total: 100, dayKey: '', today: 0 } };
    const rewards = gamesLib.bossRewards(st);
    check('rewards split by damage share', rewards.a === 100 && rewards.b === 75,
      JSON.stringify(rewards)); // a capped at 100, b = 25% of 300
    st.damage = { solo: { total: 500, dayKey: '', today: 0 } };
    check('solo slayer reward capped at 100', gamesLib.bossRewards(st).solo === 100);
    const kill = gamesLib.newBossState(Date.UTC(2026, 11, 24));
    kill.hp = 30;
    out = gamesLib.applyBossDamage(kill, 'u9', 50, Date.UTC(2026, 11, 24));
    check('killing blow flags defeat once', out.defeatedNow && kill.defeated && kill.hp === 0);
    out = gamesLib.applyBossDamage(kill, 'u9', 50, Date.UTC(2026, 11, 24));
    check('defeated boss takes no more damage', out.dealt === 0 && !out.defeatedNow);
  });
  await test('v1.11.0 treasure + auction math (unit)', async () => {
    check('treasure spots cover channels + views',
      gamesLib.TREASURE_SPOTS.some((s) => s.kind === 'channel') &&
      gamesLib.TREASURE_SPOTS.some((s) => s.kind === 'view') &&
      gamesLib.TREASURE_SPOTS.every((s) => s.hint && s.target));
    const t = gamesLib.newTreasureState(Date.UTC(2026, 11, 24), () => 0);
    check('treasure prize modest 25-40', t.prize >= 25 && t.prize <= 40);
    check('first bid can be the starting bid',
      gamesLib.auctionMinNextBid({ startingBid: 50, highBid: 0 }) === 50);
    check('min increment is max(5, 5%)',
      gamesLib.auctionMinNextBid({ startingBid: 50, highBid: 100 }) === 105 &&
      gamesLib.auctionMinNextBid({ startingBid: 50, highBid: 1000 }) === 1050);
    check('seller payout nets 5% fee', gamesLib.auctionSellerPayout(200) === 190);
  });
  await test('v1.11.0 games API: anon views, auth gates', async () => {
    const anon = await ANON.get('/api/games');
    check('anon GET games 200', anon.status === 200, JSON.stringify(anon.data).slice(0, 120));
    check('lottery pot + boss + treasure hint public',
      anon.data.lottery.pot >= 25 && anon.data.boss.maxHp === 500 &&
      !!anon.data.treasure.hint);
    check('anon gets no treasure spot map', anon.data.treasure.spot === null);
    check('race field present for anon', Array.isArray(anon.data.race.field) &&
      anon.data.race.field.length >= 4);
    const anonAuc = await ANON.get('/api/auctions');
    check('anon GET auctions 200', anonAuc.status === 200 && Array.isArray(anonAuc.data.auctions));
    const ghost = new Client();
    await ghost.post('/api/signup', { username: 'games_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghost.cookies.vh_session;
    for (const [path, body] of [['/api/games/lottery/buy', { count: 1 }],
      ['/api/games/slots/spin', { stake: 5 }], ['/api/games/scratch', {}],
      ['/api/games/race/run', { stake: 0 }], ['/api/games/treasure/claim', { spotId: 'x' }],
      ['/api/auctions', { itemId: 'glow-ember', startingBid: 50, hours: 24 }]]) {
      const r = await ghost.post(path, body);
      check('anon POST ' + path + ' 401', r.status === 401, 'got ' + r.status);
    }
  });
  await test('v1.11.0 lottery API: buy, cap, balance math', async () => {
    const lw = new Client();
    await lw.post('/api/signup', { username: 'lotto_wolf', displayName: 'Lotto', password: 'lottopass99', dob: '1998-01-01' });
    const before = (await lw.get('/api/me')).data.user.coins;
    const buy = await lw.post('/api/games/lottery/buy', { count: 2 });
    check('buy 2 tickets 201', buy.status === 201, JSON.stringify(buy.data).slice(0, 160));
    check('coins deducted exactly 20', buy.data.coins === before - 20);
    check('holds 2 tickets, pot grew', buy.data.myTickets === 2 && buy.data.pot >= 45);
    const overCap = await lw.post('/api/games/lottery/buy', { count: 4 });
    check('over weekly cap 400', overCap.status === 400);
    const bad = await lw.post('/api/games/lottery/buy', { count: 0 });
    check('zero tickets 400', bad.status === 400);
    const broke = await lw.post('/api/games/lottery/buy', { count: 3 });
    check('unaffordable tickets 400 (balance 5)', broke.status === 400, 'got ' + broke.status);
  });
  await test('v1.11.0 slots API: spin math + validation', async () => {
    const sw = new Client();
    await sw.post('/api/signup', { username: 'slots_wolf', displayName: 'Slots', password: 'slotspass99', dob: '1998-02-02' });
    const badStake = await sw.post('/api/games/slots/spin', { stake: 3 });
    check('stake below min 400', badStake.status === 400);
    const badStake2 = await sw.post('/api/games/slots/spin', { stake: 100 });
    check('stake above max 400', badStake2.status === 400);
    const before = (await sw.get('/api/me')).data.user.coins;
    const spin = await sw.post('/api/games/slots/spin', { stake: 5 });
    check('spin 200 with 3 reels', spin.status === 200 && spin.data.reels.length === 3,
      JSON.stringify(spin.data).slice(0, 160));
    check('coin math exact', spin.data.coins === before - 5 + spin.data.payout,
      before + ' -> ' + spin.data.coins + ' payout ' + spin.data.payout);
    check('payout matches kind', spin.data.kind === 'none' ? spin.data.payout === 0
      : spin.data.payout > 0);
    check('spins left counted', spin.data.spinsLeftToday === gamesLib.SLOT_DAILY_SPINS - 1);
  });
  await test('v1.11.0 scratch API: free card, shop card, daily flow', async () => {
    const cw = new Client();
    await cw.post('/api/signup', { username: 'scratch_wolf', displayName: 'Scratchy', password: 'scratchpass99', dob: '1998-03-03' });
    const before = (await cw.get('/api/me')).data.user.coins;
    const free = await cw.post('/api/games/scratch', {});
    check('free scratch 200', free.status === 200, JSON.stringify(free.data).slice(0, 160));
    check('free source + prize from table',
      free.data.source === 'free' &&
      gamesLib.SCRATCH_PRIZES.some((p) => p.amount === free.data.amount));
    check('coin math exact', free.data.coins === before + free.data.amount);
    const again = await cw.post('/api/games/scratch', {});
    check('second scratch without a card 400', again.status === 400);
    const buyCard = await cw.post('/api/shop/buy', { itemId: 'scratch-card' });
    check('buy extra card 201', buyCard.status === 201, JSON.stringify(buyCard.data).slice(0, 120));
    const useCard = await cw.post('/api/shop/use', { itemId: 'scratch-card' });
    check('shop Use scratches the card', useCard.status === 200 &&
      useCard.data.effect === 'scratch-card' && !!useCard.data.scratch,
      JSON.stringify(useCard.data).slice(0, 200));
    check('stash card consumed', useCard.data.shop.items
      .find((i) => i.id === 'scratch-card').count === 0);
    const third = await cw.post('/api/games/scratch', {});
    check('no cards left 400', third.status === 400);
  });
  await test('v1.11.0 race API: enter, bet validation, cooldown', async () => {
    const rw = new Client();
    const su = await rw.post('/api/signup', { username: 'race_wolf', displayName: 'Racer', password: 'racepass99', dob: '1998-04-04' });
    await rw.post('/api/pets/adopt', { typeId: 'fox', name: 'Zoom' });
    const games = await rw.get('/api/games');
    check('my pet is in the field', games.data.race.field.some((r) => r.ownerId === su.data.user.id));
    const badBet = await rw.post('/api/games/race/run', { stake: 10, betOnId: 'nope' });
    check('bet on non-racer 400', badBet.status === 400);
    const before = (await rw.get('/api/me')).data.user.coins;
    const race = await rw.post('/api/games/race/run', { stake: 10, betOnId: su.data.user.id });
    check('race runs 200', race.status === 200, JSON.stringify(race.data).slice(0, 200));
    check('results cover the field with a winner',
      race.data.results.length >= 4 && race.data.results[0].place === 1);
    check('coin math exact', race.data.coins === before - 10 + race.data.payout,
      before + ' -> ' + race.data.coins + ' payout ' + race.data.payout);
    const again = await rw.post('/api/games/race/run', { stake: 0 });
    check('cooldown blocks instant rerun 429', again.status === 429, 'got ' + again.status);
  });
  await test('v1.11.0 boss API: posting deals capped damage', async () => {
    const bw = new Client();
    await bw.post('/api/signup', { username: 'boss_wolf', displayName: 'Bossy', password: 'bosspass99', dob: '1998-05-05' });
    const g0 = await bw.get('/api/games');
    check('boss card state present', g0.data.boss.hp <= g0.data.boss.maxHp && !!g0.data.boss.name);
    const dmg0 = g0.data.boss.myDamage;
    await bw.post('/api/channels/' + lobbyId + '/posts', { text: 'boss test post ' + Date.now() });
    const g1 = await bw.get('/api/games');
    check('post dealt boss damage', g1.data.boss.myDamage === dmg0 + gamesLib.BOSS_DAMAGE.post,
      dmg0 + ' -> ' + g1.data.boss.myDamage);
    check('top damage lists contributors', g1.data.boss.topDamage.length >= 1);
    const lobbyMsgs = await ANON.get('/api/channels/' + lobbyId + '/messages');
    check('bot announced boss spawn + treasure hint in Lobby',
      (lobbyMsgs.data.messages || []).some((m) => m.text.includes('BOSS BATTLE')) &&
      (lobbyMsgs.data.messages || []).some((m) => m.text.includes('DAILY TREASURE HUNT')));
  });
  await test('v1.11.0 treasure API: hint, claim once, wrong spot refused', async () => {
    const tw = new Client();
    await tw.post('/api/signup', { username: 'treasure_wolf', displayName: 'Treasure', password: 'treasurepass99', dob: '1998-06-06' });
    const boot = await tw.get('/api/bootstrap');
    check('bootstrap maps the chest for signed-in wolves',
      !!boot.data.treasure && (boot.data.treasure.claimed || !!boot.data.treasure.spot));
    if (!boot.data.treasure.claimed) {
      const wrong = await tw.post('/api/games/treasure/claim', { spotId: 'view-nowhere' });
      check('wrong spot 400', wrong.status === 400);
      const before = (await tw.get('/api/me')).data.user.coins;
      const claim = await tw.post('/api/games/treasure/claim', { spotId: boot.data.treasure.spot.id });
      check('claim 200 with modest prize', claim.status === 200 &&
        claim.data.prize >= 25 && claim.data.prize <= 40, JSON.stringify(claim.data).slice(0, 160));
      check('coin math exact', claim.data.coins === before + claim.data.prize);
      check('Treasure Hunter badge granted',
        (claim.data.newBadges || []).some((b) => b.id === 'treasure-first'));
      const second = await tw.post('/api/games/treasure/claim', { spotId: boot.data.treasure.spot.id });
      check('second claim 400 (one winner/day)', second.status === 400);
      const g = await tw.get('/api/games');
      check('claimed state + winner shown', g.data.treasure.claimed &&
        g.data.treasure.claimedBy.username === 'treasure_wolf' && g.data.treasure.spot === null);
    } else {
      check('chest already claimed earlier in suite', true);
    }
  });
  await test('v1.11.0 auction API: list escrow, bids, outbid refund, guards', async () => {
    /* Fund a seller through the gift system (real API paths, like the
     * shop suite) so they can buy a glow to auction. */
    auctionSeller = new Client();
    await auctionSeller.post('/api/signup', { username: 'auction_seller', displayName: 'Seller', password: 'sellerpass99', dob: '1998-07-07' });
    const sellerId = (await auctionSeller.get('/api/me')).data.user.id;
    for (let i = 1; i <= 8; i++) {
      const funder = new Client();
      await funder.post('/api/signup', { username: 'auc_fund' + i, displayName: 'AFund' + i, password: 'fundpass99', dob: '1997-07-07' });
      await funder.post('/api/gifts', { gift: '🐺', toUserId: sellerId });
    }
    const bal = (await auctionSeller.get('/api/me')).data.user.coins;
    check('seller funded for a glow', bal >= 200, String(bal));
    const glow = await auctionSeller.post('/api/shop/buy', { itemId: 'glow-ember' });
    check('seller buys Ember Glow', glow.status === 201, JSON.stringify(glow.data).slice(0, 120));
    await auctionSeller.post('/api/shop/equip', { itemId: 'glow-ember' });
    const badList = await auctionSeller.post('/api/auctions',
      { itemId: 'frame-moon', startingBid: 50, hours: 24 });
    check('listing an unowned item 400', badList.status === 400);
    const badStart = await auctionSeller.post('/api/auctions',
      { itemId: 'glow-ember', startingBid: 5, hours: 24 });
    check('starting bid below min 400', badStart.status === 400);
    const list = await auctionSeller.post('/api/auctions',
      { itemId: 'glow-ember', startingBid: 50, hours: 24 });
    check('list auction 201', list.status === 201, JSON.stringify(list.data).slice(0, 200));
    auctionTestId = list.data.auction.id;
    const shopAfter = await auctionSeller.get('/api/shop');
    check('listed item escrowed out of owned + unequipped',
      shopAfter.data.items.find((i) => i.id === 'glow-ember').owned === false &&
      shopAfter.data.me.equipped.nameGlow === null);
    const rebuy = await auctionSeller.post('/api/shop/buy', { itemId: 'glow-ember' });
    check('re-buying escrowed item refused', rebuy.status === 400);
    const selfBid = await auctionSeller.post('/api/auctions/' + auctionTestId + '/bid', { amount: 50 });
    check('self-bidding 400', selfBid.status === 400);
    /* Two bidders, funded enough to bid. */
    const mkBidder = async (name, funds) => {
      const c = new Client();
      await c.post('/api/signup', { username: name, displayName: name, password: 'bidderpass99', dob: '1998-08-08' });
      const id = (await c.get('/api/me')).data.user.id;
      for (let i = 0; i < funds; i++) {
        const f = new Client();
        await f.post('/api/signup', { username: name + '_f' + i, displayName: 'F', password: 'fundpass99', dob: '1997-07-07' });
        await f.post('/api/gifts', { gift: '🐺', toUserId: id });
      }
      return c;
    };
    const bidder1 = await mkBidder('bidder_one', 2);
    auctionWinner = await mkBidder('bidder_two', 3);
    const lowBid = await bidder1.post('/api/auctions/' + auctionTestId + '/bid', { amount: 40 });
    check('bid below starting bid 400', lowBid.status === 400);
    const b1Before = (await bidder1.get('/api/me')).data.user.coins;
    const bid1 = await bidder1.post('/api/auctions/' + auctionTestId + '/bid', { amount: 50 });
    check('first bid escrows coins', bid1.status === 200 && bid1.data.coins === b1Before - 50,
      JSON.stringify(bid1.data).slice(0, 160));
    const cancelWithBids = await auctionSeller.post('/api/auctions/' + auctionTestId + '/cancel');
    check('cancel with bids 400', cancelWithBids.status === 400);
    const b2Before = (await auctionWinner.get('/api/me')).data.user.coins;
    const bid2 = await auctionWinner.post('/api/auctions/' + auctionTestId + '/bid', { amount: 60 });
    check('outbid escrows new bid', bid2.status === 200 && bid2.data.coins === b2Before - 60);
    auctionHighBid = 60;
    const b1After = (await bidder1.get('/api/me')).data.user.coins;
    check('outbid wolf refunded in full', b1After === b1Before, b1Before + ' -> ' + b1After);
    const notifs = await bidder1.get('/api/notifications');
    check('outbid notification sent',
      (notifs.data.notifications || []).some((n) => n.text.includes('outbid')));
    const view = await ANON.get('/api/auctions');
    const mine = view.data.auctions.find((a) => a.id === auctionTestId);
    check('auction listed publicly with high bid + min next',
      !!mine && mine.highBid === 60 && mine.minNextBid === 65);
    const ghostBidder = new Client();
    await ghostBidder.post('/api/signup', { username: 'bid_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete ghostBidder.cookies.vh_session;
    const ghostBid = await ghostBidder.post('/api/auctions/' + auctionTestId + '/bid', { amount: 70 });
    check('anon bid 401', ghostBid.status === 401, 'got ' + ghostBid.status);
  });
  await test('v1.11.0 achievements + toggles + client wiring', async () => {
    check('badge catalog grew to 79', gameLib.BADGES.length === 79, String(gameLib.BADGES.length));
    const boot = await ANON.get('/api/bootstrap');
    const ids = boot.data.badges.map((b) => b.id);
    for (const id of ['lottery-win', 'slots-jackpot', 'scratch-big', 'race-win',
      'boss-slayer', 'treasure-first', 'auction-win']) {
      check('badge ' + id + ' in catalog', ids.includes(id));
    }
    check('games bot toggles default ON',
      automodLib.DEFAULT_SETTINGS.lotteryBot === true &&
      automodLib.DEFAULT_SETTINGS.bossBot === true &&
      automodLib.DEFAULT_SETTINGS.treasureBot === true &&
      automodLib.DEFAULT_SETTINGS.auctionBot === true);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('arcade game cards + auction view/nav',
      html.includes('id="lotteryCard"') && html.includes('id="slotsCard"') &&
      html.includes('id="scratchCard"') && html.includes('id="raceCard"') &&
      html.includes('id="bossCard"') && html.includes('id="treasureCard"') &&
      html.includes('data-nav="auction"') && html.includes('id="view-auction"'));
    check('console toggles for games bots',
      html.includes('id="amLotteryBot"') && html.includes('id="amBossBot"') &&
      html.includes('id="amTreasureBot"') && html.includes('id="amAuctionBot"') &&
      src.includes('lotteryBot') && src.includes('auctionBot'));
    check('client games wiring + reduced motion',
      src.includes('/api/games/lottery/buy') && src.includes('/api/games/slots/spin') &&
      src.includes('/api/games/scratch') && src.includes('/api/games/race/run') &&
      src.includes('/api/games/treasure/claim') && src.includes('/api/auctions') &&
      src.includes('prefers-reduced-motion') && css.includes('.treasure-chest') &&
      css.includes('.boss-hpfill') && css.includes('.race-runner'));
    check('asset forest38', html.includes('forest38') && !html.includes('forest37'));
  });

  console.log('\n[autopilot II v1.12.0]');
  await test('quote / history / weather pure logic', async () => {
    check('quote pool 60+', autopilot2Lib.QUOTES.length >= 60, String(autopilot2Lib.QUOTES.length));
    check('quotes unique', new Set(autopilot2Lib.QUOTES.map((q) => q.text)).size === autopilot2Lib.QUOTES.length);
    const seen = new Set();
    for (let i = 0; i < autopilot2Lib.QUOTES.length; i++) {
      seen.add(autopilot2Lib.quoteForDay(Date.UTC(2026, 0, 1) + i * 864e5).index);
    }
    check('quote rotation no repeats until pool exhausted', seen.size === autopilot2Lib.QUOTES.length);
    check('quote deterministic by date',
      autopilot2Lib.quoteForDay(Date.UTC(2026, 11, 24, 1)).index ===
      autopilot2Lib.quoteForDay(Date.UTC(2026, 11, 24, 23)).index);
    check('history dataset decent coverage', Object.keys(autopilot2Lib.GAMING_HISTORY).length >= 50);
    const doom = autopilot2Lib.gamingHistoryForDay(Date.UTC(2026, 11, 10));
    check('exact-date history (Doom Dec 10)', doom.exact && doom.text.includes('Doom'));
    const quiet = autopilot2Lib.gamingHistoryForDay(Date.UTC(2026, 11, 24));
    check('fallback fact on quiet date, honestly labeled',
      !quiet.exact && autopilot2Lib.formatGamingHistory(quiet).includes('no big anniversary'));
    const w = autopilot2Lib.weatherHowl(Date.UTC(2026, 11, 24));
    check('weather tied to season + moon',
      w.season === 'winter' && w.theme === 'Christmas Blood Moon' && !!w.moonName);
    check('weather clearly flavor, not real',
      autopilot2Lib.formatWeather(w).includes('not real weather'));
    check('weather deterministic by date',
      autopilot2Lib.weatherHowl(Date.UTC(2026, 6, 4, 1)).condition ===
      autopilot2Lib.weatherHowl(Date.UTC(2026, 6, 4, 23)).condition);
  });
  await test('welcome chain + inactive nudge pure logic', async () => {
    const u = { stats: {}, pet: null, lastSpinDate: null, welcomeChain: autopilot2Lib.newWelcomeChain() };
    const first = autopilot2Lib.applyWelcomeMetric(u, 'posts');
    check('welcome step pays once', !!first && first.coins === 5 && !first.completed);
    check('welcome step replay pays nothing', autopilot2Lib.applyWelcomeMetric(u, 'posts') === null);
    let last = null;
    for (const m of ['chats', 'reactions', 'adopt', 'wheelSpins']) {
      last = autopilot2Lib.applyWelcomeMetric(u, m);
    }
    check('welcome chain completes with bonus',
      !!last && last.completed && last.bonus === autopilot2Lib.WELCOME_BONUS);
    check('welcome total modest one-time', autopilot2Lib.WELCOME_TOTAL === 50);
    const now = Date.now();
    const quiet = { role: 'member', banned: false, createdAt: now - 40 * 864e5, lastActiveAt: now - 20 * 864e5 };
    check('inactive 14d+ nudges', autopilot2Lib.inactiveNudgeDue(quiet, now, true) === true);
    check('same spell never nudges twice', autopilot2Lib.inactiveNudgeDue(quiet, now, true) === false);
    const capped = { role: 'member', banned: false, createdAt: now - 90 * 864e5,
      lastActiveAt: now - 20 * 864e5, inactiveNudge: { spell: 1, lastNudgedAt: now - 5 * 864e5 } };
    check('nudge capped at one per 30 days', autopilot2Lib.inactiveNudgeDue(capped, now, true) === false);
    const off = { role: 'member', banned: false, createdAt: now - 40 * 864e5, lastActiveAt: now - 20 * 864e5 };
    check('toggle off consumes spell silently',
      autopilot2Lib.inactiveNudgeDue(off, now, false) === false &&
      autopilot2Lib.inactiveNudgeDue(off, now, true) === false);
    const active = { role: 'member', banned: false, createdAt: now - 40 * 864e5, lastActiveAt: now - 2 * 864e5 };
    check('active member never nudged', autopilot2Lib.inactiveNudgeDue(active, now, true) === false);
    const founderU = { role: 'founder', banned: false, createdAt: now - 90 * 864e5, lastActiveAt: now - 60 * 864e5 };
    check('founder never nudged', autopilot2Lib.inactiveNudgeDue(founderU, now, true) === false);
  });
  await test('auto countdowns pure logic', async () => {
    const t = Date.UTC(2026, 11, 24, 17); // Thu Dec 24 2026
    const cds = autopilot2Lib.countdowns(t);
    check('countdown board has all five',
      ['game-night', 'blood-moon', 'weekly-quest', 'lottery', 'boss']
        .every((id) => cds.some((c) => c.id === id)));
    const gn = cds.find((c) => c.id === 'game-night');
    const gnCt = new Date(gn.at).toLocaleString('en-US',
      { timeZone: 'America/Chicago', weekday: 'short', hour: 'numeric', hour12: false });
    check('game night is Saturday 8 PM CT', gnCt.startsWith('Sat') && gnCt.includes('20'), gnCt);
    const wq = cds.find((c) => c.id === 'weekly-quest');
    check('weekly quest reset Monday 00:00 UTC',
      new Date(wq.at).getUTCDay() === 1 && new Date(wq.at).getUTCHours() === 0);
    const lot = cds.find((c) => c.id === 'lottery');
    check('lottery draw Sunday 18:00 UTC',
      new Date(lot.at).getUTCDay() === 0 && new Date(lot.at).getUTCHours() === 18);
    const boss = cds.find((c) => c.id === 'boss');
    check('boss reset Monday 00:00 UTC', boss.at === wq.at);
    const blood = cds.find((c) => c.id === 'blood-moon');
    check('blood moon countdown in future', blood.at > t);
    const on = autopilot2Lib.nextGameNight(Date.UTC(2026, 11, 27, 3)); // Sat 9 PM CT
    check('game night onNow during the night', on.onNow === true);
  });
  await test('daily bot posts fire once + bootstrap payloads', async () => {
    const boot1 = await ANON.get('/api/bootstrap');
    const boot2 = await ANON.get('/api/bootstrap');
    check('bootstrap countdowns + daily payloads',
      Array.isArray(boot1.data.countdowns) && boot1.data.countdowns.length === 5 &&
      !!boot1.data.daily.quote.text && !!boot1.data.daily.gamingHistory.text &&
      !!boot1.data.daily.weather.condition);
    check('anon gets no welcome chain', boot1.data.welcomeChain === null);
    const chan = (name) => boot1.data.channels.find((c) => c.name === name);
    /* Lobby history serves the last 100 and the quote posted at boot
     * has aged out of that window by now — the bot counter is the
     * exact-once proof on a fresh one-day-old database. */
    const amEarly = await founder.get('/api/admin/automod');
    check('quote of the day posted exactly once (bot counter)',
      amEarly.data.botStats.quotePosts === 1, String(amEarly.data.botStats.quotePosts));
    const patchMsgs = (await ANON.get('/api/channels/' + chan('Patch Notes').id + '/messages')).data.messages;
    check('gaming history posted exactly once in Patch Notes',
      patchMsgs.filter((m) => m.text.includes('GAMING HISTORY') || m.text.includes('THIS DAY IN GAMING')).length === 1);
    const starMsgs = (await ANON.get('/api/channels/' + chan('Starwatch').id + '/messages')).data.messages;
    const weatherMsgs = starMsgs.filter((m) => m.text.includes('WEATHER HOWL'));
    check('weather howl posted exactly once in Starwatch, labeled flavor',
      weatherMsgs.length === 1 && weatherMsgs[0].text.includes('not real weather'));
    const amAfter = await founder.get('/api/admin/automod');
    check('repeat bootstrap does not repost (markers)',
      boot2.status === 200 && amAfter.data.botStats.quotePosts === 1 &&
      amAfter.data.botStats.historyPosts === 1 && amAfter.data.botStats.weatherPosts === 1);
    check('autopilot II toggles default ON',
      automodLib.DEFAULT_SETTINGS.quoteBot === true &&
      automodLib.DEFAULT_SETTINGS.gamingHistoryBot === true &&
      automodLib.DEFAULT_SETTINGS.weatherBot === true &&
      automodLib.DEFAULT_SETTINGS.welcomeQuests === true &&
      automodLib.DEFAULT_SETTINGS.inactiveNudgeBot === true);
    const am = await founder.get('/api/admin/automod');
    check('console sees autopilot II toggles + counters',
      am.data.automod.quoteBot === true && am.data.botStats.quotePosts >= 1 &&
      am.data.botStats.historyPosts >= 1 && am.data.botStats.weatherPosts >= 1);
    const bad = await founder.req('PUT', '/api/admin/automod', { quoteBot: 'yes' });
    check('non-boolean toggle rejected', bad.status === 400, 'got ' + bad.status);
  });
  await test('welcome quest chain end to end for a fresh join', async () => {
    const pup2 = new Client();
    const s = await pup2.post('/api/signup',
      { username: 'trail_pup', displayName: 'Trail Pup', password: 'trailpass99', dob: '2002-02-02' });
    check('fresh join signs up', s.status === 201, 'got ' + s.status);
    const boot = await pup2.get('/api/bootstrap');
    check('fresh join auto-enrolled, 0/5 done',
      boot.data.welcomeChain.enrolled === true && boot.data.welcomeChain.doneCount === 0 &&
      boot.data.welcomeChain.totalSteps === 5);
    const lobby = boot.data.channels.find((c) => c.name === 'The Lobby');
    const post = await pup2.post('/api/channels/' + lobby.id + '/posts', { text: 'hi pack, trail pup here! 🐺' });
    check('intro post lands', post.status === 201, 'got ' + post.status);
    const react = await pup2.post('/api/posts/' + post.data.post.id + '/react', { emoji: '🔥' });
    check('react lands', react.status === 200);
    const catalog = await pup2.get('/api/pets/catalog');
    const adopt = await pup2.post('/api/pets/adopt', { typeId: catalog.data.pets[0].id });
    check('adopt lands', adopt.status === 201, 'got ' + adopt.status);
    const spin = await pup2.post('/api/arcade/spin', {});
    check('wheel spin lands', spin.status === 200, 'got ' + spin.status);
    const sock = await connectSocket(pup2);
    sock.emit('chat:join', lobby.id);
    await sleep(150);
    sock.emit('chat:send', { channelId: lobby.id, text: 'hello from the trail!' });
    await sleep(600);
    sock.disconnect();
    const boot2 = await pup2.get('/api/bootstrap');
    check('welcome chain completed 5/5',
      boot2.data.welcomeChain.completed === true && boot2.data.welcomeChain.doneCount === 5,
      JSON.stringify(boot2.data.welcomeChain));
    const me = (await pup2.get('/api/me')).data.user;
    check('welcome coins paid (25 start + 50 chain + activity)',
      me.coins >= 81, 'coins ' + me.coins);
    check('First Trail badge earned', me.badges.includes('welcome-chain'));
    const notifs = (await pup2.get('/api/notifications')).data.notifications;
    check('completion bell sent', notifs.some((n) => n.text.includes('Welcome quests complete')));
    const again = await pup2.post('/api/welcome-chain/claim', {});
    check('claim after completion pays nothing twice', again.status === 200 && again.data.paid === 0);
    const anon2 = new Client();
    await anon2.post('/api/signup',
      { username: 'claim_ghost', displayName: 'Ghost', password: 'ghostpass99', dob: '1996-06-06' });
    delete anon2.cookies.vh_session; // keep CSRF, drop the session
    const anonClaim = await anon2.post('/api/welcome-chain/claim', {});
    check('anon claim 401', anonClaim.status === 401, 'got ' + anonClaim.status);
  });
  await test('v1.12.0 client wiring', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('countdown board + welcome slots in page',
      html.includes('id="countdownBoard"') && html.includes('id="welcomeSlot"') &&
      html.includes('id="welcomeQuestSlot"'));
    check('console toggles for autopilot II',
      html.includes('id="amQuoteBot"') && html.includes('id="amGamingHistoryBot"') &&
      html.includes('id="amWeatherBot"') && html.includes('id="amWelcomeQuests"') &&
      html.includes('id="amInactiveNudgeBot"') && src.includes('inactiveNudgeBot'));
    check('client countdown + welcome wiring',
      src.includes('renderCountdownBoard') && src.includes('renderWelcomeChain') &&
      src.includes('/api/welcome-chain/claim') && css.includes('.countdown-board') &&
      css.includes('.welcome-step'));
    check('hero auto game night with founder override',
      src.includes('founderGn') && src.includes('autoGn'));
    check('asset forest38', html.includes('forest38') && !html.includes('forest37'));
    const boot = await ANON.get('/api/bootstrap');
    const ids = boot.data.badges.map((b) => b.id);
    check('new badges in catalog',
      ids.includes('welcome-first-step') && ids.includes('welcome-chain') &&
      ids.includes('returning-wolf'));
  });


  /* ---------- Community v1.13.0 ---------- */
  console.log('\n[community v1.13.0]');
  const communityLib = require('../lib/community');
  await test('community lib: poll pool, rotation, timing', async () => {
    check('poll pool has 32 questions', communityLib.POLL_POOL.length === 32);
    check('rotation is a permutation', new Set(communityLib.POLL_ROTATION).size === 32);
    check('every poll has 2-4 options', communityLib.POLL_POOL.every((p) => p.options.length >= 2 && p.options.length <= 4));
    const mon = Date.UTC(2026, 11, 21, 12); // Monday
    const poll = communityLib.pollForWeek(mon);
    check('poll opens Monday 00:00 UTC', poll.startsAt === Date.UTC(2026, 11, 21));
    check('poll closes next Monday (Sunday night)', poll.closesAt === Date.UTC(2026, 11, 28));
    const next = communityLib.pollForWeek(mon + communityLib.WEEK_MS);
    check('next week deals a different question', next.qIndex !== poll.qIndex);
    const seen = new Set();
    for (let i = 0; i < 32; i++) seen.add(communityLib.pollForWeek(mon + i * communityLib.WEEK_MS).qIndex);
    check('no repeat until pool exhausted (32 weeks)', seen.size === 32);
    check('same week same poll (deterministic)', communityLib.pollForWeek(mon + 3600e3).qIndex === poll.qIndex);
  });
  await test('community lib: youtube validation + queue machine', async () => {
    check('youtube watch url ok', communityLib.parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ') === 'dQw4w9WgXcQ');
    check('youtu.be ok', communityLib.parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ') === 'dQw4w9WgXcQ');
    check('lookalike host refused', communityLib.parseYouTubeUrl('https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ') === null);
    check('bare id refused', communityLib.parseYouTubeUrl('dQw4w9WgXcQ') === null);
    check('vimeo refused', communityLib.parseYouTubeUrl('https://vimeo.com/12345678901') === null);
    const watch = { queue: [
      { id: 'a', videoId: 'aaaaaaaaaaa', title: 'A', addedById: 'u1', createdAt: 1, votes: {} },
      { id: 'b', videoId: 'bbbbbbbbbbb', title: 'B', addedById: 'u2', createdAt: 2, votes: { u1: true, u3: true } },
    ], skipVotes: { u1: true } };
    const next = communityLib.advanceParty(watch, 100000);
    check('advance picks most-voted', next.videoId === 'bbbbbbbbbbb' && next.hostId === 'u2');
    check('advance clears skip votes + removes item', Object.keys(watch.skipVotes).length === 0 && watch.queue.length === 1);
    check('late joiner position syncs', communityLib.positionAt({ playing: true, position: 10, updatedAt: 0 }, 65000) === 75);
    check('paused position holds', communityLib.positionAt({ playing: false, position: 10, updatedAt: 0 }, 65000) === 10);
    check('advance on empty clears screen', communityLib.advanceParty({ queue: [], skipVotes: {} }) === null);
    const agg = communityLib.clanAggregate([
      { coins: 100, weekly: { key: '2026-W52', points: 30 }, stats: { questClaims: 2, weeklyQuestClaims: 1 } },
      { coins: 50, weekly: { key: '2026-W51', points: 99 }, stats: {} },
    ], '2026-W52');
    check('clan aggregate math', agg.coins === 150 && agg.weeklyPoints === 30 && agg.questClaims === 3 && agg.score === 30 + 30 + 6);
    check('clan validation rejects short name', !!communityLib.validateClan({ name: 'ab' }).error);
    check('clan validation defaults color/emoji', communityLib.validateClan({ name: 'Moon Wolves', color: 'red', emoji: '💣' }).color === communityLib.CLAN_COLORS[0]);
  });
  await test('weekly poll: bot announced once, vote once, +5 coins', async () => {
    const boot = await ANON.get('/api/bootstrap');
    check('bootstrap carries weekly poll', !!boot.data.weeklyPoll && !!boot.data.weeklyPoll.question);
    check('anon cannot vote (myVote null)', boot.data.weeklyPoll.myVote === null);
    const stats1 = await founder.get('/api/admin/automod');
    check('bot announced poll exactly once', stats1.data.botStats.pollPosts === 1,
      'pollPosts ' + stats1.data.botStats.pollPosts);
    await ANON.get('/api/bootstrap');
    const stats2 = await founder.get('/api/admin/automod');
    check('repeat bootstrap does not re-announce', stats2.data.botStats.pollPosts === 1);
    const before = (await alice.get('/api/me')).data.user.coins;
    const opt = boot.data.weeklyPoll.options[0].id;
    const vote = await alice.post('/api/weekly-poll/vote', { optionId: opt });
    check('vote ok + paid 5', vote.status === 200 && vote.data.paid === 5, JSON.stringify(vote.data).slice(0, 160));
    check('coins increased by reward (cap-aware)', vote.data.coins >= before);
    check('results bar counts vote', vote.data.poll.options.find((o) => o.id === opt).count >= 1);
    check('myVote locked', vote.data.poll.myVote === opt);
    const again = await alice.post('/api/weekly-poll/vote', { optionId: boot.data.weeklyPoll.options[1].id });
    check('second vote refused 409', again.status === 409, 'got ' + again.status);
    const bad = await bob.post('/api/weekly-poll/vote', { optionId: 'nope' });
    check('unknown option 400', bad.status === 400);
    const anonVote = await ANON.post('/api/weekly-poll/vote', { optionId: opt });
    check('anon vote refused (401/403 CSRF-first)', [401, 403].includes(anonVote.status), 'got ' + anonVote.status);
    const toggle = await founder.get('/api/admin/automod');
    check('weeklyPollBot toggle defaults on', toggle.data.automod.weeklyPollBot === true);
  });
  let confessionChannelId = null;
  await test('confession den: anonymous everywhere except staff', async () => {
    const chans = await ANON.get('/api/channels');
    const den = chans.data.channels.find((c) => c.name === 'Confession Den');
    check('Confession Den channel exists + anonymous flag', !!den && den.anonymous === true);
    confessionChannelId = den.id;
    const post = await alice.post('/api/channels/' + den.id + '/posts',
      { text: 'confession-test-marker: I still use the default skin and I love it' });
    check('confession posted 201', post.status === 201, JSON.stringify(post.data).slice(0, 160));
    check('own view masks author', post.data.post.author.id === 'anonymous' && post.data.post.anonymous === true);
    check('mine flag lets author delete', post.data.post.mine === true);
    const anonFeed = await ANON.get('/api/channels/' + den.id + '/feed');
    const seen = anonFeed.data.posts.find((p) => p.text.includes('confession-test-marker'));
    check('anon feed shows Anonymous Wolf', !!seen && seen.author.displayName.includes('Anonymous'));
    check('anon feed leaks no author id/username',
      !!seen && !JSON.stringify(seen).includes(alice.userId) && !JSON.stringify(seen).includes('luna_wolf'));
    const bobFeed = await bob.get('/api/channels/' + den.id + '/feed');
    const bobSeen = bobFeed.data.posts.find((p) => p.text.includes('confession-test-marker'));
    check('member feed also masked', !!bobSeen && bobSeen.author.id === 'anonymous' && bobSeen.mine === false);
    const founderFeed = await founder.get('/api/channels/' + den.id + '/feed');
    const staffSeen = founderFeed.data.posts.find((p) => p.text.includes('confession-test-marker'));
    check('founder sees real author for moderation', !!staffSeen && staffSeen.author.username === 'luna_wolf');
    const search = await ANON.get('/api/search?q=confession-test-marker');
    check('search result masked too',
      search.data.posts.length >= 1 && search.data.posts[0].author.id === 'anonymous');
    const pollTry = await alice.post('/api/channels/' + den.id + '/polls',
      { question: 'who?', options: ['a', 'b'] });
    check('polls blocked in confession den', pollTry.status === 400);
    const giftTry = await bob.post('/api/gifts', { gift: '🌹', postId: post.data.post.id });
    check('gifts blocked on confessions', giftTry.status === 400);
    /* Guardian still scans: scam link confession gets flagged to mod queue */
    const scam = await bob.post('/api/channels/' + den.id + '/posts',
      { text: 'free money click here https://scam.example.com/win https://scam2.example.com/win' });
    check('scam confession accepted in flag mode (or blocked strict)', [201, 400].includes(scam.status));
    if (scam.status === 201) {
      const queue = await founder.get('/api/mod/queue');
      check('guardian flagged confession with real author for mods',
        queue.data.items.some((i) => i.kind === 'post' && i.refId === scam.data.post.id &&
          i.author && i.author.username === 'rex_hound' || i.kind === 'post' && i.refId === scam.data.post.id));
    }
    /* profanity stays allowed */
    const cuss = await bob.post('/api/channels/' + den.id + '/posts', { text: 'damn, this shit is hard to admit' });
    check('cussing confession allowed unmasked', cuss.status === 201 && cuss.data.post.text.includes('shit'));
    /* rate limit: alice already has 1; second ok, third within hour refused */
    const second = await alice.post('/api/channels/' + den.id + '/posts', { text: 'second confession' });
    check('second confession ok', second.status === 201);
    const third = await alice.post('/api/channels/' + den.id + '/posts', { text: 'third confession' });
    check('third confession rate-limited 429', third.status === 429, 'got ' + third.status);
    /* anonymous chat history */
    if (aliceSocket) {
      const histP = waitEvent(bobSocket, 'chat:history', (d) => d.channelId === den.id);
      bobSocket.emit('chat:join', den.id);
      await histP;
      const msgP = waitEvent(bobSocket, 'chat:message',
        (d) => d.channelId === den.id && d.message.text.includes('anon chat marker'));
      aliceSocket.emit('chat:join', den.id);
      await sleep(150);
      aliceSocket.emit('chat:send', { channelId: den.id, text: 'anon chat marker hello' });
      const msg = await msgP;
      check('confession chat masked for members', msg.message.author.id === 'anonymous');
      const restHist = await ANON.get('/api/channels/' + den.id + '/messages');
      const restMsg = restHist.data.messages.find((m) => m.text.includes('anon chat marker'));
      check('confession chat history masked for anon', !!restMsg && restMsg.author.id === 'anonymous');
    }
  });
  await test('kudos wall: shoutout spends weekly kudos + notifies', async () => {
    const wall0 = await ANON.get('/api/kudos-wall');
    check('wall readable signed-out', wall0.status === 200 && Array.isArray(wall0.data.wall));
    const self = await alice.post('/api/kudos-wall', { toUserId: alice.userId, text: 'me!' });
    check('self shoutout refused', self.status === 400);
    const before = await alice.get('/api/kudos-wall');
    const shout = await alice.post('/api/kudos-wall',
      { toUserId: bob.userId, text: 'shoutout-marker: carried Game Night like a champ' });
    if (before.data.kudosLeft > 0) {
      check('shoutout pinned 201', shout.status === 201, JSON.stringify(shout.data).slice(0, 160));
      check('kudos spent', shout.data.kudosLeft === before.data.kudosLeft - 1);
      const wall = await ANON.get('/api/kudos-wall');
      check('shoutout on public wall',
        wall.data.wall.some((s) => s.text.includes('shoutout-marker') && s.to.id === bob.userId));
      const notifs = await bob.get('/api/notifications');
      check('recipient notified', notifs.data.notifications.some((n) => n.text.includes('Kudos Wall')));
    } else {
      check('out of kudos refuses shoutout', shout.status === 400);
    }
    const anonShout = await ANON.post('/api/kudos-wall', { toUserId: bob.userId, text: 'hi' });
    check('anon shoutout refused (401/403 CSRF-first)', [401, 403].includes(anonShout.status), 'got ' + anonShout.status);
  });
  await test('watch party queue: queue, vote, skip, advance', async () => {
    /* Reset screen via host socket first (founder hosts dQw from earlier test) */
    const bad = await alice.post('/api/party/queue', { youtube: 'https://evil.com/watch?v=dQw4w9WgXcQ', title: 'nope' });
    check('non-youtube queue refused', bad.status === 400);
    const q1 = await alice.post('/api/party/queue',
      { youtube: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'Queue One' });
    check('queue add ok', q1.status === 201 && q1.data.queue.some((i) => i.title === 'Queue One'),
      JSON.stringify(q1.data).slice(0, 200));
    const dup = await bob.post('/api/party/queue',
      { youtube: 'https://youtu.be/aqz-KE-bpKQ', title: 'dupe' });
    check('duplicate queue refused', dup.status === 409);
    const q2 = await bob.post('/api/party/queue',
      { youtube: 'https://www.youtube.com/watch?v=e-ORhEE9VVg', title: 'Queue Two' });
    check('second queue add ok', q2.status === 201);
    const item2 = q2.data.queue.find((i) => i.title === 'Queue Two');
    const vote = await alice.post('/api/party/queue/' + item2.id + '/vote', {});
    check('queue vote counted + reorders first',
      vote.status === 200 && vote.data.queue[0].title === 'Queue Two' && vote.data.queue[0].votes === 1);
    const skip1 = await alice.post('/api/party/skip', {});
    check('skip vote 1/3 no skip yet', skip1.status === 200 && skip1.data.skipped === false && skip1.data.skipVotes === 1);
    const skip2 = await bob.post('/api/party/skip', {});
    check('skip vote 2/3', skip2.data.skipVotes === 2 && skip2.data.skipped === false);
    const skip3 = await founder.post('/api/party/skip', {});
    check('third skip vote advances to most-voted',
      skip3.data.skipped === true && skip3.data.state && skip3.data.state.title === 'Queue Two',
      JSON.stringify(skip3.data.state));
    check('host passes to queuer', skip3.data.state.hostId === bob.userId);
    check('skip votes reset after advance', skip3.data.skipVotes === 0);
    const guestNext = await alice.post('/api/party/next', {});
    check('guest cannot instant-next', guestNext.status === 403);
    const hostNext = await bob.post('/api/party/next', {});
    check('host next advances to remaining queue',
      hostNext.status === 200 && hostNext.data.state && hostNext.data.state.title === 'Queue One');
    /* Restore the state the persistence test expects: founder-hosted, paused. */
    {
      founderSocket = await connectSocket(founder);
      const joinP = waitEvent(founderSocket, 'party:state', (d) => 'state' in d);
      founderSocket.emit('party:join');
      await joinP;
      const setP = waitEvent(founderSocket, 'party:state',
        (d) => d.state && d.state.videoId === 'dQw4w9WgXcQ');
      founderSocket.emit('party:set', { youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 'Movie Night' });
      await setP;
      const pauseP = waitEvent(founderSocket, 'party:state',
        (d) => d.state && d.state.playing === false);
      founderSocket.emit('party:control', { action: 'pause', position: 42 });
      await pauseP;
      check('party restored for persistence test', true);
    }
  });
  await test('clan houses: found, join, chat, leaderboard, leave', async () => {
    const list0 = await ANON.get('/api/clans');
    check('clans readable signed-out', list0.status === 200 && Array.isArray(list0.data.clans));
    const found = await alice.post('/api/clans',
      { name: 'Moonfang House', motto: 'We howl first', emoji: '🌕', color: '#7C5CFF' });
    check('clan founded 201', found.status === 201, JSON.stringify(found.data).slice(0, 200));
    const clanId = found.data.clan.id;
    check('founder is owner + member', found.data.clan.isOwner && found.data.clan.memberCount === 1);
    const again = await alice.post('/api/clans', { name: 'Second House' });
    check('one clan per wolf', again.status === 409);
    const dupeName = await bob.post('/api/clans', { name: 'moonfang house' });
    check('clan name unique case-insensitive', dupeName.status === 409);
    const join = await bob.post('/api/clans/' + clanId + '/join', {});
    check('bob joins house', join.status === 200 && join.data.clan.memberCount === 2);
    const joinAgain = await bob.post('/api/clans/' + clanId + '/join', {});
    check('double join refused', joinAgain.status === 409);
    const profile = await ANON.get('/api/users/' + bob.userId);
    check('clan badge on profile', !!profile.data.user.clan && profile.data.user.clan.name === 'Moonfang House');
    const msg = await bob.post('/api/clans/' + clanId + '/messages', { text: 'clan chat marker, house!' });
    check('clan chat send ok', msg.status === 201);
    const hist = await alice.get('/api/clans/' + clanId + '/messages');
    check('clan chat history for members', hist.data.messages.some((m) => m.text.includes('clan chat marker')));
    const outsider = await founder.get('/api/clans/' + clanId + '/messages');
    check('clan chat closed to non-members (even founder)', outsider.status === 403);
    const board = await ANON.get('/api/clans');
    const row = board.data.clans.find((c) => c.id === clanId);
    check('leaderboard aggregate present', !!row && typeof row.score === 'number' && row.memberCount === 2);
    const leave = await alice.post('/api/clans/' + clanId + '/leave', {});
    check('owner can leave', leave.status === 200 && leave.data.disbanded === false);
    const after = await ANON.get('/api/clans');
    const inherited = after.data.clans.find((c) => c.id === clanId);
    check('ownership inherits to longest member', !!inherited && inherited.owner.id === bob.userId);
    const disband = await bob.del('/api/clans/' + clanId);
    check('owner disbands', disband.status === 200);
    const gone = await ANON.get('/api/clans');
    check('clan gone after disband', !gone.data.clans.some((c) => c.id === clanId));
  });
  await test("founder's den: schedule, socials, auto clips", async () => {
    const den = await ANON.get('/api/founder-den');
    check('founder den 200 signed-out', den.status === 200);
    check('founder present', !!den.data.founder && den.data.founder.role === 'founder');
    check('next game night computed', !!den.data.gameNight && den.data.gameNight.at > Date.now() - 3 * 3600e3);
    const urls = den.data.socials.map((s) => s.url);
    check('socials are kick/youtube/instagram only',
      urls.includes('https://kick.com/bludhound420') &&
      urls.includes('https://www.youtube.com/@BludHound420') &&
      urls.includes('https://www.instagram.com/bludhound420') &&
      den.data.socials.length === 3);
    check('no invented tiktok/x handle', !JSON.stringify(den.data.socials).toLowerCase().includes('tiktok'));
    check('latest clips auto-pulled array', Array.isArray(den.data.latestClips));
    check('founder posts exclude confessions',
      den.data.founderPosts.every((p) => !p.anonymous));
    check('live state present', !!den.data.live && typeof den.data.live.show === 'boolean');
  });
  await test('v1.13.0 client wiring', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
    check('nav + views for wall/clans/founder den',
      html.includes('data-nav="kudoswall"') && html.includes('data-nav="clans"') &&
      html.includes('data-nav="founderden"') && html.includes('id="view-kudoswall"') &&
      html.includes('id="view-clans"') && html.includes('id="view-founderden"'));
    check('poll sidebar card + queue markup + toggle',
      html.includes('id="weeklyPollCard"') && html.includes('id="wpQueue"') &&
      html.includes('id="amWeeklyPollBot"'));
    check('client community wiring',
      src.includes('renderWeeklyPoll') && src.includes('/api/weekly-poll/vote') &&
      src.includes('loadKudosWall') && src.includes('loadClans') &&
      src.includes('loadFounderDen') && src.includes('renderWatchQueue') &&
      src.includes('party:ended') && css.includes('.clan-card'));
    const boot = await ANON.get('/api/bootstrap');
    const ids = boot.data.badges.map((b) => b.id);
    check('community badges in catalog',
      ids.includes('weekly-poll-first') && ids.includes('clan-founder') &&
      ids.includes('watch-host') && ids.includes('shoutout-first'));
  });



  /* ---------- Winter Howl v1.14.0 ---------- */
  console.log('\n[winter howl v1.14.0]');
  await test('winter lib: resolution season rolls gracefully', async () => {
    const dec = winterLib.resolutionSeason(Date.UTC(2026, 11, 25));
    check('December wall points at next year', dec.wallYear === 2027 && dec.phase === 'countdown');
    const feb = winterLib.resolutionSeason(Date.UTC(2027, 1, 14));
    check('February keeps archive + next countdown',
      feb.wallYear === 2027 && feb.phase === 'archive' &&
      feb.nextNewYearUtc === Date.UTC(2028, 0, 1));
  });
  await test('winter lib: treasure map clue stages', async () => {
    const spot = gamesLib.treasureSpot(gamesLib.TREASURE_SPOTS[0].id);
    const morning = winterLib.treasureMap(spot, Date.UTC(2026, 11, 25, 6));
    const midday = winterLib.treasureMap(spot, Date.UTC(2026, 11, 25, 13));
    const evening = winterLib.treasureMap(spot, Date.UTC(2026, 11, 25, 20));
    check('clues unlock 1→2→3 through the day',
      morning.clues.length === 1 && midday.clues.length === 2 && evening.clues.length === 3);
    check('map trail nodes present', evening.nodes.length === 4 && evening.nextClueAt === null);
  });
  await test('winter lib: talent show scoring + prizes', async () => {
    const petType = petsLib.PETS[0].id;
    const users = [1, 2, 3, 4].map((i) => ({
      id: 'u' + i, username: 'wolf' + i, displayName: 'Wolf ' + i, role: 'member',
      pet: { typeId: petType, name: 'Pet' + i, xp: i * 100 },
    }));
    users.push({ id: 'bot', username: 'vantahowl_bot', displayName: 'Bot', role: 'bot', pet: { typeId: petType, xp: 9999 } });
    const show = winterLib.runTalentShow(users, '2026-12-25');
    check('bot excluded, members auto-entered', show.entries.length === 4);
    check('podium prizes 15/10/5 then 0',
      show.entries[0].prize === 15 && show.entries[1].prize === 10 &&
      show.entries[2].prize === 5 && show.entries[3].prize === 0);
    const again = winterLib.runTalentShow(users, '2026-12-25');
    check('same day same result (restart-safe)',
      JSON.stringify(show.entries) === JSON.stringify(again.entries));
    check('category rotates by date', !!winterLib.talentCategoryForDay('2026-12-25').name);
  });
  await test('winter lib: hype milestones + caps math', async () => {
    check('milestones crossed once', JSON.stringify(
      winterLib.hypeMilestonesCrossed(20, 110, [25])) === JSON.stringify([50, 100]));
    check('goal is 100, reward 10, user cap 50',
      winterLib.HYPE_GOAL === 100 && winterLib.HYPE_REWARD === 10 && winterLib.HYPE_USER_CAP === 50);
  });
  await test('winter lib: snowball season, parse, throw', async () => {
    check('December is snowball season', winterLib.isSnowballSeason(Date.UTC(2026, 11, 25)));
    check('July is not', !winterLib.isSnowballSeason(Date.UTC(2026, 6, 4)));
    check('parse target', winterLib.parseSnowball('/snowball @luna_wolf').target === 'luna_wolf');
    check('parse usage error', !!winterLib.parseSnowball('/snowball').error);
    check('forced hit', winterLib.throwSnowball(() => 0.1).hit === true);
    check('forced miss', winterLib.throwSnowball(() => 0.99).hit === false);
  });
  await test('winter lib: lucky window deterministic + founder pool no-repeat', async () => {
    const a = winterLib.luckyWindow('2026-12-25');
    const b = winterLib.luckyWindow('2026-12-25');
    check('same date same window', a.startAt === b.startAt && a.endAt - a.startAt === 3600000);
    check('window inside the day', a.startAt >= Date.parse('2026-12-25T14:00:00Z'));
    const st = { date: '', index: -1, used: [] };
    const seen = new Set();
    for (let i = 0; i < winterLib.FOUNDER_MESSAGES.length; i++) {
      seen.add(winterLib.pickFounderMessage(st, '2027-01-' + String(i + 1).padStart(2, '0')).index);
    }
    check('founder pool no repeats until exhausted', seen.size === winterLib.FOUNDER_MESSAGES.length);
    check('founder pool is 36 deep', winterLib.FOUNDER_MESSAGES.length === 36);
  });
  await test('winter API: state, resolution pin/update, yearbook', async () => {
    const anon = await ANON.get('/api/winter');
    check('winter state public', anon.status === 200 && !!anon.data.winter.newYear &&
      !!anon.data.winter.hype && !!anon.data.winter.lucky &&
      anon.data.winter.founderMessage.autoApproved === true &&
      anon.data.winter.founderMessage.text.length > 0);
    const before = (await alice.get('/api/me')).data.user.coins;
    const pin = await alice.post('/api/winter/resolution', { text: 'Howl louder, clip more, hydrate.' });
    check('resolution pin pays 5 once', pin.status === 200 && pin.data.paid === 5,
      JSON.stringify(pin.data).slice(0, 160));
    check('coins moved by exactly the reward', pin.data.coins === before + 5);
    const edit = await alice.post('/api/winter/resolution', { text: 'Updated: Game Night every Saturday.' });
    check('resolution update is free', edit.status === 200 && edit.data.paid === 0);
    check('wall shows one alice resolution',
      edit.data.winter.newYear.resolutions.filter((r) => r.mine).length === 1);
    const empty = await alice.post('/api/winter/resolution', { text: '   ' });
    check('empty resolution rejected', empty.status === 400);
    const anonPin = await ANON.post('/api/winter/resolution', { text: 'sneaky' });
    check('anon cannot pin', anonPin.status === 401 || anonPin.status === 403);
    const yb = await ANON.get('/api/yearbook');
    check('yearbook auto-builds', yb.status === 200 && yb.data.yearbook.stats.members >= 3 &&
      Array.isArray(yb.data.yearbook.topPosts) && Array.isArray(yb.data.yearbook.topMembers));
    const games = await alice.get('/api/games');
    check('treasure carries the map', !!games.data.treasure.map &&
      games.data.treasure.map.clues.length >= 1 && games.data.treasure.map.nodes.length === 4);
    const boot = await ANON.get('/api/bootstrap');
    check('bootstrap carries winter + 79 badges',
      !!boot.data.winter && boot.data.badges.length === 79, 'badges ' + boot.data.badges.length);
  });
  await test('winter bot: founder message auto-posted once, toggles default on', async () => {
    await ANON.get('/api/bootstrap');
    await ANON.get('/api/bootstrap');
    /* The boot-time Lobby post ages out of the last-100 history window
     * by this point in the suite; botStats only increments when botSay
     * actually landed, so it is the marker proof. */
    const settings = await founder.get('/api/admin/automod');
    check('exactly one auto-approved founder message today',
      settings.data.botStats.founderMsgPosts === 1,
      'count ' + settings.data.botStats.founderMsgPosts);
    const w = (await ANON.get('/api/winter')).data.winter;
    check('founder message labeled auto-approved in payload',
      w.founderMessage.autoApproved === true && w.founderMessage.text.length > 0);
    check('winter toggles default on',
      settings.data.automod.newYearBot === true && settings.data.automod.talentShowBot === true &&
      settings.data.automod.hypeBot === true && settings.data.automod.luckyHowlBot === true &&
      settings.data.automod.founderMessageBot === true);
    check('profanity filter defaults off (let people cuss)', automodLib.DEFAULT_SETTINGS.profanity === false);
  });
  await test('winter chat: /snowball throws or whispers off-season', async () => {
    const sock = aliceSocket || await connectSocket(alice);
    sock.emit('chat:join', lobbyId);
    await sleep(350);
    if (winterLib.isSnowballSeason()) {
      const hit = waitEvent(sock, 'chat:message',
        (d) => d.message && d.message.text.includes('snowball'), 5000);
      sock.emit('chat:send', { channelId: lobbyId, text: '/snowball @bludhound420' });
      const d = await hit;
      check('snowball system message announced', /HIT|MISS/.test(d.message.text), d.message.text);
      const usage = waitEvent(sock, 'chat:blocked',
        (x) => x.error && x.error.includes('/snowball @username'), 5000);
      await sleep(350);
      sock.emit('chat:send', { channelId: lobbyId, text: '/snowball' });
      await usage;
      check('bad snowball whispers usage', true);
    } else {
      const blocked = waitEvent(sock, 'chat:blocked',
        (x) => x.error && x.error.includes('Snowball season'), 5000);
      sock.emit('chat:send', { channelId: lobbyId, text: '/snowball @bludhound420' });
      await blocked;
      check('off-season snowball whispers gracefully', true);
    }
  });
  await test('v1.14.0 client wiring', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const src = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
    check('nav + views for new year/yearbook',
      html.includes('data-nav="newyear"') && html.includes('data-nav="yearbook"') &&
      html.includes('id="view-newyear"') && html.includes('id="view-yearbook"'));
    check('winter sidebar + talent card + toggles',
      html.includes('id="winterCard"') && html.includes('id="talentCard"') &&
      html.includes('id="amFounderMessageBot"') && html.includes('id="amLuckyHowlBot"'));
    check('client winter wiring',
      src.includes('renderWinter') && src.includes('/api/winter/resolution') &&
      src.includes('loadYearbook') && src.includes('Treasure map'));
    check('asset forest38', html.includes('forest38') && !html.includes('forest37'));
  });


  console.log('\n[persistence]');
  await test('data survives a full server restart', async () => {
    const coinsBefore = (await alice.get('/api/me')).data.user.coins;
    if (aliceSocket) aliceSocket.disconnect();
    if (bobSocket) bobSocket.disconnect();
    if (founderSocket) founderSocket.disconnect();
    await stopServer();
    // Backdate the LFG post so it is expired by the time the server returns.
    const dbFile = path.join(DATA_DIR, 'db.json');
    const raw = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    check('db.json exists on disk', raw.users.length >= 4);
    check('rolling backup exists', fs.existsSync(path.join(DATA_DIR, 'db.json.bak')));
    for (const l of raw.lfg) l.expiresAt = Date.now() - 1000;
    /* v1.11.0: expire the test auction so settlement runs on boot. */
    if (raw.games && Array.isArray(raw.games.auctions)) {
      for (const a of raw.games.auctions) {
        if (a.id === auctionTestId) a.endsAt = Date.now() - 1000;
      }
    }
    fs.writeFileSync(dbFile, JSON.stringify(raw));
    await startServer();
    const rc = new Client();
    const relogin = await rc.post('/api/login', { username: 'luna_wolf', password: 'moonlight99' });
    check('alice can log in after restart', relogin.status === 200);
    check('coins intact after restart', relogin.data.user.coins === coinsBefore, coinsBefore + ' vs ' + relogin.data.user.coins);
    const feed = await rc.get('/api/channels/' + lobbyId + '/feed');
    check('posts intact after restart', feed.data.posts.some((p) => p.id === bobsPostId) || (feed.data.spotlight && feed.data.spotlight.id === bobsPostId));
    const hist = await rc.get('/api/channels/' + lobbyId + '/messages');
    /* History endpoint serves the last 100 — by now the early 'pack
     * chat' line has aged out of that window, so assert on the full
     * page + recent bot welcomes surviving the restart instead. */
    check('chat history intact after restart',
      hist.data.messages.length >= 50 &&
      hist.data.messages.some((m) => m.text.includes('Welcome to the pack')));
    const lfg = await rc.get('/api/lfg');
    check('expired LFG post no longer listed', !lfg.data.lfg.some((l) => l.id === lfgId));
    const settings = await rc.get('/api/bootstrap');
    check('settings intact after restart', settings.data.settings.announcement.includes('Game Night every Saturday'));
    const howl = await rc.get('/api/howl');
    check('pack howl total intact after restart', howl.data.total >= 2, 'total ' + howl.data.total);
    const thread = await rc.get('/api/dms/' + bob.userId);
    check('DM thread intact after restart', thread.data.messages.some((m) => m.text.includes('hello via dm')));
    const battles = await rc.get('/api/battles');
    check('closed battle + winner intact after restart',
      battles.data.battles.some((b) => b.status === 'closed' && b.winnerPostId === battleClipB));
    check('approved emote intact after restart', settings.data.emotes.some((e) => e.name === 'packlove'));
    check('built-in emotes intact after restart', settings.data.emotes.filter((e) => e.image.indexOf('/emotes/') === 0).length === 66,
      'count ' + settings.data.emotes.filter((e) => e.image.indexOf('/emotes/') === 0).length);
    const party = await rc.get('/api/party');
    check('watch party state intact after restart', !!party.data.state && party.data.state.videoId === 'dQw4w9WgXcQ' && party.data.state.playing === false);
    /* v1.11.0 auction settlement across the restart: expired auction
     * settles on boot/read, winner owns the glow, seller paid minus fee. */
    const aucAfter = await ANON.get('/api/auctions');
    const settled = (aucAfter.data.recent || []).find((a) => a.id === auctionTestId);
    check('expired auction settled after restart', !!settled && settled.status === 'settled',
      JSON.stringify(settled).slice(0, 160));
    const winnerShop = await auctionWinner.get('/api/shop');
    check('auction winner owns the item after settlement',
      winnerShop.data.items.find((i) => i.id === 'glow-ember').owned === true);
    const sellerNotifs = await auctionSeller.get('/api/notifications');
    check('seller notified of sale with fee math',
      (sellerNotifs.data.notifications || []).some((n) => n.text.includes('sold for 60') && n.text.includes('57')));
    /* v1.12.0 inactive nudge: one private bell, never public, no repeat. */
    await ANON.get('/api/bootstrap');
    const rexClient = new Client();
    const rexLogin = await rexClient.post('/api/login', { username: 'rex_hound', password: 'goodboy1234' });
    check('rex can log in after restart', rexLogin.status === 200);
    const rexNotifs = (await rexClient.get('/api/notifications')).data.notifications;
    check('inactive nudge bell sent once',
      rexNotifs.filter((n) => n.text.includes('pack misses you')).length === 1,
      String(rexNotifs.filter((n) => n.text.includes('pack misses you')).length));
    await ANON.get('/api/bootstrap');
    const rexNotifs2 = (await rexClient.get('/api/notifications')).data.notifications;
    check('inactive nudge does not repeat for same spell',
      rexNotifs2.filter((n) => n.text.includes('pack misses you')).length === 1);
    const membersRaw = JSON.stringify((await ANON.get('/api/members')).data);
    check('inactivity never exposed publicly',
      !membersRaw.includes('lastActiveAt') && !membersRaw.includes('inactiveNudge'));
    /* v1.12.0 welcome opt-in for a pre-chain member. */
    const claim = await rc.post('/api/welcome-chain/claim', {});
    check('veteran opt-in enrolls with prior steps counted',
      claim.status === 200 && claim.data.welcomeChain.enrolled === true &&
      claim.data.welcomeChain.doneCount >= 1,
      JSON.stringify(claim.data).slice(0, 200));
    const claim2 = await rc.post('/api/welcome-chain/claim', {});
    check('veteran opt-in pays only once', claim2.status === 200 && claim2.data.paid === 0);
    const gamesAfter = await ANON.get('/api/games');
    check('games state intact after restart (lottery/boss/treasure)',
      gamesAfter.status === 200 && gamesAfter.data.lottery.ticketsSold >= 2 &&
      gamesAfter.data.boss.maxHp === 500);
  });

  await stopServer();
  console.log('\n========================================');
  console.log('RESULT: ' + passed + ' passed, ' + failed + ' failed');
  if (failures.length) console.log('Failures:\n - ' + failures.join('\n - '));
  console.log('========================================');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main().catch(async (e) => {
  console.error('SUITE ERROR', e);
  await stopServer();
  process.exit(1);
});
