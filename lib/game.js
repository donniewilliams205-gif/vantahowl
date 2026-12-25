'use strict';
/*
 * Vantahowl togetherness economy: Howl Coins, gifts, pack ranks,
 * weekly quests, achievement badges, arcade.
 * All coin movement goes through awardCoins() so the ledger always balances.
 */
const crypto = require('crypto');
const { uid } = require('./store');
const { dayKey, weekKey } = require('./util');
const petsLib = require('./pets');
const themesLib = require('./themes');

const DAILY_EARN_CAP = 50;

const GIFTS = [
  { emoji: '🎁', name: 'Gift Box', price: 10 },
  { emoji: '🌹', name: 'Rose', price: 5 },
  { emoji: '🍕', name: 'Pizza', price: 15 },
  { emoji: '🌿', name: 'Herb', price: 20 },
  { emoji: '🐺', name: 'Wolf Spirit', price: 25 },
  { emoji: '👑', name: 'Crown', price: 50 },
];

const QUEST_POOL = [
  { id: 'howler', icon: '🐺', label: 'Howl it out — make 3 posts', metric: 'posts', target: 3, reward: 20 },
  { id: 'chatter', icon: '💬', label: 'Chatterbox — send 15 chat messages', metric: 'chats', target: 15, reward: 15 },
  { id: 'social', icon: '🤝', label: 'Pack social — leave 5 comments', metric: 'comments', target: 5, reward: 15 },
  { id: 'giver', icon: '🎁', label: 'Generous heart — send 2 gifts', metric: 'giftsSent', target: 2, reward: 20 },
  { id: 'voice', icon: '🗳️', label: 'Have your say — vote in 2 polls', metric: 'pollVotes', target: 2, reward: 10 },
  { id: 'vibes', icon: '🌙', label: 'Vibe keeper — check in on 2 days', metric: 'checkins', target: 2, reward: 15 },
];

/** The 3 quests active for a given week — deterministic rotation. */
function activeQuests(ts) {
  const key = weekKey(ts);
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const start = h % QUEST_POOL.length;
  const out = [];
  for (let i = 0; i < 3; i++) out.push(QUEST_POOL[(start + i) % QUEST_POOL.length]);
  return out;
}

