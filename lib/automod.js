'use strict';
/*
 * Pack Guardian — Vantahowl's built-in AI Mod.
 *
 * A pure rule/heuristic engine that runs entirely on this server: no
 * external AI API, no keys, no per-message cost. It scores a piece of
 * text for risk (0–100) and recommends an action:
 *   'ok'    — nothing to see
 *   'flag'  — let it through, but put it in the mod queue
 *   'block' — risky enough to reject outright (only enforced in strict mode)
 *
 * Signals: profanity/slurs (leetspeak-tolerant), link spam, excessive
 * caps, character/word floods, mention spam, and (fed in by the caller)
 * rapid-fire message floods.
 */

const DEFAULT_SETTINGS = {
  enabled: true,
  mode: 'flag', // 'flag' | 'strict'
  profanity: false, // Donnie's call (2026-12-02): the pack can cuss — off by default
  linkGuard: true,
  floodGuard: true,
  autoApproveEmotes: false,
  welcomeBot: true, // Vantahowl Bot greets new members (DM + Lobby shout)
  mottoBot: true, // Vantahowl Bot posts the daily motto in The Lobby
  releasesBot: true, // Vantahowl Bot auto-posts patch notes on new releases
  weeklyQuestBot: true, // Vantahowl Bot pins each week's Weekly Quest to the Quest Board
  /* v1.9.0 Autopilot — the den runs itself, all default ON */
  dailyTriviaBot: true, // one trivia question a day in The Dice Den, first correct answer wins coins
  howlBot: true, // Howl of the Day (gaming tip / forest fact) in The Lobby
  spotlightBot: true, // weekly Pack Spotlight member post in The Lobby
  recapBot: true, // Monday Weekly Recap by-the-numbers post in The Lobby
  anniversaryBot: true, // monthly join-anniversary howls in The Lobby
  clipWeekBot: true, // Clip of the Week auto-crowning every Monday
  bloodMoonBot: true, // Blood Moon Night announcement when the real full moon rises
  /* v1.11.0 Games & Economy — bot announcements, all default ON */
  lotteryBot: true, // Weekly Pack Lottery draw announcement in The Lobby
  bossBot: true, // weekly Boss Battle spawn / defeat / escape announcements
  treasureBot: true, // Daily Treasure Hunt hint in The Lobby
  auctionBot: true, // notable Auction House listings + sales (300🪙+)
  /* v1.12.0 Autopilot II — daily bot posts + nudges, all default ON */
  quoteBot: true, // Quote of the Day in The Lobby
  gamingHistoryBot: true, // This Day in Gaming in Patch Notes
  weatherBot: true, // Weather Howl flavor forecast in Starwatch
  welcomeQuests: true, // welcome quest chain for fresh joins (+ opt-in)
  inactiveNudgeBot: true, // private bell nudge after 14+ inactive days
  /* v1.13.0 Community — bot announcement, default ON */
  weeklyPollBot: true, // Weekly Pack Poll announcement in The Lobby (poll still runs if off)
  /* v1.14.0 Winter Howl — bot announcements, all default ON */
  newYearBot: true, // New Year countdown + resolution wall announcement
  talentShowBot: true, // daily Companion Talent Show results in The Lobby
  hypeBot: true, // Game Night hype meter milestones in The Lobby
  luckyHowlBot: true, // Lucky Howl Hour surprise-window announcement
  founderMessageBot: true, // Founder Message of the Day — auto-approved by BludHound420 2026-12-25, bot posts daily, no tap
  flagThreshold: 40,
  blockThreshold: 75,
  blockedCount: 0, // strict-mode blocks, shown in the Founder Console
};

/*
 * Trusted link domains: the pack's own video/stream homes. Links to these
 * (or their subdomains) never count toward link-spam signals — posting
 * your YouTube/Kick/Twitch link is normal pack behavior, not spam.
 */
const TRUSTED_DOMAINS = ['youtube.com', 'youtu.be', 'kick.com', 'twitch.tv', 'vantahowl.onrender.com'];

