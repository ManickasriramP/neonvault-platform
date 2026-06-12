/* ============================================================
   NEONVAULT — shared frontend core
   API client • auth/session • nav shell • cursor • starfield
   parallax • toasts • reveal animations (GSAP-aware)
   ============================================================ */
'use strict';

/* ---------------- API client ---------------- */
const NV = {
  token: localStorage.getItem('nv_token') || null,
  user: JSON.parse(localStorage.getItem('nv_user') || 'null'),

  async api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    const res = await fetch('/api' + path, { ...opts, headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined });
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      const msg = (data && data.error) || ('Request failed (' + res.status + ')');
      if (res.status === 401 && this.token) this.clearSession();
      throw new Error(msg);
    }
    return data;
  },

  setSession(token, user) {
    this.token = token; this.user = user;
    localStorage.setItem('nv_token', token);
    localStorage.setItem('nv_user', JSON.stringify(user));
    this.renderSession();
  },
  clearSession() {
    this.token = null; this.user = null;
    localStorage.removeItem('nv_token'); localStorage.removeItem('nv_user');
    this.renderSession();
  },

  toast(msg, kind = 'ok', kicker = 'SYSTEM') {
    const box = document.getElementById('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'err' ? ' err' : kind === 'xp' ? ' xp' : '');
    el.innerHTML = '<span class="t-k">// ' + kicker + '</span>' + msg;
    box.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .4s'; }, 3400);
    setTimeout(() => el.remove(), 3900);
  },

  esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; },

  timeago(iso) {
    const t = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
    const s = Math.max(1, (Date.now() - t.getTime()) / 1000);
    if (s < 60) return Math.floor(s) + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  },

  renderSession() {
    const slot = document.getElementById('sessionSlot');
    if (!slot) return;
    if (this.user) {
      slot.innerHTML = '<a id="navUser" href="/profile">' +
        this.esc(this.user.username) + ' <span class="lv">LV.' + (this.user.level || 1) + '</span></a>';
    } else {
      slot.innerHTML = '<a id="navUser" href="/profile">JACK IN ▸</a>';
    }
  },
};

/* ---------------- shell injection ---------------- */
(function buildShell() {
  const page = document.body.getAttribute('data-page') || '';
  const links = [
    ['home', '/', 'Home'], ['games', '/games', 'Vault'], ['boards', '/leaderboards', 'Boards'],
    ['academy', '/academy', 'Academy'], ['hub', '/community', 'Hub'], ['profile', '/profile', 'Profile'],
  ];
  const nav = document.createElement('nav');
  nav.className = 'nv';
  nav.innerHTML =
    '<a class="brand" href="/"><span class="dot"></span>NEONVAULT</a>' +
    '<div class="links" id="navLinks">' +
    links.map(([id, href, label]) =>
      '<a href="' + href + '" class="' + (id === page ? 'active' : '') + '">' + label + '</a>').join('') +
    '</div>' +
    '<div class="session"><span id="navClock">00:00:00</span><span id="sessionSlot"></span>' +
    '<button id="burger">≡</button></div>';
  document.body.prepend(nav);

  ['stars', ''].forEach(() => {});
  const amb = document.createElement('div');
  amb.innerHTML = '<canvas id="stars"></canvas>' +
    '<div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div>' +
    '<div class="scanlines"></div><div class="vignette"></div><div id="progress"></div>' +
    '<div id="cursor"></div><div id="cursorTrail"></div><div id="toasts"></div>';
  while (amb.firstChild) document.body.appendChild(amb.firstChild);

  document.getElementById('burger').addEventListener('click', () =>
    document.getElementById('navLinks').classList.toggle('open'));
  NV.renderSession();
})();

/* ---------------- nav clock ---------------- */
(function clock() {
  const el = document.getElementById('navClock');
  const pad = (n) => String(n).padStart(2, '0');
  setInterval(() => {
    const d = new Date();
    el.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }, 500);
})();

