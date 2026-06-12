# NEONVAULT — Full-Stack Gaming Platform

A dark, purple-neon, multi-sub-site gaming platform with a real backend. Built for gamers **and** total newbies.

## Run it

```bash
cd neonvault-platform
npm install
npm start
```

Then open **http://localhost:4242**

Requires Node.js 18+ (uses SQLite automatically on Node 22+, falls back to a JSON datastore on older versions — zero native dependencies either way).

## Sub-sites

| Route | Sub-site | What it does |
|---|---|---|
| `/` | Home | Three.js 3D wireframe vortex hero, giant live analog + digital clock, live platform telemetry from the API |
| `/games` | The Vault | 9-game library — genre filters, live search, "newbie friendly" filter, detail modals with live top-3 |
| `/leaderboards` | Boards | Per-game top-20 tables, Chart.js score distribution, auto-refresh every 10s, post your own scores (+25 XP) |
| `/academy` | Newbie Academy | 3-track skill path (Start Here → Skill Up → Go Ranked), expandable guides, 24-term searchable jargon decoder |
| `/community` | Hub | Live post feed with channels (general/newbie/LFG/clips/strategy), boosts, composer (+15 XP), auto-refresh |
| `/profile` | Pilot Console | Register/login (scrypt-hashed passwords, bearer-token sessions), XP bar, level math, badge wall, personal-best chart |

## Backend (Express)

- `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/me`
- `GET /api/games` (genre/newbie/search filters) · `GET /api/games/:id`
- `GET /api/games/:id/leaderboard` · `POST /api/games/:id/scores` (auth)
- `GET /api/posts` · `POST /api/posts` (auth) · `POST /api/posts/:id/like` (auth)
- `GET /api/academy/guides` · `GET /api/academy/glossary` · `GET /api/stats`

XP system: scores +25, posts +15, signup +30. Level = ⌊√(XP/60)⌋+1. Six unlockable badges.
Data persists in `data/` (SQLite file or JSON). Seeded with bot leaderboards and starter posts on first boot.

## Plugins (vendored — no CDN, works offline)

GSAP 3 + ScrollTrigger (scroll animations) · Three.js r128 (3D hero) · Chart.js 4 (leaderboard + profile charts) · Orbitron/Rajdhani/Share Tech Mono fonts — all self-hosted in `public/vendor/`, so the site has zero external dependencies at runtime and still works with no internet.
