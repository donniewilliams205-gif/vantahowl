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
  flagThreshold: 40,
  blockThreshold: 75,
  blockedCount: 0, // strict-mode blocks, shown in the Founder Console
};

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
 * opts.flood marks a rapid-fire burst (chat) as an extra signal.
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

  /* (b) link spam */
  if (s.linkGuard) {
    const urls = raw.match(URL_RE) || [];
    const lower = raw.toLowerCase();
    const phrase = SPAM_PHRASES.find((p) => lower.includes(p));
    if (urls.length >= 2) {
      score += 45;
      out.reasons.push('Multiple links (' + urls.length + ' in one message)');
    }
    if (urls.length >= 1 && phrase) {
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

module.exports = { analyze, checkEmoteName, profanityHits, normalize, DEFAULT_SETTINGS, PROFANITY, SPAM_PHRASES };