const BADGES = [
  { id: 'first-howl', icon: '🐾', name: 'First Howl', desc: 'Make your first post', test: (u) => u.stats.posts >= 1 },
  { id: 'night-owl', icon: '🦉', name: 'Night Owl', desc: 'Be active between midnight and 6 AM', test: (u) => !!u.stats.nightOwl },
  { id: 'social-wolf', icon: '🐺', name: 'Social Wolf', desc: 'Leave 10 comments', test: (u) => u.stats.comments >= 10 },
  { id: 'sharpshooter', icon: '📸', name: 'Sharpshooter', desc: 'Share 5 photos', test: (u) => u.stats.imagePosts >= 5 },
  { id: 'pack-loyal', icon: '🌕', name: 'Pack Loyal', desc: 'Vibe check-in on 3 different days', test: (u) => (u.stats.checkinDays || []).length >= 3 },
  { id: 'generous-wolf', icon: '💛', name: 'Generous Wolf', desc: 'Send 3 gifts', test: (u) => u.stats.giftsSent >= 3 },
  { id: 'chatterbox', icon: '💬', name: 'Chatterbox', desc: 'Send 50 chat messages', test: (u) => u.stats.chats >= 50 },
  { id: 'pollster', icon: '🗳️', name: 'Pollster', desc: 'Vote in 3 polls', test: (u) => (u.stats.pollsVoted || []).length >= 3 },
  { id: 'coin-baron', icon: '🪙', name: 'Coin Baron', desc: 'Hold 250 Howl Coins at once', test: (u) => u.coins >= 250 },
  { id: 'squad-up', icon: '🎮', name: 'Squad Up', desc: 'Post on the Looking for Squad board', test: (u) => u.stats.lfgPosts >= 1 },
  { id: 'kudos-5', icon: '🌟', name: 'Appreciated', desc: 'Receive 5 kudos from the pack', test: (u) => (u.stats.kudosReceived || 0) >= 5 },
  { id: 'kudos-15', icon: '💖', name: 'Pack Sweetheart', desc: 'Receive 15 kudos from the pack', test: (u) => (u.stats.kudosReceived || 0) >= 15 },
  { id: 'kudos-giver', icon: '🤲', name: 'Kudos Giver', desc: 'Give 10 kudos to packmates', test: (u) => (u.stats.kudosGiven || 0) >= 10 },
  { id: 'moon-howler', icon: '🌕', name: 'Moon Howler', desc: 'Howl 50 times with the pack', test: (u) => !!(u.howls && u.howls.total >= 50) },
  /* v1.6.0 achievement expansion */
  { id: 'posts-10', icon: '📖', name: 'Storyteller', desc: 'Make 10 posts', test: (u) => u.stats.posts >= 10 },
  { id: 'posts-25', icon: '📚', name: 'Pack Chronicler', desc: 'Make 25 posts', test: (u) => u.stats.posts >= 25 },
  { id: 'posts-50', icon: '🏰', name: 'Legend of the Den', desc: 'Make 50 posts', test: (u) => u.stats.posts >= 50 },
  { id: 'chats-250', icon: '🗨️', name: 'Den Regular', desc: 'Send 250 chat messages', test: (u) => u.stats.chats >= 250 },
  { id: 'chats-1000', icon: '🌲', name: 'Voice of the Forest', desc: 'Send 1,000 chat messages', test: (u) => u.stats.chats >= 1000 },
  { id: 'react-50', icon: '🔥', name: 'Hype Wolf', desc: 'React to 50 posts', test: (u) => (u.stats.reactionsGiven || 0) >= 50 },
  { id: 'companion', icon: '🦴', name: 'Sidekick', desc: 'Adopt a Pack Companion', test: (u) => !!u.pet },
  { id: 'pet-lv5', icon: '🌱', name: 'Growing Together', desc: 'Raise your companion to level 5', test: (u) => !!u.pet && petsLib.levelFromXp(u.pet.xp || 0) >= 5 },
  { id: 'pet-lv10', icon: '💞', name: 'Bonded for Life', desc: 'Raise your companion to level 10', test: (u) => !!u.pet && petsLib.levelFromXp(u.pet.xp || 0) >= 10 },
  { id: 'quest-10', icon: '🎯', name: 'Mission Runner', desc: 'Claim 10 Pack Quests', test: (u) => (u.stats.questClaims || 0) >= 10 },
  { id: 'quest-50', icon: '👑', name: 'Quest Legend', desc: 'Claim 50 Pack Quests', test: (u) => (u.stats.questClaims || 0) >= 50 },
  { id: 'streak-7', icon: '🗓️', name: 'Week of Howls', desc: 'Visit 7 days in a row', test: (u) => !!(u.streak && u.streak.best >= 7) },
  { id: 'streak-30', icon: '🌙', name: 'Moon Cycle', desc: 'Visit 30 days in a row', test: (u) => !!(u.streak && u.streak.best >= 30) },
  { id: 'duel-first', icon: '⚔️', name: 'First Blood', desc: 'Win a Companion Duel', test: (u) => (u.stats.duelsWon || 0) >= 1 },
  { id: 'duel-10', icon: '🥇', name: 'Arena Champion', desc: 'Win 10 Companion Duels', test: (u) => (u.stats.duelsWon || 0) >= 10 },
  { id: 'wheel-jackpot', icon: '🎡', name: 'Moonstruck', desc: 'Hit the 100-coin jackpot on the Howl Wheel', test: (u) => (u.stats.wheelJackpots || 0) >= 1 },
  { id: 'nat20', icon: '🎲', name: "Fate's Favorite", desc: 'Roll a natural 20 with /roll in chat', test: (u) => (u.stats.nat20s || 0) >= 1 },
  /* v1.7.0 — the automatic Weekly Quest on the Quest Board */
  { id: 'wq-first', icon: '📜', name: 'Questbound', desc: 'Claim your first Weekly Quest from the Quest Board', test: (u) => (u.stats.weeklyQuestClaims || 0) >= 1 },
  { id: 'wq-4', icon: '🗺️', name: 'Trailblazer of the Board', desc: 'Claim 4 Weekly Quests', test: (u) => (u.stats.weeklyQuestClaims || 0) >= 4 },
  /* v1.8.0 — the Pack Shop */
  { id: 'shop-first', icon: '🛒', name: 'First Haul', desc: 'Buy your first item from the Pack Shop', test: (u) => (u.stats.shopPurchases || 0) >= 1 },
  { id: 'shop-spender', icon: '💸', name: 'Big Spender', desc: 'Spend 1,000 Howl Coins in the Pack Shop', test: (u) => (u.stats.shopSpent || 0) >= 1000 },
  /* v1.9.0 — Autopilot: streaks, evolution, coinflip, trivia, clips */
  { id: 'streak-3', icon: '🔥', name: 'Three-Day Flame', desc: 'Visit 3 days in a row', test: (u) => !!(u.streak && u.streak.best >= 3) },
  { id: 'streak-14', icon: '🌗', name: 'Half-Moon Devotion', desc: 'Visit 14 days in a row', test: (u) => !!(u.streak && u.streak.best >= 14) },
  { id: 'pet-evolved', icon: '🦋', name: 'Evolution!', desc: 'Raise your companion to level 10 so it evolves', test: (u) => !!u.pet && petsLib.levelFromXp(u.pet.xp || 0) >= 10 },
  { id: 'pet-lv20', icon: '👑', name: 'Alpha Spirit', desc: 'Raise your companion to level 20', test: (u) => !!u.pet && petsLib.levelFromXp(u.pet.xp || 0) >= 20 },
  { id: 'coinflip-first', icon: '🪙', name: 'Called It', desc: 'Win a staked /coinflip in chat', test: (u) => (u.stats.coinflipWins || 0) >= 1 },
  { id: 'coinflip-10', icon: '🎰', name: 'Moon Gambler', desc: 'Win 10 staked coinflips', test: (u) => (u.stats.coinflipWins || 0) >= 10 },
  { id: 'trivia-first', icon: '🧠', name: 'Sharp Fang', desc: 'Win a Daily Trivia question', test: (u) => (u.stats.triviaWins || 0) >= 1 },
  { id: 'trivia-5', icon: '📚', name: 'Den Scholar', desc: 'Win 5 Daily Trivia questions', test: (u) => (u.stats.triviaWins || 0) >= 5 },
  { id: 'clip-crowned', icon: '📸', name: 'Clip of the Week', desc: 'Have your clip crowned Clip of the Week', test: (u) => (u.stats.clipsCrowned || 0) >= 1 },
  { id: 'blood-moon-spin', icon: '🩸', name: 'Blood Moon Spinner', desc: 'Spin the Howl Wheel under a Blood Moon', test: (u) => (u.stats.bloodMoonSpins || 0) >= 1 },
  /* v1.10.0 — Themes */
  { id: 'theme-first', icon: '🎨', name: 'Den Decorator', desc: 'Pick your own accent color or background vibe', test: (u) => (u.stats.themePicks || 0) >= 1 },
  { id: 'banner-first', icon: '🖼️', name: 'Banner Bearer', desc: 'Equip a profile banner from the Pack Shop', test: (u) => (u.stats.bannerEquips || 0) >= 1 },
  { id: 'frame-collector', icon: '🎞️', name: 'Frame Collector', desc: 'Own 3 avatar frames from the Pack Shop', test: (u) => !!(u.shop && Array.isArray(u.shop.owned) && u.shop.owned.filter((id) => id.startsWith('frame-')).length >= 3) },
  /* v1.11.0 — Games & Economy */
  { id: 'lottery-win', icon: '🎟️', name: 'Lucky Wolf', desc: 'Win the Weekly Pack Lottery', test: (u) => (u.stats.lotteryWins || 0) >= 1 },
  { id: 'slots-triple', icon: '🎰', name: 'Triple Howl', desc: 'Hit three of a kind on Howl Slots', test: (u) => (u.stats.slotsTriples || 0) >= 1 },
  { id: 'slots-jackpot', icon: '👑', name: 'Crown Jackpot', desc: 'Hit three crowns on Howl Slots', test: (u) => (u.stats.slotsJackpots || 0) >= 1 },
  { id: 'scratch-win', icon: '🎫', name: 'Scratch That', desc: 'Win coins on a scratch card', test: (u) => (u.stats.scratchWins || 0) >= 1 },
  { id: 'scratch-big', icon: '💰', name: 'Golden Card', desc: 'Win 75+ coins on one scratch card', test: (u) => (u.stats.scratchBigWins || 0) >= 1 },
  { id: 'race-win', icon: '🏁', name: 'Fastest Paws', desc: 'Your companion wins a pet race', test: (u) => (u.stats.racesWon || 0) >= 1 },
  { id: 'race-bet-win', icon: '🐎', name: 'Track Smart', desc: 'Win a bet on a pet race', test: (u) => (u.stats.raceBetsWon || 0) >= 1 },
  { id: 'boss-slayer', icon: '🐉', name: 'Boss Slayer', desc: 'Help defeat a weekly Boss Battle boss', test: (u) => (u.stats.bossesSlain || 0) >= 1 },
  { id: 'boss-damage', icon: '🗡️', name: 'Heavy Hitter', desc: 'Deal 250 lifetime boss damage', test: (u) => (u.stats.bossDamage || 0) >= 250 },
  { id: 'treasure-first', icon: '🧰', name: 'Treasure Hunter', desc: 'Find the Daily Treasure chest', test: (u) => (u.stats.treasuresFound || 0) >= 1 },
  { id: 'auction-win', icon: '🔨', name: 'Going, Going, Gone', desc: 'Win an Auction House auction', test: (u) => (u.stats.auctionsWon || 0) >= 1 },
  { id: 'auction-sold', icon: '🏷️', name: 'Pack Merchant', desc: 'Sell an item in the Auction House', test: (u) => (u.stats.auctionsSold || 0) >= 1 },
  /* v1.12.0 — Autopilot II: welcome chain + returning wolves */
  { id: 'welcome-first-step', icon: '🧭', name: 'Trailhead', desc: 'Finish your first welcome quest', test: (u) => (u.stats.welcomeSteps || 0) >= 1 },
  { id: 'welcome-chain', icon: '🐺', name: 'First Trail', desc: 'Complete the whole welcome quest chain', test: (u) => (u.stats.welcomeChains || 0) >= 1 },
  { id: 'returning-wolf', icon: '🌅', name: 'Back to the Den', desc: 'Return to the pack after a long absence', test: (u) => (u.stats.returnedAfterNudge || 0) >= 1 },
  /* v1.13.0 — Community: polls, kudos wall, clans, watch party */
  { id: 'weekly-poll-first', icon: '📊', name: 'Pack Voice', desc: 'Vote in a Weekly Pack Poll', test: (u) => (u.stats.weeklyPollVotes || 0) >= 1 },
  { id: 'weekly-poll-4', icon: '🗳️', name: 'Poll Regular', desc: 'Vote in 4 Weekly Pack Polls', test: (u) => (u.stats.weeklyPollVotes || 0) >= 4 },
  { id: 'shoutout-first', icon: '🌟', name: 'Wall Flower', desc: 'Pin a shoutout on the Kudos Wall', test: (u) => (u.stats.shoutoutsGiven || 0) >= 1 },
  { id: 'shoutout-star', icon: '💖', name: 'Wall of Fame', desc: 'Receive 5 Kudos Wall shoutouts', test: (u) => (u.stats.shoutoutsReceived || 0) >= 5 },
  { id: 'clan-founder', icon: '🏰', name: 'House Founder', desc: 'Found a Clan House', test: (u) => (u.stats.clansFounded || 0) >= 1 },
  { id: 'clan-member', icon: '🐺', name: 'House Wolf', desc: 'Join a Clan House', test: (u) => (u.stats.clanJoins || 0) >= 1 },
  { id: 'watch-host', icon: '🎬', name: 'Party Host', desc: 'Host a Watch Party video', test: (u) => (u.stats.watchPartyHosts || 0) >= 1 },
  { id: 'watch-curator', icon: '🍿', name: 'Queue Curator', desc: 'Queue 5 videos in the Watch Party', test: (u) => (u.stats.watchQueued || 0) >= 5 },
  /* v1.14.0 — Winter Howl */
  { id: 'resolution-first', icon: '🎆', name: 'Resolution Wolf', desc: 'Pin a New Year resolution on the pack wall', test: (u) => (u.stats.resolutionsPosted || 0) >= 1 },
  { id: 'talent-entered', icon: '🎤', name: 'Stage Pup', desc: 'Your companion performs in a Talent Show', test: (u) => (u.stats.talentShows || 0) >= 1 },
  { id: 'talent-win', icon: '🏆', name: 'Talent Champion', desc: 'Your companion wins a Talent Show', test: (u) => (u.stats.talentWins || 0) >= 1 },
  { id: 'hype-night', icon: '🔥', name: 'Hype Wolf', desc: 'Feed the Game Night hype meter', test: (u) => (u.stats.hypeNights || 0) >= 1 },
  { id: 'snowball-hit', icon: '❄️', name: 'Snowball Sniper', desc: 'Land a snowball hit in chat', test: (u) => (u.stats.snowballHits || 0) >= 1 },
  { id: 'snowball-10', icon: '☃️', name: 'Blizzard Menace', desc: 'Land 10 snowball hits', test: (u) => (u.stats.snowballHits || 0) >= 10 },
  { id: 'lucky-howl', icon: '🍀', name: 'Lucky Howl', desc: 'Catch a Lucky Howl Hour bonus', test: (u) => (u.stats.luckyHowls || 0) >= 1 },
  { id: 'lucky-howl-5', icon: '🌟', name: 'Moon-Favored', desc: 'Catch 5 Lucky Howl Hour bonuses', test: (u) => (u.stats.luckyHowls || 0) >= 5 },
];