function hostOf(url) {
  const m = String(url || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '');
  return m.split('/')[0].split('?')[0].split(':')[0];
}
function isTrustedUrl(url) {
  const host = hostOf(url);
  return TRUSTED_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
}
/** True when the text carries at least one link to a non-trusted domain. */
function hasUntrustedLink(text) {
  const urls = String(text || '').match(URL_RE) || [];
  return urls.some((u) => !isTrustedUrl(u));
}

/*
 * Built-in profanity / slur wordlist. Matched on word boundaries against
 * a leetspeak-normalized copy of the text (see normalize()), so things
 * like "f*ck", "sh1t" and "fuuuck" still match.
 */
const PROFANITY = [
  // general profanity
  'fuck', 'fucker', 'fucking', 'fucked', 'motherfucker', 'motherfucking',
  'shit', 'shitty', 'bullshit', 'shithead',
  'bitch', 'bitches', 'asshole', 'dickhead', 'jackass', 'dumbass',
  'bastard', 'cunt', 'dick', 'cock', 'pussy', 'whore', 'slut',
  'damn', 'piss', 'wanker', 'bollocks',
  // slurs — zero tolerance
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'retarded',
  'kike', 'spic', 'chink', 'wetback', 'tranny', 'dyke', 'coon',
  // threats / self-harm baiting
  'kys',
];
const PROFANITY_SET = new Set(PROFANITY);

/* Phrases that turn a plain link into probable spam. */
const SPAM_PHRASES = [
  'free money', 'crypto giveaway', 'click here', 'dm me for',
  'free robux', 'free v-bucks', 'free vbucks', 'earn money fast',
  'make money online', 'double your', 'free followers',
  'cheap followers', 'investment opportunity', 'cash app flip',
  'gift card giveaway', 'airdrop', 'onlyfans leak',
];

const LEET = { '@': 'a', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '$': 's', '!': 'i', '+': 't' };

/** Lowercase + leetspeak-fold + collapse 3+ repeated letters ("fuuuck" → "fuck"). */
function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[@013457$!+]/g, (c) => LEET[c] || c)
    .replace(/([a-z])\1{2,}/g, '$1');
}

function maskWord(w) {
  return w.length <= 2 ? w[0] + '*' : w[0] + '*'.repeat(w.length - 2) + w[w.length - 1];
}

/** Distinct profanity hits in a text (normalized matching). */
function profanityHits(text) {
  const norm = normalize(text);
  const hits = [];
  for (const w of PROFANITY) {
    if (new RegExp('\\b' + w + '\\b').test(norm)) hits.push(w);
  }
  return hits;
}

const URL_RE = /(https?:\/\/|www\.)\S+/gi;
const MENTION_RE = /(^|[^\w@])@([A-Za-z0-9_]{3,20})\b/g;

/**
 * Score a text. settings may be a (partial) automod settings object;
 * opts.flood marks a rapid-fire burst (chat) and opts.newAccountLink a
 * brand-new account posting a non-trusted link — both fed in by the caller.
 * Returns { score, action, reasons }.
 */
