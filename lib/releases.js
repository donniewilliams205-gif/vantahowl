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