const KUDOS_WEEKLY_LIMIT = 3;

const STREAK_MILESTONES = [
  { days: 3, coins: 10 },
  { days: 7, coins: 25 },
  { days: 14, coins: 50 },
  { days: 30, coins: 100 },
];

function rankFor(points) {
  if (points >= 400) return { id: 'alpha', name: 'Alpha', icon: '👑', next: null };
  if (points >= 100) return { id: 'wolf', name: 'Wolf', icon: '🐺', next: 400 };
  return { id: 'pup', name: 'Pup', icon: '🐾', next: 100 };
}

const PLATFORMS = ['', 'PC', 'PlayStation', 'Xbox', 'Nintendo', 'PC + Console', 'Mobile', 'Everything'];
const LINK_KEYS = ['kick', 'youtube', 'twitch', 'instagram', 'tiktok', 'x'];
const GAMERTAG_KEYS = ['steam', 'xbox', 'psn', 'nintendo', 'epic', 'discord'];

function ensureUserShape(u) {
  if (typeof u.coins !== 'number') u.coins = 0;
  if (typeof u.points !== 'number') u.points = 0;
  if (!u.weekly || typeof u.weekly !== 'object') u.weekly = { key: weekKey(), points: 0 };
  if (!u.dailyEarn || typeof u.dailyEarn !== 'object') u.dailyEarn = { date: dayKey(), amount: 0 };
  if (!Array.isArray(u.badges)) u.badges = [];
  if (!Array.isArray(u.bookmarks)) u.bookmarks = []; // saved post ids, oldest first
  /* Pack Companion (virtual pet) — see lib/pets.js. null = no companion. */
  if (u.pet === undefined) u.pet = null;
  if (u.pet !== null && (typeof u.pet !== 'object' || Array.isArray(u.pet) || typeof u.pet.typeId !== 'string')) u.pet = null;
  if (u.pet) {
    if (typeof u.pet.name !== 'string') u.pet.name = '';
    if (typeof u.pet.xp !== 'number' || !(u.pet.xp >= 0)) u.pet.xp = 0;
    for (const k of ['adoptedAt', 'lastFeed', 'lastPlay', 'lastPet', 'moodBoostUntil']) {
      if (typeof u.pet[k] !== 'number') u.pet[k] = 0;
    }
    if (typeof u.pet.chatXpToday !== 'number' || !(u.pet.chatXpToday >= 0)) u.pet.chatXpToday = 0;
    if (typeof u.pet.chatXpDate !== 'string') u.pet.chatXpDate = '';
  }
  if (typeof u.banner !== 'string') u.banner = '';
  if (typeof u.avatar !== 'string') u.avatar = '';
  if (typeof u.bio !== 'string') u.bio = '';
  if (typeof u.pronouns !== 'string') u.pronouns = '';
  if (typeof u.location !== 'string') u.location = '';
  if (typeof u.favoriteGame !== 'string') u.favoriteGame = '';
  if (!PLATFORMS.includes(u.platform)) u.platform = '';
  if (!u.links || typeof u.links !== 'object' || Array.isArray(u.links)) u.links = {};
  for (const k of LINK_KEYS) {
    if (typeof u.links[k] !== 'string') u.links[k] = '';
  }
  if (!u.gamertags || typeof u.gamertags !== 'object' || Array.isArray(u.gamertags)) u.gamertags = {};
  for (const k of GAMERTAG_KEYS) {
    if (typeof u.gamertags[k] !== 'string') u.gamertags[k] = '';
  }
  if (typeof u.nowPlaying !== 'string') u.nowPlaying = '';
  if (typeof u.nickname !== 'string') u.nickname = null; // assigned by the server (needs the taken-set)
  if (typeof u.nicknameEquipped !== 'boolean') u.nicknameEquipped = false;
  /* Nickname style choice: 'auto' lets the server pick a pool from the
   * member's stated gender (female → pretty, male → epic, else classic).
   * gender is PRIVATE — it is never exposed through publicUser. */
  if (!['auto', 'pretty', 'epic', 'classic'].includes(u.nicknameStyle)) u.nicknameStyle = 'auto';
  if (!['female', 'male', 'other'].includes(u.gender)) u.gender = null;
  if (!u.streak || typeof u.streak !== 'object') u.streak = { lastDate: null, count: 0, best: 0, paid: [] };
  if (typeof u.streak.count !== 'number') u.streak.count = 0;
  if (typeof u.streak.best !== 'number') u.streak.best = 0;
  if (!Array.isArray(u.streak.paid)) u.streak.paid = [];
  if (!u.howls || typeof u.howls !== 'object') u.howls = { total: 0, lastDate: null, streak: 0 };
  if (typeof u.howls.total !== 'number') u.howls.total = 0;
  if (typeof u.howls.streak !== 'number') u.howls.streak = 0;
  if (!u.kudosWeek || typeof u.kudosWeek !== 'object') u.kudosWeek = { key: weekKey(), count: 0 };
  if (!u.stats || typeof u.stats !== 'object') u.stats = {};
  const s = u.stats;
  for (const k of ['posts', 'comments', 'chats', 'giftsSent', 'giftsReceived', 'imagePosts', 'lfgPosts', 'kudosGiven', 'kudosReceived', 'reactionsGiven', 'questClaims', 'duelsPlayed', 'duelsWon', 'wheelJackpots', 'nat20s', 'weeklyQuestClaims', 'shopPurchases', 'shopSpent', 'coinflips', 'coinflipWins', 'coinflipWagered', 'triviaWins', 'clipsCrowned', 'bloodMoonSpins', 'themePicks', 'bannerEquips', 'lotteryTickets', 'lotteryWins', 'slotsSpins', 'slotsTriples', 'slotsJackpots', 'scratches', 'scratchWins', 'scratchBigWins', 'racesRun', 'racesWon', 'raceBetsWon', 'bossDamage', 'bossesSlain', 'treasuresFound', 'auctionsWon', 'auctionsSold', 'welcomeSteps', 'welcomeChains', 'returnedAfterNudge', 'weeklyPollVotes', 'shoutoutsGiven', 'shoutoutsReceived', 'clansFounded', 'clanJoins', 'watchPartyHosts', 'watchQueued', 'resolutionsPosted', 'talentShows', 'talentWins', 'hypeNights', 'snowballsThrown', 'snowballHits', 'luckyHowls']) {
    if (typeof s[k] !== 'number') s[k] = 0;
  }
  themesLib.ensureThemeState(u); // v1.10.0 member theme picks
  if (!Array.isArray(s.checkinDays)) s.checkinDays = [];
  if (!Array.isArray(s.pollsVoted)) s.pollsVoted = [];
  return u;
}

