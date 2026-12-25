'use strict';
/*
 * Auto Patch Notes changelog.
 *
 * RELEASES is newest-first. On boot the server compares the newest entries
 * against db.meta.lastReleasePosted and the Vantahowl Bot posts every
 * unposted release into the 📰 Patch Notes channel (oldest first), then
 * records the newest version so restarts never repost.
 *
 * To ship patch notes with a build: add a new entry at the TOP of this
 * array with a fresh version string. That's it — the bot does the rest.
 */
const RELEASES = [
  {
    version: 'v1.14.0',
    date: '2026-12-25',
    notes: [
      '❄️ WINTER HOWL — eight new features, all auto-generated, zero manual uploads. The den runs itself through the cold.',
      '🎆 NEW YEAR COUNTDOWN + RESOLUTION WALL — count down to Jan 1 in your own timezone in the 🎆 New Year view and pin your pack resolution on the wall (+5🪙 first pin, edit anytime). After New Year the wall stays up as the year\'s archive while the countdown rolls to next Jan 1.',
      '🗺️ TREASURE MAP — the Daily Treasure Hunt chest now comes with a map. Clues unlock through the day: 🌲 region in the morning, 🧭 landmark at midday, 🗺️ exact spot by evening. Same chest, same prize, better hunt — follow the trail in the 🕹️ Arcade.',
      '🎤 COMPANION TALENT SHOWS — every adopted companion auto-enters a daily bot-run show: Moon Howl Solos, Costume Parades, Den Dance-Offs and more, rotating daily. Podium pays 15/10/5🪙 plus pet XP, results announced in The Lobby and posted in the Arcade. No entry fee, no sign-up — just own a companion.',
      '🔥 STREAM HYPE METER — during Game Night (Saturdays 8 PM CT + 4 hours) every post and chat feeds the pack hype meter (capped per wolf so nobody solos it). Milestones howl in The Lobby, and smashing the 100 goal pays every contributor +10🪙. Resets each Saturday.',
      '❄️ SNOWBALL FIGHTS — winter only (Dec–Feb): type /snowball @username in chat and let it fly. 70% hit chance, playful flavor, a bell for the victim, 20 throws a day, no coins — pure pack chaos. Off-season and Confession Den throws whisper back politely.',
      '📖 PACK YEARBOOK — a self-building yearbook page: top posts, top clips, top wolves, newest packmates and den stats, pulled from live den data every time you open it. Nobody uploads anything, ever.',
      '🍀 LUCKY HOWL HOURS — once a day, at a surprise time, a 60-minute bonus window opens and the bot howls it in The Lobby. Your first post or chat inside the window pays +10🪙, once per wolf per day. Miss it and it is gone until tomorrow.',
      '👑 FOUNDER MESSAGE OF THE DAY — BludHound420 auto-approved this one: every day the bot posts a founder message in The Lobby from his rotating pool, clearly labeled bot-posted, no approval tap needed. 36 messages, no repeats until they have all run.',
      '🏅 Eight new achievements: Resolution Wolf, Stage Pup, Talent Champion, Hype Wolf, Snowball Sniper, Blizzard Menace, Lucky Howl and Moon-Favored.',
    ],
  },
  {
    version: 'v1.13.0',
    date: '2026-12-24',
    notes: [
      '🐺 COMMUNITY — the pack gets closer: polls, confessions, shoutouts, clan houses, a real watch-party queue and a Founder\'s Den. Six features, all live.',
      '📊 WEEKLY PACK POLLS — every Monday the bot deals a fresh question (32 in the pool, no repeats until they have all run). Vote once in the sidebar card for +5🪙, watch the results bars move live, and get your vote in before the poll closes Sunday night.',
      '🎭 CONFESSION DEN — a new anonymous channel. Posts and chat show no name, ever — but the server keeps authorship for moderation, the Pack Guardian still scans for scams and floods, and mods can remove abuse. Text only, rate-limited, clearly labeled. Cussing still allowed, pack rules still apply.',
      '🌟 KUDOS WALL — kudos with words. Pin a shoutout for a packmate on the public wall; it spends one of your 3 weekly kudos, they get a bell, and the whole pack sees the love.',
      '🎬 WATCH PARTY QUEUE — queue YouTube videos, vote on what plays next, and vote to skip (3 wolves) or let the host roll the queue. Late joiners sync straight to where the pack is, party chat alongside.',
      '🏰 CLAN HOUSES — found or join a mini-pack: name, banner color and emoji, motto, roster on profiles, clan-only chat, and a clan leaderboard fed by coins, weekly points and quest claims. One house per wolf, 25 wolves per house.',
      '👑 FOUNDER\'S DEN — BludHound420\'s page: live status, Game Night Saturdays 8 PM CT in your timezone, Kick / YouTube / Instagram links, and the latest clips and posts pulled from the den automatically. No manual uploads, ever.',
      '🏅 Eight new achievements: Pack Voice, Poll Regular, Wall Flower, Wall of Fame, House Founder, House Wolf, Party Host and Queue Curator.',
    ],
  },
  {
    version: 'v1.12.0',
    date: '2026-12-24',
    notes: [
      '🤖 AUTOPILOT II — the den runs itself, round two. Six more self-running features, zero manual uploads, all with Console toggles.',
      '💬 QUOTE OF THE DAY — every day the bot drops a gaming quote or pack proverb in The Lobby. 64 in the pool, dealt in a fixed rotation so none repeats until the whole pack has run.',
      '🕹️ THIS DAY IN GAMING — a daily gaming-history note in 📰 Patch Notes for today\'s date (Doom shareware dropped Dec 10, 1993!). Quiet dates get a rotating gaming fact instead, and the bot says so.',
      '🌦️ WEATHER HOWL — a daily flavor forecast for the den\'s forest in 🌌 Starwatch, tied to the seasonal theme and the real moon phase. Flavor only, never real weather — the bot labels it every time.',
      '🧭 WELCOME QUESTS — fresh joins get a starter quest chain on the Den Feed: post an intro, say hi in chat, react, adopt a companion, spin the Howl Wheel. 50🪙 total, paid automatically step by step. Joined before today? Opt in from 🎯 Pack Quests — steps you already did count right away.',
      '🐺 WE MISS YOU, QUIETLY — wolves inactive 14+ days get one private bell nudge per absence (never email, never public, capped so it can never spam). Come back and earn 🌅 Back to the Den.',
      '⏳ AUTO COUNTDOWNS — the hero card now sets itself to the next Game Night (Saturdays 8 PM CT, shown in your timezone; a Founder-set date still overrides), and the sidebar board counts down the next Blood Moon, Weekly Quest reset, lottery draw and boss reset. Nobody sets dates by hand anymore.',
      '🏅 Three new achievements: 🧭 Trailhead, 🐺 First Trail and 🌅 Back to the Den.',
    ],
  },
  {
    version: 'v1.11.0',
    date: '2026-12-24',
    notes: [
      '🎟️ WEEKLY PACK LOTTERY — grab up to 5 tickets a week at 10🪙 each in the 🕹️ Arcade. The bot seeds the pot with 25🪙, ticket sales fill it, and the winner is drawn every Sunday — announced in The Lobby and paid on the spot.',
      '🎰 HOWL SLOTS — a three-reel slot machine in the Arcade: 🦴 🐾 🌙 🔥 🐺 👑. Stake 5–25🪙, any pair returns your stake, triples pay up to 50×, and three crowns is the jackpot. The paytable is right on the machine, daily caps keep it friendly.',
      '🎫 DAILY SCRATCH CARDS — one free card every day in the Arcade, three matching symbols win up to 150🪙. Want more? Extra Moon Scratch Cards are 10🪙 in the Pack Shop (max 5 scratches a day).',
      '🏁 PET RACING — your companions race the pack (and a few wild forest racers) on the Arcade track. Level and rarity make favorites, never certainties. Enter your companion, bet 5–25🪙 on any racer at shown odds, and watch the race run.',
      '🐉 WEEKLY BOSS BATTLE — a boss invades the den every week with 500 HP, and normal pack life damages it: posts, chat, duels and quest claims all land hits (capped per day, so it takes the whole pack). Slay it together and contributors split 300🪙 by damage dealt.',
      '🧰 DAILY TREASURE HUNT — every day the bot hides a coin chest somewhere in the den and drops a hint in The Lobby. First wolf to find and click the chest claims the coins. One chest, one winner, every day.',
      '🔨 AUCTION HOUSE — list your owned shop unlocks (glows, frames, banners, auras, the custom title) for auction, set a starting bid, and let the pack fight over it. Bids escrow coins, outbid wolves are refunded instantly, and the winner takes the item when the hammer falls.',
      '🏅 12 new achievements: Lucky Wolf, Triple Howl, Crown Jackpot, Scratch That, Golden Card, Fastest Paws, Track Smart, Boss Slayer, Heavy Hitter, Treasure Hunter, Going Going Gone and Pack Merchant.',
    ],
  },
  {
    version: 'v1.10.0',
    date: '2026-12-24',
    notes: [
      '🎨 THEMES — the den dresses for the season and so can you. Seasonal auto themes now have names and a special mode: ❄️ Winter Frost, 🔥 Ember Summer, 🍂 Blood Harvest, 🌸 Moonblossom Spring — and right now, 🎄 Christmas Blood Moon (Dec 20–26) with heavier snowfall over the pack. The active theme is named right in the hero.',
      '🖌️ MEMBER THEME PICKER — pick your own accent color (Blood Crimson, Void Violet, Winter Frost, Ember, Toxic, Den Gold, Moon Rose) and background vibe in your profile editor. Your picks save to your account and greet you on every visit; the Seasonal vibe keeps following the calendar.',
      '⚡ THREE NEW ANIMATED AVATAR FRAMES in the Pack Shop — 🧊 Frostbite (350🪙), ⚡ Lightning (500🪙) and 🌌 Galaxy (800🪙), all giftable and glowing everywhere your avatar appears.',
      '🖼️ PROFILE BANNERS — five wide banner designs in the Pack Shop (Blood Moon, Frost Forest, Ember Den, Toxic Mist, Galaxy Howl) that stretch across your profile card and quick-card. Equip one like a frame; unequip to show your uploaded banner again.',
      '🐾 CURSOR TRAILS — choose 🐾 Paw Prints, 🔥 Embers or Off in your profile editor. Fine pointers only, never on touch, and reduced-motion settings are always respected.',
      '🌅 DAY/NIGHT FOREST — the forest ambience now follows your real local time through dawn, day, dusk and night, layered under whichever seasonal theme is running. The ambience setting still controls it all.',
      '🏅 Three new achievements: 🎨 Den Decorator, 🖼️ Banner Bearer and 🎞️ Frame Collector.',
    ],
  },
  {
    version: 'v1.9.0',
    date: '2026-12-21',
    notes: [
      '🤖 AUTOPILOT — the den runs itself now. The Vantahowl Bot generates fresh content every day and week with nobody lifting a finger: Daily Trivia, the Howl of the Day, Pack Spotlight, the Monday Weekly Recap, join anniversaries and Clip of the Week crowning, all automatic.',
      '🧠 DAILY TRIVIA — every day a new question drops in 🎲 The Dice Den. First correct answer in chat wins 20🪙. No repeats until the whole bank has run.',
      '🐺 HOWL OF THE DAY — a daily gaming tip or forest fact in The Lobby, plus a 🌟 Pack Spotlight every week (everyone gets a turn), a 🗞️ Weekly Recap every Monday, and 🎂 anniversary howls on your join day each month.',
      '🔥 DAILY LOGIN STREAK — just showing up is the check-in, no button to press. Milestone bonuses pay themselves at 3, 7, 14 and 30 days. Track it in 🐺 The Pack.',
      '🏆 PACK LEADERBOARD — a whole new page: weekly points, coin hoards, quest claimers, arena champions, longest streaks and trivia scholars, all updated live.',
      '🦋 COMPANION EVOLUTION — companions evolve as they level: Cub → Young Hunter → Pack Runner → Moonbound → Alpha Spirit → Legend of the Forest. At level 10 your Hellpup becomes a Hellhound, your Wolf Pup an Alpha Wolf…',
      '🪙 COINFLIP + 🎱 8BALL IN CHAT — /coinflip heads 25 stakes Howl Coins (win pays 1.9×, daily caps keep it friendly), /8ball answers your burning questions. Coinflip also lives in the 🕹️ Arcade.',
      '🩸🌕 BLOOD MOON NIGHTS — when the real full moon rises, the bot announces it and Howl Wheel jackpot odds DOUBLE (2% → 4%) for the night.',
      '📸 CLIP OF THE WEEK — vote on clips in 🎬 Clips & Videos with the 📸 button; the most-voted clip crowns itself every Monday in 🏆 Hall of Fame and pays its creator 50🪙. No uploads, no hosting, fully automatic.',
      '🏅 10 new achievements: Three-Day Flame, Half-Moon Devotion, Evolution!, Alpha Spirit, Called It, Moon Gambler, Sharp Fang, Den Scholar, Clip of the Week and Blood Moon Spinner.',
    ],
  },
  {
    version: 'v1.8.0',
    date: '2026-12-14',
    notes: [
      '🛒 THE PACK SHOP IS OPEN — spend your Howl Coins at last! Find it in the sidebar: companion care, name glows, avatar frames, custom titles and pure chaos, 16 items on the shelves.',
      '🐾 TREAT YOUR COMPANION — Moon Treats (+10 XP, one a day so the arena stays honest), Cozy Blankets (😊 Happy for 48 hours), Second Wind cooldown resets, Name Tags for a fresh rename, and Ember/Starlight Auras that make your companion glow across the den.',
      '✨ FLEX YOUR NAME — Ember, Bloodmoon, Frost and Golden name glows, Thorn/Moonlit/Hellhound avatar frames, and a Custom Title of your own words beside your name everywhere.',
      '💥 HOWL BLAST — pay 75🪙 and the bot announces your pack-wide AWOOOOO in The Lobby. Moon Cookies for smaller joys. Everything in the shop can be gifted to a packmate, too!',
      '🏅 Two new achievements: 🛒 First Haul (buy your first item) and 💸 Big Spender (spend 1,000 Howl Coins). Earn coins from quests, the wheel and duels — then make it rain.',
    ],
  },
  {
    version: 'v1.7.0',
    date: '2026-12-14',
    notes: [
      '📜 THE WEEKLY QUEST IS HERE — every Monday a brand-new quest pins itself to the 📜 Quest Board, all on its own. No signup, no setup: the Vantahowl Bot posts it, the pack hunts it.',
      '🎯 One quest a week, always different — 24 quests in the rotation (posts, chat, kudos, companion care, duels, the Howl Wheel, Tavern logs, natural 20s and more), and none repeats until the whole board has run.',
      '🏆 Bigger prizes than the dailies: 75–200 Howl Coins plus rank points, one claim per wolf. Track your progress and claim in 🎯 Pack Quests — the quest also sits pinned at the top of the Quest Board itself.',
      '⏳ Quests reset Mondays at midnight UTC. Finish and claim before the board turns, or the trail goes cold!',
      '🏅 Two new achievements: 📜 Questbound (claim your first Weekly Quest) and 🗺️ Trailblazer of the Board (claim four).',
    ],
  },
  {
    version: 'v1.6.0',
    date: '2026-12-14',
    notes: [
      '🦌 THE FOREST IS ALIVE — deer now wander the tree line, rabbits hop through the clearing, and some nights a pair of wolves appears on the cliff to howl at the blood moon. Watch the background!',
      '🎲 FIVE NEW ROOMS — 🎲 The Dice Den (tabletop, D&D and character talk), 🏹 Loadouts & Builds (Warzone/MW4 classes), 🎬 Movie Night (watch-party picks), 🌌 Starwatch (moon phases and night-sky talk) and 🏋️ Grind & Gains (workouts and progress). 29 channels strong!',
      '🎡 THE HOWL WHEEL — the Daily Spin grew up: a real twelve-segment wheel in the Arcade, one free spin a day, with a rare 100🪙 jackpot segment. May the moon be kind.',
      '⚔️ COMPANION DUELS — pit your Pack Companion against a packmate\'s in 🐾 Pets! Stake 5–25 Howl Coins, level and rarity tilt the odds, winner takes the prize. 30-minute cooldown, 6 duels a day.',
      '🎲 DICE IN CHAT — type /roll in any channel (try /roll 2d6 or /roll 1d20+3) and the forest rolls for you, in front of the whole room.',
      '🏅 17 NEW ACHIEVEMENTS — Storyteller, Voice of the Forest, Arena Champion, Moonstruck and more. Check your badge case in your profile.',
      '🔴 The Founder can now put a stream title on the LIVE banner, so you know what BludHound420 is running before you tap in.',
    ],
  },
  {
    version: 'v1.5.1',
    date: '2026-12-11',
    notes: [
      '🏆 CLIP CONTEST LAST CALL — a banner now runs across the whole den: entries close tonight, Fri Dec 11 at 11:59 PM CT! Tap it to jump straight to Clips & Videos and drop your best clip',
      '👑 Most 🔥 takes the Champion Crown, crowned live tomorrow at Game Night (Sat Dec 12, 8 PM CT) — the banner takes itself down after crowning night',
    ],
  },
  {
    version: 'v1.5.0',
    date: '2026-12-09',
    notes: [
      '🔥 THE TAVERN HEARTH is lit — The Tavern now has a living fireplace the whole pack tends together',
      '🪵 Toss a Log to stoke the fire (+15%, one log per wolf every 30 minutes) — leave it untended and it fades all the way back to Cold Ashes',
      '🏰 Five stages to climb: Cold Ashes → Embers → Cozy Fire → Roaring Hearth → Blazing Feast Fire, with a warm amber glow settling over the room while you are there',
      '💬 Every log tossed is announced in Tavern chat — keep the fire roaring, pack!',
    ],
  },
  {
    version: 'v1.4.1',
    date: '2026-12-09',
    notes: [
      '🏆 FIVE NEW ROOMS just opened — the pack keeps growing!',
      '🏆 Hall of Fame · 👻 Horror Corner · 🌸 Anime Club · 🎵 The Jukebox · 🐉 The Mod Den — find them all in the channel list',
      '👑 First name on the Hall of Fame wall: whoever takes the Clip Contest crown this Saturday!',
    ],
  },
  {
    version: 'v1.4.0',
    date: '2026-12-09',
    notes: [
      '🎯 NEW: Pack Quests — daily missions are here! Find them under 🎯 Pack Quests in the menu',
      '📝 Post, chat, react, give kudos, care for your companion, just show up — six fresh missions every day, each paying Howl Coins + rank points',
      '👑 Finish the Pack Grinder: claim 5 daily missions in one week for a 100🪙 payout',
      '🌕 Missions reset at the moon roll (midnight UTC), same as the Daily Spin — claim before they refresh!',
    ],
  },
  {
    version: 'v1.3.0',
    date: '2026-12-07',
    notes: [
      '🏰 TWO NEW ROOMS — pull up a stool by the fire in 🏰 The Tavern, and post or claim your next run on the 📜 Quest Board',
      '✨ 18 NEW fantasy emotes — :wizard: :knight: :elf: :goblin: :fairy: :griffin: :spellbook: :crystalball: :scroll: :castle: :dragonegg: :rune: :bow: :waraxe: :key: :treasuremap: :lantern: :cloak: — 66 built-ins in the pack now',
      '🐾 Pack Companions refreshed — meet the 🍄 Toadstool Imp, 🐾 Dire Wolf and 🐶 Hellpup, new to the adoption pool',
      '🌲 The Chill Penguin, Turbo Hamster and Bamboo Panda have retired from the adoption pool — if you already have one, yours stays yours',
      '🔧 Fixed: changing your pack nickname in your profile works properly now — set any custom name, anytime. The profile Save button and the Enter key apply a typed name too, and if a name is ever refused you will see exactly why, right under the nickname controls.',
    ],
  },
  {
    version: 'v1.2.1',
    date: '2026-12-04',
    notes: [
      '🎨 18 NEW pack emotes — :unicorn: :phoenix: :dragon: :fox: :owl: :raven: :bat: :cat: :gem: :chest: :sword: :shield: :dice: :rocket: :ghost: :pizza: :coffee: :headset: — 48 built-ins in the pack now',
      '🏷️ Set your own exact pack nickname — type the name you want in your profile (no more reroll gambling)',
    ],
  },
  {
    version: 'v1.2.0',
    date: '2026-12-04',
    notes: [
      '🤖 Meet the Vantahowl Bot — it welcomes every new member with a DM and a shout in The Lobby',
      '🌅 The bot posts the Daily Pack Motto in The Lobby chat each morning',
      '🛡️ Pack Guardian got smarter: trusted links (YouTube, Kick, Twitch) no longer trip the spam wire',
      '🚫 Duplicate and cross-channel spam is now flagged for the mod queue',
      '💬 You now get a bell notification when someone comments on your post',
      '🔔 Notifications are clickable — tap one to jump straight to the post, DM, or mod queue',
      '🟢 The Members view shows how many of the pack are online right now',
      '✨ The Founder can gift a member a fresh pack nickname from the Console',
      '🎨 Nickname styles are here: 🌸 Pretty, ⚔️ Epic, or 🐺 Classic — pick yours at signup, or reroll anytime from your profile',
      '📰 Patch Notes are now automatic — the bot posts every update here the moment it ships',
      '🕗 Game Night and event times now show in YOUR timezone, so nobody misses the drop',
    ],
  },
];

module.exports = { RELEASES };