/* ---------------- custom cursor ---------------- */
(function cursor() {
  const cur = document.getElementById('cursor'), trail = document.getElementById('cursorTrail');
  let mx = innerWidth / 2, my = innerHeight / 2, tx = mx, ty = my;
  document.addEventListener('mousemove', (e) => {
    mx = e.clientX; my = e.clientY;
    cur.style.left = mx + 'px'; cur.style.top = my + 'px';
  });
  (function loop() {
    tx += (mx - tx) * 0.18; ty += (my - ty) * 0.18;
    trail.style.left = tx + 'px'; trail.style.top = ty + 'px';
    requestAnimationFrame(loop);
  })();
  document.addEventListener('mouseover', (e) => {
    if (e.target.closest('a,button,.hoverable,input,select,textarea,label')) cur.classList.add('hot');
    else cur.classList.remove('hot');
  });
})();

/* ---------------- starfield + parallax ---------------- */
(function ambient() {
  const cv = document.getElementById('stars'), ctx = cv.getContext('2d');
  const stars = [];
  const resize = () => { cv.width = innerWidth; cv.height = innerHeight; };
  resize(); addEventListener('resize', resize);
  for (let i = 0; i < 140; i++)
    stars.push({ x: Math.random(), y: Math.random(), z: Math.random() * 0.8 + 0.2, tw: Math.random() * Math.PI * 2 });

  let nmx = 0, nmy = 0, scY = 0;
  document.addEventListener('mousemove', (e) => {
    nmx = (e.clientX / innerWidth - 0.5) * 2; nmy = (e.clientY / innerHeight - 0.5) * 2;
  });
  const blobs = document.querySelectorAll('.blob');
  const depths = [22, -30, 40];
  const prog = document.getElementById('progress');

  (function frame(t) {
    scY = window.scrollY || 0;
    const max = document.documentElement.scrollHeight - innerHeight;
    prog.style.width = (max > 0 ? (scY / max * 100) : 0) + '%';
    ctx.clearRect(0, 0, cv.width, cv.height);
    for (const s of stars) {
      const par = (scY * 0.18 * s.z) % cv.height;
      const y = (s.y * cv.height - par + cv.height) % cv.height;
      const x = s.x * cv.width + Math.sin(t / 2400 + s.tw) * 8 * s.z;
      const a = 0.25 + 0.75 * Math.abs(Math.sin(t / 900 + s.tw));
      ctx.beginPath();
      ctx.fillStyle = 'rgba(216,180,254,' + (a * s.z).toFixed(3) + ')';
      ctx.shadowColor = '#a855f7'; ctx.shadowBlur = 8 * s.z;
      ctx.arc(x, y, s.z * 1.8, 0, Math.PI * 2); ctx.fill();
    }
    blobs.forEach((b, i) => {
      const d = depths[i] || 20;
      b.style.transform = 'translate3d(' + (nmx * d) + 'px,' + (nmy * d - scY * d * 0.004) + 'px,0)';
    });
    document.querySelectorAll('[data-mouse]').forEach((el) => {
      const m = parseFloat(el.getAttribute('data-mouse'));
      el.style.transform = 'translate3d(' + (nmx * m) + 'px,' + (nmy * m) + 'px,0)';
    });
    requestAnimationFrame(frame);
  })(0);
})();

/* ---------------- reveal: GSAP if loaded, IO fallback ---------------- */
(function reveals() {
  const els = document.querySelectorAll('.reveal');
  if (window.gsap && window.ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    els.forEach((el) => {
      el.classList.add('on'); // let GSAP own the animation
      gsap.fromTo(el, { y: 60, opacity: 0 },
        { y: 0, opacity: 1, duration: 1, ease: 'power3.out',
          scrollTrigger: { trigger: el, start: 'top 85%' } });
    });
  } else {
    const io = new IntersectionObserver((es) => es.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('on'); io.unobserve(en.target); }
    }), { threshold: 0.15 });
    els.forEach((el) => io.observe(el));
  }
})();

/* ---------------- card tilt ---------------- */
document.addEventListener('mousemove', (e) => {
  const card = e.target.closest('.gcard');
  document.querySelectorAll('.gcard').forEach((c) => { if (c !== card) c.style.transform = ''; });
  if (!card) return;
  const r = card.getBoundingClientRect();
  const rx = ((e.clientY - r.top) / r.height - 0.5) * -8;
  const ry = ((e.clientX - r.left) / r.width - 0.5) * 8;
  card.style.transform = 'perspective(700px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg) translateY(-8px)';
});