/** How many kudos this user can still give this week. */
function kudosLeft(user) {
  ensureUserShape(user);
  if (user.kudosWeek.key !== weekKey()) return KUDOS_WEEKLY_LIMIT;
  return Math.max(0, KUDOS_WEEKLY_LIMIT - user.kudosWeek.count);
}

/**
 * Record a visit day for the login streak. Consecutive days extend the
 * streak; milestone days (3/7/14/30) pay a one-off coin bonus per run.
 * Returns { streak, bonus, milestone }.
 */
function touchStreak(store, user) {
  ensureUserShape(user);
  const s = user.streak;
  const today = dayKey();
  if (s.lastDate === today) return { streak: s.count, bonus: 0, milestone: null };
  const yesterday = dayKey(Date.now() - 24 * 3600 * 1000);
  if (s.lastDate === yesterday) {
    s.count += 1;
  } else {
    s.count = 1;
    s.paid = [];
  }
  s.lastDate = today;
  if (s.count > s.best) s.best = s.count;
  let bonus = 0;
  let milestone = null;
  for (const m of STREAK_MILESTONES) {
    if (s.count >= m.days && !s.paid.includes(m.days)) {
      s.paid.push(m.days);
      bonus += awardCoins(store, user, m.coins, 'streak:' + m.days + 'day');
      milestone = m.days;
    }
  }
  return { streak: s.count, bonus, milestone };
}

