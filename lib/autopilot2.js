'use strict';
/*
 * Autopilot II (v1.12.0) — the den runs itself, round two.
 *
 * Pure logic + content pools for the second wave of self-running
 * features; server.js owns persistence markers, bot posts, coin
 * movement and notifications (same split as lib/autopilot.js):
 *   14. Quote of the Day      — deterministic daily rotation, no
 *                               repeat until the whole pool has run
 *   15. This Day in Gaming    — curated month-day history dataset with
 *                               a rotating gaming-fact fallback
 *   16. Weather Howl          — daily FLAVOR forecast for the forest,
 *                               tied to season + moon (never real)
 *   17. Welcome quest chain   — starter quests for fresh joins
 *   18. Inactive member nudge — private bell-only, capped, spell-based
 *   19. Auto countdowns       — Game Night / Blood Moon / quest reset /
 *                               lottery draw / boss reset, computed
 */
const autopilot = require('./autopilot');
const weeklyQuest = require('./weekly-quest');
const gamesLib = require('./games');
const themesLib = require('./themes');

const DAY_MS = 864e5;
function epochDay(ts) { return Math.floor((ts || Date.now()) / DAY_MS); }
/* Deterministic rotation: a fixed shuffled dealing order indexed by
 * the epoch day. Same date -> same pick on every restart, and no item
 * repeats until the whole pool has run (then the cycle deals again). */
