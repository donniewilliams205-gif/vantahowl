'use strict';
/*
 * Trivia Nights — built-in gaming trivia bank.
 * Each question lists every acceptable answer; matching is forgiving
 * (case/punctuation/leading "the" insensitive) via normalize().
 */

const QUESTIONS = [
  { q: 'What year was the first Super Mario Bros. released?', answers: ['1985'] },
  { q: 'Which company makes the PlayStation?', answers: ['Sony'] },
  { q: 'What is the name of the hero in The Legend of Zelda?', answers: ['Link'] },
  { q: 'In Minecraft, what green exploding mob sneaks up on players?', answers: ['Creeper'] },
  { q: "What does 'FPS' stand for in gaming?", answers: ['First person shooter'] },
  { q: "Which Pokémon is Ash's partner and #25 in the Pokédex?", answers: ['Pikachu'] },
  { q: 'In Fortnite, what vehicle drops players onto the island at the start?', answers: ['Battle Bus'] },
  { q: 'What is the currency called in Roblox?', answers: ['Robux'] },
  { q: 'Which game is set in the city of Los Santos?', answers: ['GTA V', 'Grand Theft Auto V', 'GTA 5', 'Grand Theft Auto 5'] },
  { q: 'What is the best-selling video game of all time?', answers: ['Minecraft'] },
  { q: 'In Among Us, what do you call the hidden traitor?', answers: ['Impostor', 'Imposter'] },
  { q: 'Which Nintendo console introduced motion controls with a remote?', answers: ['Wii', 'Nintendo Wii'] },
  { q: "What does 'GG' stand for?", answers: ['Good game'] },
  { q: "What is the name of Sonic's two-tailed sidekick?", answers: ['Tails', 'Miles Prower', 'Miles Tails Prower'] },
  { q: 'In The Sims, what is the in-game currency called?', answers: ['Simoleons'] },
  { q: 'Which studio created The Witcher 3: Wild Hunt?', answers: ['CD Projekt Red', 'CD Projekt'] },
  { q: 'What color is Pac-Man?', answers: ['Yellow'] },
  { q: 'What handheld console did Nintendo release in 1989?', answers: ['Game Boy', 'Gameboy'] },
  { q: 'In Halo, what is the real name the Chief is called by Cortana?', answers: ['John', 'John-117', 'John 117'] },
  { q: 'Which game popularized the phrase "The cake is a lie"?', answers: ['Portal'] },
  /* v1.9.0 — bank expansion for Daily Trivia (no repeats until exhausted) */
  { q: 'What is the name of the plumber brother who wears green?', answers: ['Luigi'] },
  { q: 'In Minecraft, what do you combine with sticks to craft a pickaxe head of diamond?', answers: ['Diamonds', 'Diamond'] },
  { q: 'Which battle royale game features the island of Erangel?', answers: ['PUBG', 'PlayerUnknowns Battlegrounds', 'Battlegrounds'] },
  { q: 'What does "NPC" stand for?', answers: ['Non player character', 'Non playable character'] },
  { q: 'In The Legend of Zelda, what instrument does Link play in Ocarina of Time?', answers: ['Ocarina', 'Ocarina of Time'] },
  { q: 'Which company created the Xbox?', answers: ['Microsoft'] },
  { q: 'What is the in-game currency of League of Legends used to buy items?', answers: ['Gold'] },
  { q: 'In Among Us, how many impostors are in a classic default game?', answers: ['1', 'One'] },
  { q: 'What color is the shell that homes in on the race leader in Mario Kart?', answers: ['Blue', 'Blue shell', 'Spiny shell'] },
  { q: 'Which horror game series features the town of Raccoon City?', answers: ['Resident Evil'] },
  { q: 'In Fortnite, what material do you harvest from trees?', answers: ['Wood'] },
  { q: 'What is the name of the AI companion in the Halo series?', answers: ['Cortana'] },
  { q: 'Which game has you catch creatures in balls and battle in gyms?', answers: ['Pokemon', 'Pokémon'] },
  { q: 'In Call of Duty, what killstreak calls in a helicopter gunner in the classic games?', answers: ['Chopper Gunner'] },
  { q: 'What does "AFK" stand for?', answers: ['Away from keyboard'] },
  { q: 'Which Nintendo hero wears a green tunic and carries a Master Sword?', answers: ['Link'] },
  { q: 'In Minecraft, which dimension is home to Endermen and the Ender Dragon?', answers: ['The End', 'End'] },
  { q: 'What is the maximum level a character could reach in classic World of Warcraft at launch?', answers: ['60', 'Sixty'] },
  { q: 'Which racing series features the fictional festival Horizon?', answers: ['Forza Horizon', 'Forza'] },
  { q: 'In Tetris, how many lines cleared at once is a "Tetris"?', answers: ['4', 'Four'] },
  { q: 'What is the name of the dog in Duck Hunt who laughs at you?', answers: ['The dog', 'Hunting dog', 'Duck Hunt dog'] },
  { q: 'Which studio developed Elden Ring?', answers: ['FromSoftware', 'From Software'] },
  { q: 'In Apex Legends, what is the name of the robot legend who loves high-fives?', answers: ['Pathfinder'] },
  { q: 'What year did the first PlayStation launch in Japan?', answers: ['1994'] },
  { q: 'In Animal Crossing, who runs the island shop and loves your Bells?', answers: ['Tom Nook'] },
  { q: 'Which game features the phrase "War. War never changes."?', answers: ['Fallout'] },
  { q: 'In Rocket League, what do you hit into the goal?', answers: ['Ball', 'A ball', 'The ball'] },
  { q: 'What does "DLC" stand for?', answers: ['Downloadable content'] },
  { q: 'Which MOBA features the map Summoner\'s Rift?', answers: ['League of Legends', 'LoL'] },
  { q: 'In Stardew Valley, what season does the game start in?', answers: ['Spring'] },
];

/** Forgiving answer comparison key: lowercase, no punctuation, no leading "the". */
function normalize(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

function isCorrect(question, text) {
  const n = normalize(text);
  if (!n) return false;
  return question.answers.some((a) => normalize(a) === n);
}

/** Pick n random questions without repeats. */
function pickQuestions(n) {
  const pool = QUESTIONS.slice();
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.min(n, pool.length)));
}

module.exports = { QUESTIONS, normalize, isCorrect, pickQuestions };