/**
 * Move coins. Positive deltas with reason starting "earn:" are activity
 * earnings and respect the daily cap (returns the amount actually granted).
 * All movements are written to the ledger. Returns amount applied.
 */
function awardCoins(store, user, delta, reason) {
  ensureUserShape(user);
  let applied = delta;
  if (delta > 0 && reason.startsWith('earn:')) {
    const today = dayKey();
    if (user.dailyEarn.date !== today) user.dailyEarn = { date: today, amount: 0 };
    const room = Math.max(0, DAILY_EARN_CAP - user.dailyEarn.amount);
    applied = Math.min(delta, room);
    user.dailyEarn.amount += applied;
  }
  if (applied === 0) return 0;
  user.coins += applied;
  if (user.coins < 0) user.coins = 0;
  store.data.ledger.push({ id: uid('led_'), userId: user.id, delta: applied, reason, at: Date.now() });
  if (store.data.ledger.length > 5000) store.data.ledger.splice(0, store.data.ledger.length - 5000);
  return applied;
}

function addPoints(user, n) {
  ensureUserShape(user);
  user.points += n;
  const wk = weekKey();
  if (user.weekly.key !== wk) user.weekly = { key: wk, points: 0 };
  user.weekly.points += n;
}

function questRecord(store, user, questId) {
  const wk = weekKey();
  let rec = store.data.questProgress.find((q) => q.userId === user.id && q.weekKey === wk && q.questId === questId);
  if (!rec) {
    rec = { userId: user.id, weekKey: wk, questId, progress: 0, claimed: false };
    store.data.questProgress.push(rec);
  }
  return rec;
}

