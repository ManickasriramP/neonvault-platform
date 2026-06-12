/* ============================================================
   NEONVAULT PLATFORM — backend
   Express + SQLite (node:sqlite) with automatic JSON fallback
   REST API: auth, games, leaderboards, community, academy, stats
   ============================================================ */
'use strict';

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const PORT = process.env.PORT || 4242;
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

/* ------------------------------------------------------------
   STORAGE LAYER — SQLite if available, JSON file otherwise.
   Both expose the same repository API so the rest of the app
   never knows which one it is talking to.
   ------------------------------------------------------------ */
function makeSqliteRepo() {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(DATA_DIR, 'neonvault.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      pass_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      xp INTEGER DEFAULT 0,
      avatar TEXT DEFAULT '01',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sessions(
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS scores(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game_id TEXT NOT NULL,
      user_id INTEGER,
      bot_name TEXT,
      score INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS posts(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      bot_name TEXT,
      tag TEXT DEFAULT 'general',
      body TEXT NOT NULL,
      likes INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS likes(
      post_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (post_id, user_id)
    );
  `);
  return {
    kind: 'sqlite',
    getUserByName: (u) => db.prepare('SELECT * FROM users WHERE username = ?').get(u),
    getUserById: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
    createUser: (u, hash, salt, avatar) =>
      db.prepare('INSERT INTO users(username, pass_hash, salt, avatar) VALUES(?,?,?,?)').run(u, hash, salt, avatar).lastInsertRowid,
    addXp: (id, n) => db.prepare('UPDATE users SET xp = xp + ? WHERE id = ?').run(n, id),
    userCount: () => db.prepare('SELECT COUNT(*) c FROM users').get().c,
    createSession: (token, userId) => db.prepare('INSERT INTO sessions(token, user_id) VALUES(?,?)').run(token, userId),
    getSession: (token) => db.prepare('SELECT * FROM sessions WHERE token = ?').get(token),
    deleteSession: (token) => db.prepare('DELETE FROM sessions WHERE token = ?').run(token),
    addScore: (gameId, userId, botName, score) =>
      db.prepare('INSERT INTO scores(game_id, user_id, bot_name, score) VALUES(?,?,?,?)').run(gameId, userId, botName, score),
    topScores: (gameId, limit) => db.prepare(`
      SELECT s.score, s.created_at, COALESCE(u.username, s.bot_name) AS name, u.xp AS xp
      FROM scores s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.game_id = ? ORDER BY s.score DESC LIMIT ?`).all(gameId, limit),
    scoreCount: () => db.prepare('SELECT COUNT(*) c FROM scores').get().c,
    bestScore: (gameId, userId) =>
      db.prepare('SELECT MAX(score) m FROM scores WHERE game_id = ? AND user_id = ?').get(gameId, userId).m,
    createPost: (userId, botName, tag, body) =>
      db.prepare('INSERT INTO posts(user_id, bot_name, tag, body) VALUES(?,?,?,?)').run(userId, botName, tag, body).lastInsertRowid,
    listPosts: (limit) => db.prepare(`
      SELECT p.id, p.tag, p.body, p.likes, p.created_at, COALESCE(u.username, p.bot_name) AS name, u.xp AS xp
      FROM posts p LEFT JOIN users u ON u.id = p.user_id
      ORDER BY p.id DESC LIMIT ?`).all(limit),
    getPost: (id) => db.prepare('SELECT * FROM posts WHERE id = ?').get(id),
    hasLiked: (postId, userId) => !!db.prepare('SELECT 1 FROM likes WHERE post_id=? AND user_id=?').get(postId, userId),
    like: (postId, userId) => {
      db.prepare('INSERT INTO likes(post_id, user_id) VALUES(?,?)').run(postId, userId);
      db.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').run(postId);
    },
    postCount: () => db.prepare('SELECT COUNT(*) c FROM posts').get().c,
  };
}

function makeJsonRepo() {
  const FILE = path.join(DATA_DIR, 'neonvault.json');
  let d = { users: [], sessions: {}, scores: [], posts: [], likes: [], seq: { user: 0, score: 0, post: 0 } };
  if (fs.existsSync(FILE)) { try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) {} }
  let t = null;
  const save = () => { clearTimeout(t); t = setTimeout(() => fs.writeFileSync(FILE, JSON.stringify(d)), 150); };
  const now = () => new Date().toISOString();
  return {
    kind: 'json',
    getUserByName: (u) => d.users.find((x) => x.username === u),
    getUserById: (id) => d.users.find((x) => x.id === id),
    createUser: (u, hash, salt, avatar) => {
      const id = ++d.seq.user;
      d.users.push({ id, username: u, pass_hash: hash, salt, xp: 0, avatar, created_at: now() });
      save(); return id;
    },
    addXp: (id, n) => { const u = d.users.find((x) => x.id === id); if (u) u.xp += n; save(); },
    userCount: () => d.users.length,
    createSession: (token, userId) => { d.sessions[token] = { token, user_id: userId, created_at: now() }; save(); },
    getSession: (token) => d.sessions[token],
    deleteSession: (token) => { delete d.sessions[token]; save(); },
    addScore: (gameId, userId, botName, score) => {
      d.scores.push({ id: ++d.seq.score, game_id: gameId, user_id: userId, bot_name: botName, score, created_at: now() });
      save();
    },
    topScores: (gameId, limit) => d.scores.filter((s) => s.game_id === gameId)
      .sort((a, b) => b.score - a.score).slice(0, limit)
      .map((s) => { const u = d.users.find((x) => x.id === s.user_id);
        return { score: s.score, created_at: s.created_at, name: u ? u.username : s.bot_name, xp: u ? u.xp : null }; }),
    scoreCount: () => d.scores.length,
    bestScore: (gameId, userId) => d.scores.filter((s) => s.game_id === gameId && s.user_id === userId)
      .reduce((m, s) => Math.max(m, s.score), 0) || null,
    createPost: (userId, botName, tag, body) => {
      const id = ++d.seq.post;
      d.posts.push({ id, user_id: userId, bot_name: botName, tag, body, likes: 0, created_at: now() });
      save(); return id;
    },
    listPosts: (limit) => d.posts.slice(-limit).reverse()
      .map((p) => { const u = d.users.find((x) => x.id === p.user_id);
        return { id: p.id, tag: p.tag, body: p.body, likes: p.likes, created_at: p.created_at, name: u ? u.username : p.bot_name, xp: u ? u.xp : null }; }),
    getPost: (id) => d.posts.find((p) => p.id === id),
    hasLiked: (postId, userId) => d.likes.some((l) => l.post_id === postId && l.user_id === userId),
    like: (postId, userId) => { d.likes.push({ post_id: postId, user_id: userId });
      const p = d.posts.find((x) => x.id === postId); if (p) p.likes++; save(); },
    postCount: () => d.posts.length,
  };
}

let repo;
try { repo = makeSqliteRepo(); }
catch (e) { repo = makeJsonRepo(); }

/* ------------------------------------------------------------
   STATIC CONTENT — games catalogue, academy guides, glossary.
   Read-only product data lives in code, player data lives in DB.
   ------------------------------------------------------------ */
const GAMES = [
  { id: 'voidrunner',  title: 'VOIDRUNNER',  genre: 'racing',  difficulty: 1, tagline: 'Outrace collapsing space.', desc: 'A hoverblade racer stitched from dark matter. The track redraws itself every lap — memorize nothing, react to everything. Built-in assist mode makes lap one survivable for total beginners.', color: '#a855f7', icon: '⟁', players: '1–8', newbie: true },
  { id: 'hexcrawler',  title: 'HEXCRAWLER',  genre: 'dungeon', difficulty: 3, tagline: '999 floors. The walls remember.', desc: 'A neon extraction dungeon where the architecture remembers your last run and mutates against your habits. Loot glows brighter the deeper you dare to go.', color: '#d946ef', icon: '⬡', players: '1–4', newbie: false },
  { id: 'pulsebreak',  title: 'PULSEBREAK',  genre: 'rhythm',  difficulty: 2, tagline: 'A shooter tuned to your heartbeat.', desc: 'Sync any wearable and the arena pulses to your BPM. Miss the beat and the arena misses you back — hard. Calibration mode teaches rhythm-shooting from zero.', color: '#22d3ee', icon: '◉', players: '1–2', newbie: true },
  { id: 'gridfall',    title: 'GRIDFALL',    genre: 'strategy',difficulty: 3, tagline: 'Chess, if the board was on fire.', desc: 'Turn-based tactics on a grid that collapses one ring per round. Every match ends in nine minutes or less. Ranked from bronze circuit to the Obsidian League.', color: '#f59e0b', icon: '▦', players: '1v1', newbie: false },
  { id: 'shardstorm',  title: 'SHARDSTORM',  genre: 'arena',   difficulty: 2, tagline: '60 players. One shard. Zero mercy.', desc: 'A crystal-punk battle royale where the storm is a sentient glass hurricane. Squads of three, fully cross-platform, with a famously friendly newbie lobby.', color: '#34d399', icon: '✦', players: '60', newbie: true },
  { id: 'lumen',       title: 'LUMEN',       genre: 'puzzle',  difficulty: 1, tagline: 'Bend light. Break minds.', desc: 'A meditative photon-routing puzzler with 400 hand-built chambers. The perfect first game: no timers, no fail states, infinite undo.', color: '#e879f9', icon: '◇', players: '1', newbie: true },
  { id: 'duskprotocol',title: 'DUSK PROTOCOL', genre: 'stealth', difficulty: 3, tagline: 'You were never here.', desc: 'Immersive-sim stealth in a city that runs on rumor. NPCs gossip about your mistakes and the whole map reacts. Ghost it, or go loud and live with the consequences.', color: '#818cf8', icon: '◢', players: '1', newbie: false },
  { id: 'bitebrigade', title: 'BITE BRIGADE', genre: 'coop',   difficulty: 1, tagline: 'Cooking. But cursed.', desc: 'Four-player co-op kitchen chaos in a haunted diner. The friendliest entry point in the vault — chaos scales with skill, and nobody reads the recipes anyway.', color: '#fb7185', icon: '♨', players: '2–4', newbie: true },
  { id: 'apexnull',    title: 'APEX NULL',   genre: 'fighting',difficulty: 3, tagline: 'Frame-perfect or nothing.', desc: 'A technical 2D fighter with a rollback netcode so clean it feels offline. Twelve fighters, one secret boss, and a training mode that actually teaches fundamentals.', color: '#ef4444', icon: '⨯', players: '1v1', newbie: false },
];

const GUIDES = [
  { id: 1, track: 'START HERE', level: 0, title: 'Press Start: Your First Hour', mins: 6,  body: 'Pick a controller or keyboard — there is no wrong answer. Start with LUMEN or BITE BRIGADE: no fail states, no strangers, no pressure. Turn ON every assist option; pros use them too. Your only goal in hour one is to find out what feels fun.' },
  { id: 2, track: 'START HERE', level: 0, title: 'Gaming Jargon Decoded', mins: 8,  body: 'FPS means both "frames per second" and "first-person shooter" — context tells you which. Meta means the strategies most players currently think are strongest. GG means "good game" and you should say it every match, win or lose.' },
  { id: 3, track: 'START HERE', level: 1, title: 'Settings That Actually Matter', mins: 7,  body: 'Three settings beat all others: sensitivity (lower than you think), field of view (higher than default), and frame rate over graphics quality — every single time. A smooth 60fps beats a pretty 30fps for learning any game.' },
  { id: 4, track: 'SKILL UP', level: 1, title: 'Aim Is a Habit, Not a Gift', mins: 10, body: 'Nobody is born with aim. Ten minutes of warm-up before play beats two hours of grinding tired. Track one stat per week only. Plateaus are storage — your brain is filing what it learned. Keep showing up.' },
  { id: 5, track: 'SKILL UP', level: 2, title: 'Reading the Minimap', mins: 9,  body: 'Glance at the map every five seconds until it becomes involuntary. Information wins more games than reflexes: where your team is, where the enemy is not, and which lane is suspiciously quiet — that silence is a sentence and you should read it.' },
  { id: 6, track: 'SKILL UP', level: 2, title: 'Losing Like a Pro', mins: 8,  body: 'Pros lose roughly half their matches — that is what a fair ladder means. Review one death per game, not all of them. Ask "what information did I ignore?" instead of "who do I blame?". Tilt is the only opponent that queues with you every match.' },
  { id: 7, track: 'GO RANKED', level: 3, title: 'Your First Competitive Season', mins: 12, body: 'Placements are a thermometer, not a verdict. Pick ONE game and ONE role for the whole season. Duo with someone calmer than you. The rank you end with matters less than the review habit you build on the way.' },
  { id: 8, track: 'GO RANKED', level: 3, title: 'Building Your First Squad', mins: 9,  body: 'Recruit for temperament, not rank. A four-stack that laughs after a wipe will outclimb a five-stack of angry smurfs by week three. Set a fixed night, keep sessions under three hours, and rotate who calls the shots.' },
];

const GLOSSARY = [
  ['AFK', 'Away From Keyboard — not at the controls.'], ['Buff', 'A change that makes something stronger.'],
  ['Nerf', 'A change that makes something weaker.'], ['DPS', 'Damage Per Second — or the role that deals it.'],
  ['Tank', 'The role that absorbs damage so others can act.'], ['Support', 'The role that heals, shields, and enables the team.'],
  ['Meta', 'The strategies currently considered strongest.'], ['GG', '"Good game" — say it every time.'],
  ['Smurf', 'An experienced player on a new low-rank account.'], ['Clutch', 'Winning a round against heavy odds, usually alone.'],
  ['Respawn', 'Returning to the game after being eliminated.'], ['Hitbox', 'The invisible shape the game uses to detect hits.'],
  ['Lag', 'Delay between your input and the game responding.'], ['Ping', 'Network round-trip time, in milliseconds. Lower is better.'],
  ['Rollback', 'Netcode that hides lag by rewinding and replaying frames.'], ['Frame data', 'How many frames a move takes to start, hit, and recover.'],
  ['Kiting', 'Attacking while retreating so the enemy can never reach you.'], ['Peeling', 'Protecting a teammate by intercepting their attacker.'],
  ['Cooldown', 'The waiting time before an ability can be used again.'], ['RNG', 'Random Number Generation — luck, basically.'],
  ['Grind', 'Repetitive play to earn progress or mastery.'], ['Loadout', 'Your chosen combination of weapons and gear.'],
  ['Patch', 'A game update. Patch notes describe what changed.'], ['PvE / PvP', 'Player versus Environment / Player versus Player.'],
];

const BOTS = ['NyxRequiem', 'Vapor_Saint', 'glitchwitch', 'OkamiZero', 'PXL_Reaper', 'noscope_nora', 'TurboKudzu', 'aether_monk', 'Hex2Hex', 'MiraNova', 'plasma_pope', 'DKLambda', 'Quietstorm', 'YuzuBlade', 'NULL_PARADE'];

/* ------------------------------------------------------------ SEED */
function seed() {
  if (repo.scoreCount() === 0) {
    GAMES.forEach((g) => {
      const base = { racing: 92000, dungeon: 480, rhythm: 999000, strategy: 2400, arena: 31, puzzle: 400, stealth: 100, coop: 78000, fighting: 3200 }[g.genre] || 50000;
      for (let i = 0; i < 12; i++) {
        const bot = BOTS[Math.floor(Math.random() * BOTS.length)];
        repo.addScore(g.id, null, bot, Math.floor(base * (0.45 + Math.random() * 0.6)));
      }
    });
  }
  if (repo.postCount() === 0) {
    [
      ['glitchwitch', 'lfg', 'Hexcrawler floor 212 wall remembered my dodge-roll spam and built a corridor with no left turns. I love/hate this game. Need 2 for a midnight run.'],
      ['noscope_nora', 'newbie', 'Posted my first Pulsebreak score today. It is bad. I am proud of it anyway. The calibration mode is actually incredible for learning rhythm.'],
      ['OkamiZero', 'strategy', 'Gridfall Obsidian League tip: stop protecting the center ring. Let it burn, control ring two. You are welcome.'],
      ['MiraNova', 'newbie', 'To whoever queued with me in Shardstorm newbie lobby and spent 10 min teaching me to slide-jump: the grid does not deserve you. GG.'],
      ['PXL_Reaper', 'clips', 'Apex Null secret boss has a 3-frame window on the parry. Three. Frames. I have footage and trust issues.'],
      ['aether_monk', 'general', 'Hot take: LUMEN chamber 218 is the best puzzle ever shipped. No timer. No score. Just you and one impossible beam of light.'],
    ].forEach(([bot, tag, body]) => repo.createPost(null, bot, tag, body));
  }
}
seed();

/* ------------------------------------------------------------ HELPERS */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function hashPass(pass, salt) {
  return crypto.scryptSync(pass, salt, 32).toString('hex');
}
function levelFor(xp) { return Math.max(1, Math.floor(Math.sqrt(xp / 60)) + 1); }
function badgesFor(u, stats) {
  const b = [];
  if (u.xp >= 30) b.push({ icon: '⚡', name: 'Jacked In', desc: 'Earned first XP' });
  if (stats.scores >= 1) b.push({ icon: '⟁', name: 'On The Board', desc: 'Posted a score' });
  if (stats.scores >= 5) b.push({ icon: '☄', name: 'Grinder', desc: '5+ scores posted' });
  if (stats.posts >= 1) b.push({ icon: '✉', name: 'First Transmission', desc: 'Posted in the hub' });
  if (u.xp >= 500) b.push({ icon: '♛', name: 'Vault Royalty', desc: '500+ XP' });
  if (levelFor(u.xp) >= 5) b.push({ icon: '✦', name: 'Ascendant', desc: 'Reached level 5' });
  return b;
}
function publicUser(u) {
  return { id: u.id, username: u.username, xp: u.xp, level: levelFor(u.xp), avatar: u.avatar, created_at: u.created_at };
}

/* ------------------------------------------------------------ APP */
const app = express();
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => { res.set('X-Powered-By', 'NEONVAULT-CORE'); next(); });

// auth middleware
function auth(required) {
  return (req, res, next) => {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    const sess = token ? repo.getSession(token) : null;
    req.user = sess ? repo.getUserById(sess.user_id) : null;
    if (required && !req.user) return res.status(401).json({ error: 'Authentication required. Jack in first.' });
    next();
  };
}

/* ---- AUTH ---- */
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !/^[a-zA-Z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: 'Username must be 3–20 chars: letters, numbers, underscore.' });
  if (!password || password.length < 6)
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  if (repo.getUserByName(username))
    return res.status(409).json({ error: 'That handle is already taken in the grid.' });
  const salt = crypto.randomBytes(16).toString('hex');
  const avatar = String(1 + Math.floor(Math.random() * 8)).padStart(2, '0');
  const id = repo.createUser(username, hashPass(password, salt), salt, avatar);
  repo.addXp(id, 30); // welcome XP
  const token = crypto.randomBytes(24).toString('hex');
  repo.createSession(token, id);
  res.status(201).json({ token, user: publicUser(repo.getUserById(id)) });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = username ? repo.getUserByName(username) : null;
  if (!u || hashPass(password || '', u.salt) !== u.pass_hash)
    return res.status(401).json({ error: 'Invalid credentials. The vault stays shut.' });
  const token = crypto.randomBytes(24).toString('hex');
  repo.createSession(token, u.id);
  res.json({ token, user: publicUser(u) });
});

app.post('/api/auth/logout', auth(true), (req, res) => {
  const token = req.headers.authorization.slice(7);
  repo.deleteSession(token);
  res.json({ ok: true });
});

app.get('/api/me', auth(true), (req, res) => {
  const u = req.user;
  const myScores = GAMES.map((g) => ({ game: g.title, gameId: g.id, best: repo.bestScore(g.id, u.id) }))
    .filter((s) => s.best != null && s.best > 0);
  const myPosts = repo.listPosts(200).filter((p) => p.name === u.username).length;
  const stats = { scores: myScores.length, posts: myPosts };
  res.json({ user: publicUser(u), bestScores: myScores, badges: badgesFor(u, stats),
    nextLevelXp: Math.pow(levelFor(u.xp), 2) * 60 });
});

/* ---- GAMES ---- */
app.get('/api/games', (req, res) => {
  let list = GAMES;
  const { genre, newbie, search } = req.query;
  if (genre && genre !== 'all') list = list.filter((g) => g.genre === genre);
  if (newbie === 'true') list = list.filter((g) => g.newbie);
  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter((g) => (g.title + g.tagline + g.desc + g.genre).toLowerCase().includes(q));
  }
  res.json(list);
});
app.get('/api/games/:id', (req, res) => {
  const g = GAMES.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).json({ error: 'Unknown game.' });
  res.json({ ...g, top3: repo.topScores(g.id, 3) });
});

/* ---- LEADERBOARDS ---- */
app.get('/api/games/:id/leaderboard', (req, res) => {
  const g = GAMES.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).json({ error: 'Unknown game.' });
  res.json({ game: { id: g.id, title: g.title, color: g.color }, entries: repo.topScores(g.id, 20) });
});
app.post('/api/games/:id/scores', auth(true), (req, res) => {
  const g = GAMES.find((x) => x.id === req.params.id);
  if (!g) return res.status(404).json({ error: 'Unknown game.' });
  const score = Math.floor(Number((req.body || {}).score));
  if (!Number.isFinite(score) || score <= 0 || score > 1e9)
    return res.status(400).json({ error: 'Score must be a positive number (≤ 1,000,000,000).' });
  repo.addScore(g.id, req.user.id, null, score);
  repo.addXp(req.user.id, 25);
  res.status(201).json({ ok: true, xpAwarded: 25, best: repo.bestScore(g.id, req.user.id) });
});

/* ---- COMMUNITY ---- */
app.get('/api/posts', auth(false), (req, res) => {
  const tag = req.query.tag;
  let posts = repo.listPosts(60);
  if (tag && tag !== 'all') posts = posts.filter((p) => p.tag === tag);
  res.json(posts.map((p) => ({ ...p, level: p.xp != null ? levelFor(p.xp) : null,
    liked: req.user ? repo.hasLiked(p.id, req.user.id) : false })));
});
app.post('/api/posts', auth(true), (req, res) => {
  const { body, tag } = req.body || {};
  const clean = String(body || '').trim();
  if (clean.length < 2 || clean.length > 500)
    return res.status(400).json({ error: 'Posts must be 2–500 characters.' });
  const okTags = ['general', 'newbie', 'lfg', 'clips', 'strategy'];
  const id = repo.createPost(req.user.id, null, okTags.includes(tag) ? tag : 'general', clean);
  repo.addXp(req.user.id, 15);
  res.status(201).json({ ok: true, id, xpAwarded: 15 });
});
app.post('/api/posts/:id/like', auth(true), (req, res) => {
  const id = Number(req.params.id);
  const p = repo.getPost(id);
  if (!p) return res.status(404).json({ error: 'Post not found.' });
  if (repo.hasLiked(id, req.user.id)) return res.status(409).json({ error: 'Already boosted.' });
  repo.like(id, req.user.id);
  res.json({ ok: true });
});

/* ---- ACADEMY ---- */
app.get('/api/academy/guides', (req, res) => res.json(GUIDES));
app.get('/api/academy/glossary', (req, res) =>
  res.json(GLOSSARY.map(([term, def]) => ({ term, def }))));

/* ---- STATS ---- */
app.get('/api/stats', (req, res) => {
  res.json({
    players: 2400132 + repo.userCount(),
    scoresToday: 8421 + repo.scoreCount(),
    posts: repo.postCount(),
    games: GAMES.length,
    engine: repo.kind,
    uptime: Math.floor(process.uptime()),
  });
});

/* ---- STATIC FRONTEND ---- */
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'No such endpoint in the grid.' });
  res.status(404).sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log('┌─────────────────────────────────────────────┐');
  console.log('│  NEONVAULT CORE ONLINE                      │');
  console.log(`│  http://localhost:${PORT}                      │`);
  console.log(`│  storage engine : ${repo.kind.padEnd(26)}│`);
  console.log('└─────────────────────────────────────────────┘');
});