function analyze(text, settings, opts) {
  const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
  const out = { score: 0, action: 'ok', reasons: [] };
  if (!s.enabled || typeof text !== 'string' || !text.trim()) return out;
  const raw = text;
  let score = 0;

  /* (a) profanity / slurs */
  if (s.profanity) {
    const hits = profanityHits(raw);
    if (hits.length) {
      score += Math.min(80, hits.length * 40);
      out.reasons.push('Profanity: ' + hits.map(maskWord).join(', '));
    }
  }

  /* (b) link spam — only non-trusted domains count; links to YouTube,
   * Kick, Twitch or the site itself are normal pack behavior (score 0). */
  if (s.linkGuard) {
    const urls = raw.match(URL_RE) || [];
    const untrusted = urls.filter((u) => !isTrustedUrl(u));
    const lower = raw.toLowerCase();
    const phrase = SPAM_PHRASES.find((p) => lower.includes(p));
    if (untrusted.length >= 2) {
      score += 45;
      out.reasons.push('Multiple links (' + untrusted.length + ' in one message)');
    }
    if (untrusted.length >= 1 && phrase) {
      score += 50;
      out.reasons.push('Link with spam phrase (“' + phrase + '”)');
    } else if (!urls.length && phrase && /free|giveaway|dm me/.test(phrase)) {
      score += 20;
      out.reasons.push('Spam phrase (“' + phrase + '”)');
    }
  }

  /* (c) excessive caps */
  const letters = raw.replace(/[^A-Za-z]/g, '');
  if (letters.length > 12) {
    const caps = letters.replace(/[^A-Z]/g, '').length;
    if (caps / letters.length > 0.7) {
      score += 18;
      out.reasons.push('Excessive caps');
    }
  }

  /* (d) + (e) floods and mention spam */
  if (s.floodGuard) {
    if (/(.)\1{7,}/.test(raw)) {
      score += 25;
      out.reasons.push('Character flood (same character repeated)');
    }
    if (/\b(\w+)(\s+\1\b){3,}/i.test(raw)) {
      score += 25;
      out.reasons.push('Repeated-word flood');
    }
    const mentions = raw.match(MENTION_RE) || [];
    if (mentions.length >= 5) {
      score += 30;
      out.reasons.push('Mention spam (' + mentions.length + ' @mentions)');
    }
  }

  /* rapid-fire chat flood, fed in by the caller */
  if (opts && opts.flood) {
    score += 35;
    out.reasons.push('Message flood (burst of messages in a few seconds)');
  }

  /* brand-new account posting a non-trusted link, fed in by the caller
   * (it knows the author's account age; see hasUntrustedLink) */
  if (opts && opts.newAccountLink) {
    score += 25;
    out.reasons.push('New account posting links');
  }

  out.score = Math.min(100, score);
  const flagT = Number.isFinite(s.flagThreshold) ? s.flagThreshold : DEFAULT_SETTINGS.flagThreshold;
  const blockT = Number.isFinite(s.blockThreshold) ? s.blockThreshold : DEFAULT_SETTINGS.blockThreshold;
  out.action = out.score >= blockT ? 'block' : out.score >= flagT ? 'flag' : 'ok';
  return out;
}

/**
 * Name checks for a custom emote submission. existingNames is the list of
 * emote names already taken (pending + approved). Returns
 * { clean, verdict: 'approve'|'reject', confidence: 'high'|'medium', reasons }.
 */
function checkEmoteName(name, existingNames, settings) {
  const reasons = [];
  let confidence = 'high';
  const n = String(name || '');
  if (!/^[a-z0-9_]{2,24}$/.test(n)) {
    reasons.push('Name must be 2–24 lowercase letters, numbers or underscores');
    confidence = 'medium';
  }
  if ((existingNames || []).some((x) => String(x).toLowerCase() === n.toLowerCase())) {
    reasons.push('Name already taken by another emote');
  }
  const profanityOn = !settings || settings.profanity !== false;
  const hits = profanityOn ? profanityHits(n.replace(/_/g, ' ')) : [];
  // also catch profanity glued inside the token (e.g. "bigfuckenergy")
  const norm = normalize(n);
  if (profanityOn) for (const w of PROFANITY) {
    if (w.length >= 4 && norm.includes(w) && !hits.includes(w)) hits.push(w);
  }
  if (hits.length) reasons.push('Name contains profanity: ' + hits.map(maskWord).join(', '));
  const clean = reasons.length === 0;
  return { clean, verdict: clean ? 'approve' : 'reject', confidence, reasons };
}

module.exports = {
  analyze, checkEmoteName, profanityHits, normalize, DEFAULT_SETTINGS, PROFANITY, SPAM_PHRASES,
  TRUSTED_DOMAINS, isTrustedUrl, hasUntrustedLink,
};