/** Increment any active quest matching this metric. */
function bumpQuest(store, user, metric, n) {
  for (const q of activeQuests()) {
    if (q.metric !== metric) continue;
    const rec = questRecord(store, user, q.id);
    rec.progress = Math.min(q.target, rec.progress + (n || 1));
  }
}

/** Award any newly-earned badges; returns the badge defs newly granted. */
function checkBadges(user) {
  ensureUserShape(user);
  const fresh = [];
  for (const b of BADGES) {
    if (!user.badges.includes(b.id) && b.test(user)) {
      user.badges.push(b.id);
      fresh.push(b);
    }
  }
  return fresh;
}

/** Note activity for stats that depend on the clock (Night Owl). */
function noteActivityHour(user) {
  const h = new Date().getHours();
  if (h >= 0 && h < 6) user.stats.nightOwl = true;
}

/*
 * The Howl Wheel (v1.6.0): twelve segments, one free spin a day.
 * Weights sum to 100 — mostly small prizes, a rare 50, and a 2%
 * 100-coin jackpot. The segment index is returned so the client wheel
 * can land its pointer exactly on the prize the server drew.
 */
const WHEEL_SEGMENTS = [
  { amount: 5, weight: 16 }, { amount: 10, weight: 14 }, { amount: 0, weight: 12 },
  { amount: 15, weight: 11 }, { amount: 5, weight: 10 }, { amount: 25, weight: 7 },
  { amount: 10, weight: 9 }, { amount: 0, weight: 6 }, { amount: 20, weight: 6 },
  { amount: 50, weight: 3 }, { amount: 30, weight: 4 }, { amount: 100, weight: 2 },
];
const WHEEL_JACKPOT = 100;