function rotationPick(pool, rotation, ts) {
  const n = pool.length;
  const idx = rotation[((epochDay(ts) % n) + n) % n];
  return { item: pool[idx], index: idx, poolSize: n };
}
function shuffledOrder(n, seed) {
  const order = Array.from({ length: n }, (_, i) => i);
  let s = seed >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/* ---------------- 14. Quote of the Day ----------------
 * 64 gaming lines + pack proverbs. Famous lines keep their source;
 * originals are credited to the pack so nobody is misquoted. */
const QUOTES = [
  { text: "It's dangerous to go alone! Take this.", author: 'The Legend of Zelda' },
  { text: 'The cake is a lie.', author: 'Portal' },
  { text: 'War. War never changes.', author: 'Fallout' },
  { text: 'Stay awhile and listen.', author: 'Diablo II' },
  { text: 'Do a barrel roll!', author: 'Star Fox 64' },
  { text: 'It\'s-a me, Mario!', author: 'Super Mario 64' },
  { text: 'Finish him!', author: 'Mortal Kombat' },
  { text: 'Hadouken!', author: 'Street Fighter II' },
  { text: 'Wake up, Mr. Freeman. Wake up and smell the ashes.', author: 'Half-Life 2' },
  { text: 'A man chooses, a slave obeys.', author: 'BioShock' },
  { text: 'Would you kindly…', author: 'BioShock' },
  { text: 'The right man in the wrong place can make all the difference in the world.', author: 'Half-Life 2' },
  { text: 'I used to be an adventurer like you. Then I took an arrow in the knee.', author: 'Skyrim' },
  { text: 'Fus Ro Dah!', author: 'Skyrim' },
  { text: 'Praise the sun!', author: 'Dark Souls' },
  { text: 'You died.', author: 'Dark Souls' },
  { text: 'Hesitation is defeat.', author: 'Sekiro' },
  { text: 'Get over here!', author: 'Mortal Kombat' },
  { text: 'Snake? Snake?! SNAAKE!', author: 'Metal Gear Solid' },
  { text: 'Kept you waiting, huh?', author: 'Metal Gear Solid V' },
  { text: 'Thank you Mario! But our princess is in another castle!', author: 'Super Mario Bros.' },
  { text: 'All your base are belong to us.', author: 'Zero Wing' },
  { text: 'A winner is you!', author: 'Pro Wrestling (NES)' },
  { text: 'You have died of dysentery.', author: 'The Oregon Trail' },
  { text: 'Objection!', author: 'Phoenix Wright: Ace Attorney' },
  { text: 'The enrichment center regrets to inform you that this next test is impossible.', author: 'Portal' },
  { text: 'Science isn\'t about why. It\'s about why not!', author: 'Portal 2' },
  { text: 'I am error.', author: 'Zelda II: The Adventure of Link' },
  { text: 'Gotta catch \'em all!', author: 'Pokémon' },
  { text: 'Hey! Listen!', author: 'The Legend of Zelda: Ocarina of Time' },
  { text: 'It\'s super effective!', author: 'Pokémon' },
  { text: 'A wild Pokémon appeared!', author: 'Pokémon' },
  { text: 'You must construct additional pylons.', author: 'StarCraft' },
  { text: 'Nuclear launch detected.', author: 'StarCraft' },
  { text: 'For the Horde!', author: 'World of Warcraft' },
  { text: 'Leeroy Jenkins!', author: 'World of Warcraft (the legend)' },
  { text: 'The numbers, Mason. What do they mean?', author: 'Call of Duty: Black Ops' },
  { text: 'Press F to pay respects.', author: 'Call of Duty: Advanced Warfare' },
  { text: 'Victory is ours!', author: 'pack proverb' },
  { text: 'A lone wolf survives. A pack thrives.', author: 'pack proverb' },
  { text: 'Howl first, ask questions under the moon.', author: 'pack proverb' },
  { text: 'The forest rewards the wolf who shows up.', author: 'pack proverb' },
  { text: 'Every boss was once a loading screen you refused to quit on.', author: 'pack proverb' },
  { text: 'Respawn is just the moon giving you another night.', author: 'pack proverb' },
  { text: 'Grind in silence. Let the level-up howl for you.', author: 'pack proverb' },
  { text: 'A checkpoint is a promise: you were here, and it mattered.', author: 'pack proverb' },
  { text: 'The pack that queues together, wins together.', author: 'pack proverb' },
  { text: 'Lag is temporary. The howl is forever.', author: 'pack proverb' },
  { text: 'Trust the callout, cover the flank, share the loot.', author: 'pack proverb' },
  { text: 'New moon, new run. Same pack.', author: 'pack proverb' },
  { text: 'Wolves don\'t fear the dark. They scheduled Game Night in it.', author: 'pack proverb' },
  { text: 'One more run is a lifestyle, not a lie. Mostly.', author: 'pack proverb' },
  { text: 'Your companion believes in you. Feed it accordingly.', author: 'pack proverb' },
  { text: 'The best build is the one your pack can play around.', author: 'pack proverb' },
  { text: 'Clutch is just calm wearing fangs.', author: 'pack proverb' },
  { text: 'Save often. Howl louder.', author: 'pack proverb' },
  { text: 'Every legend started as a level-one pup with a stick.', author: 'pack proverb' },
  { text: 'The moon doesn\'t rush, and neither does a good hunt.', author: 'pack proverb' },
  { text: 'Bring snacks. The dungeon provides the rest.', author: 'pack proverb' },
  { text: 'GG is a handshake with claws.', author: 'pack proverb' },
  { text: 'If the trail goes cold, the pack makes a new one.', author: 'pack proverb' },
  { text: 'Blood moon rising means jackpot odds and zero excuses.', author: 'pack proverb' },
  { text: 'Sit by the hearth, toss a log, tell the run like it was epic. It was.', author: 'pack proverb' },
  { text: 'One pack. One howl. No wolf left in the lobby.', author: 'pack proverb' },
];
const QUOTE_ROTATION = shuffledOrder(QUOTES.length, 0xB100D);
function quoteForDay(ts) {
  const { item, index, poolSize } = rotationPick(QUOTES, QUOTE_ROTATION, ts);
  return { text: item.text, author: item.author, index, poolSize };
}
function formatQuote(q) {
  return '💬 QUOTE OF THE DAY — “' + q.text + '” — ' + q.author +
    '\nA fresh one drops tomorrow. No repeats until the whole pack of quotes has run. 🐺';
}

/* ---------------- 15. This Day in Gaming ----------------
 * Curated month-day dataset (UTC). Decent coverage across the year;
 * days without an exact entry fall back to a rotating gaming fact so
 * the bot never has an empty day — and says so honestly. */
const GAMING_HISTORY = {
  '01-11': 'In 2005, Resident Evil 4 launched on GameCube in North America and reinvented survival horror.',
  '01-21': 'In 1999, Super Smash Bros. debuted in Japan on Nintendo 64 — a fighting game where the ring-out is the KO.',
  '01-31': 'In 1997, Final Fantasy VII launched in Japan on PlayStation, taking JRPGs fully 3D.',
  '02-21': 'In 1993, Star Fox launched in Japan for SNES, showing off the Super FX chip\'s polygons.',
  '02-27': 'In 1996, Pokémon Red and Green launched in Japan on Game Boy. The catching has not stopped since.',
  '03-03': 'In 2017, the Nintendo Switch launched worldwide alongside The Legend of Zelda: Breath of the Wild.',
  '03-11': 'In 1995, Chrono Trigger launched in Japan on SNES — time travel, multiple endings, all killer.',
  '03-22': 'In 1996, Resident Evil launched in Japan on PlayStation and defined survival horror.',
  '03-24': 'In 2015, Bloodborne launched on PS4. Fear the old blood, hunter.',
  '03-28': 'In 2002, Kingdom Hearts launched in Japan on PS2 — Disney meets Final Fantasy, somehow it worked.',
  '03-31': 'In 1998, StarCraft launched in North America. You must construct additional pylons.',
  '04-19': 'In 2011, Portal 2 launched. Science isn\'t about why — it\'s about why not.',
  '04-21': 'In 1989, the Game Boy launched in Japan. Four shades of green changed everything.',
  '04-27': 'In 1992, Kirby\'s Dream Land launched in Japan; in 2000, Zelda: Majora\'s Mask did the same. Pink puff, falling moon.',
  '04-29': 'In 2008, Grand Theft Auto IV launched, taking Liberty City into the HD era.',
  '05-17': 'In 2009, Minecraft\'s first public version was released. Blocks were never the same.',
  '05-19': 'In 2015, The Witcher 3: Wild Hunt launched. Toss a coin to your witcher.',
  '05-22': 'In 1980, Pac-Man hit arcades in Japan. Wakka wakka forever.',
  '05-27': 'In 1986, Dragon Quest launched in Japan on Famicom, founding the JRPG template.',
  '06-06': 'In 1984, Tetris was created in the Soviet Union. Four lines at once is still the dream.',
  '06-23': 'In 1991, Sonic the Hedgehog sped onto Genesis in North America; in 1996 the Nintendo 64 launched in Japan the same day.',
  '07-07': 'In 2000, Final Fantasy IX launched in Japan on PlayStation — a love letter to the classic era.',
  '07-09': 'In 1981, Donkey Kong hit arcades in Japan, introducing a certain plumber named Jumpman.',
  '07-15': 'In 1983, Nintendo launched the Famicom in Japan — the machine that would become the NES.',
  '07-19': 'In 2001, Final Fantasy X launched in Japan on PS2, the series\' first fully voiced entry.',
  '07-27': 'In 2010, StarCraft II: Wings of Liberty launched. Hell, it\'s about time.',
  '08-06': 'In 1986, Metroid launched in Japan on the Famicom Disk System. Samus was a woman?!',
  '08-27': 'In 1994, Mother 2 (EarthBound) launched in Japan on Super Famicom. Fuzzy pickles.',
  '09-09': 'In 1995 the PlayStation launched in North America; in 1999 the Dreamcast did too. 9/9/99, never forget.',
  '09-12': 'In 2003, Steam launched. Backlogs have been growing ever since.',
  '09-13': 'In 1985, Super Mario Bros. launched in Japan on Famicom. It\'s-a history.',
  '09-14': 'In 2001, the GameCube launched in Japan — the little cube that could.',
  '09-15': 'In 2015, Undertale launched. Stay determined.',
  '09-17': 'In 2013, Grand Theft Auto V launched and broke sales records on day one.',
  '09-23': 'In 1889, Nintendo was founded in Kyoto — making playing cards, 96 years before Mario.',
  '09-25': 'In 2007, Halo 3 launched on Xbox 360. Finish the fight.',
  '09-28': 'In 1998, Pokémon Red and Blue launched in North America. Gotta catch \'em all, stateside edition.',
  '09-29': 'In 1996, the Nintendo 64 launched in North America. Four controller ports, endless GoldenEye.',
  '10-18': 'In 1985, the NES launched in New York City, reviving home gaming in North America.',
  '10-26': 'In 2004, GTA: San Andreas launched; in 2018, Red Dead Redemption 2 rode in on the same day.',
  '10-28': 'In 2008, Fallout 3 launched. War. War never changes.',
  '10-29': 'In 1988, Sega\'s Mega Drive launched in Japan — the Genesis of a console war.',
  '11-10': 'In 2015, Fallout 4 launched. Another settlement needs your help.',
  '11-11': 'In 2011, Skyrim launched on 11/11/11. Fus Ro Dah!',
  '11-15': 'In 2001, the original Xbox launched in North America with Halo; in 2013 the PS4 launched the same day.',
  '11-16': 'In 2004, Half-Life 2 launched. Rise and shine, Mr. Freeman.',
  '11-18': 'In 2001, the GameCube launched in North America; in 2011, Minecraft hit its full 1.0 release.',
  '11-19': 'In 1998, Half-Life launched; in 2006 the Wii launched in North America and got everyone bowling.',
  '11-21': 'In 1998, Zelda: Ocarina of Time launched in Japan; in 1999, Pokémon Gold and Silver did too.',
  '11-22': 'In 1994, the Sega Saturn launched in Japan; in 2005 the Xbox 360 launched in North America.',
  '11-23': 'In 2004, World of Warcraft launched. For the Horde — and the Alliance, fine.',
  '12-02': 'In 2006, the Wii launched in Japan. Wii would like to play.',
  '12-03': 'In 1994, the PlayStation launched in Japan. The new challenger had arrived.',
  '12-10': 'In 1993, Doom shareware was released. Rip and tear, until it is done.',
  '12-18': 'In 1987, the first Final Fantasy launched in Japan on Famicom — it was supposed to be the last.',
  '12-31': 'In 1996, Diablo launched. Stay awhile and listen.',
};
const GAMING_FACTS = [
  'The first video game Easter egg was hidden in Adventure (Atari 2600, 1980) — a secret room with the programmer\'s name.',
  'Pac-Man\'s ghosts each have their own AI personality: Blinky chases, Pinky ambushes, Inky flanks, Clyde wanders.',
  'The Game Boy\'s green screen was a feature, not a bug: cheap, readable, and sipped batteries for 30+ hours.',
  'Tetris has been ported to more platforms than any other game — over 200, including calculators and oscilloscopes.',
  'Mario\'s mustache exists because pixels were scarce: it separated his nose from his mouth on the sprite.',
  'The Konami Code (↑↑↓↓←→←→BA) debuted in Gradius (1986) because a developer found the game too hard to test.',
  'Minecraft\'s Creeper was a coding accident — a pig model with its dimensions swapped.',
  'The first gaming console, the Magnavox Odyssey (1972), used plastic overlays stuck to the TV screen.',
  'Sonic was designed to be fast partly to show off the Genesis processor\'s speed advantage.',
  'In Space Invaders, the aliens speed up as you shoot them — an accidental difficulty curve from hardware limits.',
  'The Legend of Zelda\'s gold cartridge was a flex: Nintendo wanted it to look like treasure on the shelf.',
  'Pokémon was inspired by creator Satoshi Tajiri\'s childhood hobby of collecting insects.',
  'The Wii Remote\'s codename during development was "Revolution" — the console\'s original name too.',
  'Doom (1993) ran on so much hardware that "can it run Doom?" became a sport. Yes, even a fridge.',
  'The PlayStation was born from a failed Nintendo–Sony partnership on a CD add-on for the SNES.',
  'Lara Croft was nearly Laura Cruz, and Tomb Raider\'s hero was almost male before the design flipped.',
  'The first DLC-ish expansion? Atari sold extra levels on cassette tapes in the early 80s.',
  'GoldenEye 007\'s multiplayer was added late in development — and became the reason everyone remembers it.',
  'The Xbox got its name from "DirectX Box", the pitch name for Microsoft\'s DirectX-powered console.',
  'World of Warcraft once had an in-game plague (Corrupted Blood, 2005) that epidemiologists studied.',
  'In Portal, the cake recipe is real — it\'s a Black Forest cake, if you can read the core\'s code.',
  'The Nintendo 64 controller\'s three prongs were for three grip styles. Nobody used all three.',
  'Half-Life\'s G-Man was modeled to be just unsettling enough that players still argue about him decades later.',
  'The Dreamcast was the first console with a built-in modem for online play out of the box.',
  'StarCraft is a national pastime in South Korea, with televised pro leagues since the early 2000s.',
  'The first speedrun-friendly glitch culture grew out of Metroid\'s sequence breaks and secret worlds.',
  'Animal Crossing\'s villagers originally spoke "Animalese" — sped-up, pitched speech synthesis.',
  'The Elder Scrolls: Arena (1994) generated a game world roughly the size of Great Britain.',
  'In The Sims, the in-game language Simlish was improvised by voice actors to sound like conversation.',
  'The original arcade Donkey Kong\'s hero was a carpenter named Jumpman before he became a plumber.',
  'Final Fantasy got its name because it was Square\'s last-ditch effort — the "final" fantasy if it flopped.',
  'The GameCube\'s handle was real: Nintendo expected people to carry it to friends\' houses. They did.',
  'In Halo, the Warthog run at the end of Combat Evolved was added because a planned level was cut.',
  'The first PlayStation memory card held 128KB — about 15 saves, and every one felt precious.',
  'Kirby was a placeholder sprite (a round blob) that the team loved too much to replace.',
  'The arcade version of Street Fighter II invented the combo by accident — players found the bug and made it art.',
];
const FACT_ROTATION = shuffledOrder(GAMING_FACTS.length, 0xFACE);
function monthDay(ts) {
  const d = new Date(ts || Date.now());
  return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(d.getUTCDate()).padStart(2, '0');
}
/** Today's gaming-history note; exact-date entry or rotating fact. */
function gamingHistoryForDay(ts) {
  const md = monthDay(ts);
  if (GAMING_HISTORY[md]) return { exact: true, monthDay: md, text: GAMING_HISTORY[md] };
  const { item, index, poolSize } = rotationPick(GAMING_FACTS, FACT_ROTATION, ts);
  return { exact: false, monthDay: md, text: item, index, poolSize };
}
function formatGamingHistory(h) {
  return h.exact
    ? '🕹️ THIS DAY IN GAMING — ' + h.text + '\nDrop your memories of it in chat, pack. 🐺'
    : '🕹️ GAMING HISTORY — no big anniversary on today\'s date, so here\'s a pack fact instead: ' +
      h.text + ' 🐺';
}

/* ---------------- 16. Weather Howl ----------------
 * A daily FLAVOR forecast for the forest around the den, generated
 * from templates tied to the seasonal theme + real moon phase. It is
 * explicitly not a real weather claim — the disclaimer rides along
 * in every post. Deterministic per date, like the quote. */
const WEATHER_BY_SEASON = {
  winter: {
    conditions: ['❄️ soft snowfall over the pines', '🧊 frostbite-crisp and clear', '🌨️ heavy snow, den-cozy conditions',
      '💨 biting wind off the cliffs', '🌫️ freezing fog in the low trees', '☃️ deep-snow quiet, tracks everywhere'],
    advice: ['Perfect night to stay in and grind.', 'Hot cocoa + ranked. Trust the forecast.',
      'Your companion requests the Cozy Blanket from the Pack Shop.', 'Snowball fights in chat, no aiming at the bot.'],
  },
  spring: {
    conditions: ['🌸 blossom drift on a warm breeze', '🌦️ passing showers, rainbow odds high', '🌱 fresh-green and mild',
      '⛈️ distant thunder, dramatic skies', '🌤️ clearing skies after morning mist', '🦋 pollen sparkle in the sunbeams'],
    advice: ['Touch grass between matches — the forest insists.', 'New season, new build. Experiment boldly.',
      'Window open, headset on. Peak spring setup.', 'Rainy-day queue energy: cozy and dangerous.'],
  },
  summer: {
    conditions: ['🔥 ember-hot and still', '☀️ blazing sun over the clearing', '🌩️ heat lightning on the horizon',
      '💨 warm wind through the canopy', '🌡️ swampy and slow', '🌅 long golden evening, fireflies pending'],
    advice: ['Hydrate like it\'s a ranked match.', 'Fan on max, settings on ultra.',
      'Ice-cold drink is a +10 to focus. Science-ish.', 'Night queue recommended: cooler temps, hotter plays.'],
  },
  autumn: {
    conditions: ['🍂 crimson leaves tumbling', '🌫️ thick fog between the trunks', '🌧️ cold rain on the den roof',
      '🍁 crisp air, harvest-moon vibes', '💨 leaf-storm gusts', '🎃 spooky-season chill'],
    advice: ['Horror Corner weather. Queue something scary.', 'Blanket fort + story game. Elite combo.',
      'The Tavern Hearth is calling your name.', 'Foggy forest, clear comms. Ping everything.'],
  },
};
function hashDay(ts, salt) {
  let h = (epochDay(ts) ^ (salt || 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
/** Flavor forecast for a timestamp (season from the UTC date). */
function weatherHowl(ts) {
  const t = ts || Date.now();
  const d = new Date(t);
  /* seasonalTheme reads local components; feed it a UTC-shifted date
   * so the server (UTC) and the tests always agree. */
  const theme = themesLib.seasonalTheme(
    new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const bank = WEATHER_BY_SEASON[theme.season] || WEATHER_BY_SEASON.winter;
  const condition = bank.conditions[hashDay(t, 0xA11CE) % bank.conditions.length];
  const advice = bank.advice[hashDay(t, 0xB0B) % bank.advice.length];
  const moon = autopilot.moonState(t);
  /* Flavor "temperature": seasonal base ± hash wobble, in °F, clearly
   * part of the fiction. */
  const base = { winter: 28, spring: 58, summer: 84, autumn: 52 }[theme.season] || 55;
  const tempF = base + (hashDay(t, 0x7E57) % 17) - 8;
  return {
    theme: theme.name, themeIcon: theme.icon, season: theme.season,
    condition, advice, tempF,
    moonName: moon.name, bloodMoon: moon.bloodMoon,
  };
}
function formatWeather(w) {
  return '🌦️ WEATHER HOWL — today\'s forest flavor forecast (' + w.themeIcon + ' ' + w.theme + '):\n' +
    w.condition + ', around ' + w.tempF + '°F in the clearing. ' +
    (w.bloodMoon
      ? '🩸🌕 BLOOD MOON overhead tonight — jackpot odds doubled, howl accordingly!'
      : 'Moon tonight: ' + w.moonName + '.') +
    '\n' + w.advice +
    '\n(Flavor forecast for the den\'s forest — not real weather, check your local sky before dressing.) 🐺';
}

/* ---------------- 17. Welcome quest chain ----------------
 * Starter quests for fresh joins. Enrolled automatically at signup
 * (joins after this shipped); existing members are never spammed —
 * they can opt in from the Pack Quests card. Each step pays once,
 * modest one-time coins, plus a completion bonus. */
const WELCOME_STEPS = [
  { id: 'intro', icon: '👋', metric: 'posts', coins: 5,
    label: 'Post an intro', desc: 'Make your first post — say hi in The Lobby or drop a clip.' },
  { id: 'chat', icon: '💬', metric: 'chats', coins: 5,
    label: 'Say hi in chat', desc: 'Send a chat message in any channel.' },
  { id: 'react', icon: '🔥', metric: 'reactions', coins: 5,
    label: 'React to a post', desc: 'Drop a 🔥 (or any reaction) on a packmate\'s post.' },
  { id: 'adopt', icon: '🐾', metric: 'adopt', coins: 10,
    label: 'Adopt a companion', desc: 'Pick a Pack Companion in 🐾 Pets.' },
  { id: 'spin', icon: '🎡', metric: 'wheelSpins', coins: 10,
    label: 'Spin the Howl Wheel', desc: 'Take your free daily spin in the 🕹️ Arcade.' },
];
const WELCOME_BONUS = 15;
const WELCOME_TOTAL = WELCOME_STEPS.reduce((a, s) => a + s.coins, 0) + WELCOME_BONUS;

function newWelcomeChain(ts) {
  return { startedAt: ts || Date.now(), done: {}, completedAt: null, bonusPaid: false };
}
function ensureWelcomeChain(user) {
  if (!user.welcomeChain || typeof user.welcomeChain !== 'object' ||
      Array.isArray(user.welcomeChain)) return null;
  const c = user.welcomeChain;
  if (!c.done || typeof c.done !== 'object' || Array.isArray(c.done)) c.done = {};
  if (typeof c.startedAt !== 'number') c.startedAt = Date.now();
  if (typeof c.bonusPaid !== 'boolean') c.bonusPaid = false;
  if (c.completedAt !== null && typeof c.completedAt !== 'number') c.completedAt = null;
  return c;
}
/**
 * Mark the step for a metric done. Pure state transition: returns
 * { step, coins, completed, bonus } for what newly finished (coins
 * the server should pay), or null when nothing changed. A step pays
 * exactly once — repeats and replays return null.
 */
function applyWelcomeMetric(user, metric, ts) {
  const chain = ensureWelcomeChain(user);
  if (!chain || chain.completedAt) return null;
  const step = WELCOME_STEPS.find((s) => s.metric === metric);
  if (!step || chain.done[step.id]) return null;
  chain.done[step.id] = ts || Date.now();
  const completed = WELCOME_STEPS.every((s) => chain.done[s.id]);
  let bonus = 0;
  if (completed) {
    chain.completedAt = ts || Date.now();
    if (!chain.bonusPaid) { chain.bonusPaid = true; bonus = WELCOME_BONUS; }
  }
  return { step, coins: step.coins, completed, bonus };
}
/** Steps an existing member has already done, from lifetime stats. */
function welcomeMetricsAlreadyDone(user) {
  const s = user.stats || {};
  const done = [];
  if ((s.posts || 0) >= 1) done.push('posts');
  if ((s.chats || 0) >= 1) done.push('chats');
  if ((s.reactionsGiven || 0) >= 1) done.push('reactions');
  if (user.pet) done.push('adopt');
  if (user.lastSpinDate) done.push('wheelSpins');
  return done;
}
/** Public payload for the signed-in member (null when not enrolled). */
function serializeWelcomeChain(user) {
  const chain = user ? ensureWelcomeChain(user) : null;
  const steps = WELCOME_STEPS.map((s) => ({
    id: s.id, icon: s.icon, label: s.label, desc: s.desc, coins: s.coins,
    done: !!(chain && chain.done[s.id]),
  }));
  return {
    enrolled: !!chain,
    steps,
    doneCount: steps.filter((s) => s.done).length,
    totalSteps: steps.length,
    bonus: WELCOME_BONUS,
    totalCoins: WELCOME_TOTAL,
    completed: !!(chain && chain.completedAt),
    completedAt: chain ? chain.completedAt : null,
  };
}

/* ---------------- 18. Inactive member nudge ----------------
 * Members inactive 14+ days get ONE private bell notification per
 * inactivity spell (a spell = one lastActiveAt value), capped to at
 * most one nudge per 30 days no matter what. Bell only — no email,
 * nothing public. The spell marker advances even when the Console
 * toggle is off (house rule), so re-enabling never dumps a backlog. */
const INACTIVE_AFTER_MS = 14 * DAY_MS;
const NUDGE_MIN_GAP_MS = 30 * DAY_MS;
/**
 * Decide a nudge for one member. Mutates user.inactiveNudge markers
 * when a spell is consumed; returns true when a bell should be sent.
 * `enabled` false still consumes the spell silently.
 */
function inactiveNudgeDue(user, ts, enabled) {
  const now = ts || Date.now();
  if (!user || user.banned || user.role === 'bot' || user.role === 'founder') return false;
  const lastActive = typeof user.lastActiveAt === 'number' && user.lastActiveAt > 0
    ? user.lastActiveAt : (user.createdAt || 0);
  if (!lastActive || now - lastActive < INACTIVE_AFTER_MS) return false;
  if (!user.inactiveNudge || typeof user.inactiveNudge !== 'object') {
    user.inactiveNudge = { spell: 0, lastNudgedAt: 0 };
  }
  const n = user.inactiveNudge;
  if (n.spell === lastActive) return false; // this spell already handled
  n.spell = lastActive; // consume the spell either way (house rule)
  if (!enabled) return false;
  if (n.lastNudgedAt && now - n.lastNudgedAt < NUDGE_MIN_GAP_MS) return false;
  n.lastNudgedAt = now;
  return true;
}
const NUDGE_TEXT = '🐺 The pack misses you! Game Night is Saturdays 8 PM CT, the Weekly Quest ' +
  'resets Monday, and your companion is keeping your spot warm. Come howl with us. 🌕';

/* ---------------- 19. Auto event countdowns ----------------
 * Countdowns that set themselves — no Founder Console date-setting.
 * Audit note: the sidebar already auto-counted Game Night client-side
 * and the hero card only showed a founder-set date; this module is
 * now the shared source of truth. The hero shows the next Game Night
 * (a founder-set future date still overrides), the sidebar board
 * lists every auto countdown. All times are absolute instants; the
 * client renders them viewer-local. */

/** Offset (ms) of a timezone at an instant, via Intl. */
function tzOffsetMs(timeZone, ts) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ts));
  const p = {};
  for (const part of parts) p[part.type] = part.value;
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}
/**
 * Next Game Night: Saturdays 20:00 America/Chicago. During the first
 * 3 hours after start it reports onNow (mirrors the old client rule).
 */
function nextGameNight(ts) {
  const now = ts || Date.now();
  const tz = 'America/Chicago';
  const offset = tzOffsetMs(tz, now);
  const ct = new Date(now + offset); // Chicago wall clock, read as UTC
  const target = Date.UTC(ct.getUTCFullYear(), ct.getUTCMonth(), ct.getUTCDate(), 20, 0, 0, 0);
  let add = (6 - ct.getUTCDay() + 7) % 7; // days until Saturday
  let at = target + add * DAY_MS - offset;
  if (add === 0 && now >= at) {
    if (now - at < 3 * 3600 * 1000) return { at, onNow: true };
    at += 7 * DAY_MS;
    /* Re-derive the offset at the new instant (DST edges). */
    at = target + 7 * DAY_MS - tzOffsetMs(tz, at);
  } else if (add > 0) {
    at = target + add * DAY_MS - tzOffsetMs(tz, at);
  }
  return { at, onNow: false };
}
/** Next Blood Moon window start (or its end while one is up). */
function nextBloodMoon(ts) {
  const now = ts || Date.now();
  const phase = autopilot.moonPhase(now);
  const win = autopilot.BLOOD_MOON_WINDOW;
  if (Math.abs(phase - 0.5) <= win) {
    const untilEnd = (0.5 + win - phase) * autopilot.SYNODIC * DAY_MS;
    return { at: Math.round(now + untilEnd), onNow: true };
  }
  let untilStart = (0.5 - win - phase + 1) % 1;
  return { at: Math.round(now + untilStart * autopilot.SYNODIC * DAY_MS), onNow: false };
}
/**
 * The full auto-countdown board. opts may carry the live lottery
 * round's drawAt so the board always agrees with the actual round.
 */
function countdowns(ts, opts) {
  const now = ts || Date.now();
  const o = opts || {};
  const gn = nextGameNight(now);
  const blood = nextBloodMoon(now);
  const weekEnd = weeklyQuest.weekStart(now) + weeklyQuest.WEEK_MS;
  let lotteryAt = typeof o.lotteryDrawAt === 'number' && o.lotteryDrawAt > now
    ? o.lotteryDrawAt : gamesLib.lotteryDrawAt(now);
  if (lotteryAt <= now) lotteryAt += 7 * DAY_MS;
  return [
    { id: 'game-night', icon: '🎮', label: 'Game Night (Sat 8 PM CT)', at: gn.at, onNow: gn.onNow },
    { id: 'blood-moon', icon: '🩸', label: blood.onNow ? 'Blood Moon ends' : 'Next Blood Moon',
      at: blood.at, onNow: blood.onNow },
    { id: 'weekly-quest', icon: '📜', label: 'Weekly Quest reset', at: weekEnd, onNow: false },
    { id: 'lottery', icon: '🎟️', label: 'Lottery draw', at: lotteryAt, onNow: false },
    { id: 'boss', icon: '🐉', label: 'Boss reset', at: weekEnd, onNow: false },
  ];
}

module.exports = {
  QUOTES, quoteForDay, formatQuote,
  GAMING_HISTORY, GAMING_FACTS, gamingHistoryForDay, formatGamingHistory,
  WEATHER_BY_SEASON, weatherHowl, formatWeather,
  WELCOME_STEPS, WELCOME_BONUS, WELCOME_TOTAL,
  newWelcomeChain, ensureWelcomeChain, applyWelcomeMetric,
  welcomeMetricsAlreadyDone, serializeWelcomeChain,
  INACTIVE_AFTER_MS, NUDGE_MIN_GAP_MS, inactiveNudgeDue, NUDGE_TEXT,
  nextGameNight, nextBloodMoon, countdowns,
};