/*
 * Blood Moon Nights (v1.9.0): under a real full moon the jackpot
 * segment's weight doubles (2% → 4%), taken from the two zero
 * segments so the wheel still sums to 100 and the segment layout the
 * client draws never changes.
 */
function wheelWeights(bloodMoon) {
  const weights = WHEEL_SEGMENTS.map((s) => s.weight);
  if (!bloodMoon) return weights;
  const jackpotIdx = WHEEL_SEGMENTS.findIndex((s) => s.amount >= WHEEL_JACKPOT);
  const zeroIdx = WHEEL_SEGMENTS.map((s, i) => (s.amount === 0 ? i : -1)).filter((i) => i >= 0);
  const bonus = weights[jackpotIdx]; // double it
  weights[jackpotIdx] += bonus;
  let left = bonus;
  for (const i of zeroIdx) {
    const take = Math.min(left, weights[i] - 1);
    weights[i] -= take;
    left -= take;
    if (!left) break;
  }
  return weights;
}

function drawSpin(bloodMoon) {
  const weights = wheelWeights(!!bloodMoon);
  const total = weights.reduce((a, w) => a + w, 0);
  let r = crypto.randomInt(total);
  for (let i = 0; i < WHEEL_SEGMENTS.length; i++) {
    if (r < weights[i]) return { amount: WHEEL_SEGMENTS[i].amount, segment: i };
    r -= weights[i];
  }
  return { amount: 0, segment: 2 };
}

module.exports = {
  GIFTS, QUEST_POOL, BADGES, DAILY_EARN_CAP, KUDOS_WEEKLY_LIMIT, STREAK_MILESTONES,
  PLATFORMS, LINK_KEYS, GAMERTAG_KEYS,
  activeQuests, rankFor, ensureUserShape, awardCoins, addPoints,
  questRecord, bumpQuest, checkBadges, noteActivityHour, drawSpin,
  WHEEL_SEGMENTS, WHEEL_JACKPOT, wheelWeights,
  kudosLeft, touchStreak,
};
