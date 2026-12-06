/* ============================================================
   WATCH & EARN PRO — app.js
   Plain-JS SPA. Hash routing. Talks to the /api backend.
   Token in localStorage. No build step, no dependencies.
   ============================================================ */
'use strict';

/* ---------------- State ---------------- */
var state = {
  token: localStorage.getItem('wep_token') || null,
  adminToken: localStorage.getItem('wep_admin_token') || null,
  user: null, me: null, wallet: null,
  lang: 'en',
  theme: localStorage.getItem('wep_theme') || 'dark',
  sound: localStorage.getItem('wep_sound') !== '0',
  config: { googleClientId: null, appName: 'Watch & Earn Pro' },
  adsStatus: null, ad: null, gameCleanup: null, flow: null,
  notifCount: 0
};

/* ---------------- Tiny helpers ---------------- */
function el(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function t(key, vars) {
  var dict = (window.LOCALES && (window.LOCALES[state.lang] || window.LOCALES.en)) || {};
  var s = dict[key] || (window.LOCALES && window.LOCALES.en[key]) || key;
  if (vars) Object.keys(vars).forEach(function (k) { s = s.replace('{' + k + '}', vars[k]); });
  return s;
}
function fmt(n) { return (Number(n) || 0).toLocaleString('en-IN'); }
function fmtDate(s) {
  if (!s) return '';
  var d = new Date(s);
  return isNaN(d) ? String(s) : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function asArray(res, key) {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res[key])) return res[key];
  return [];
}
function coinIc() { return '<span class="coin-ic" aria-hidden="true">₹</span>'; }

var toastTimer = null;
function toast(msg) {
  var box = el('toast');
  box.textContent = msg; box.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { box.classList.add('hidden'); }, 3400);
}
function spin(on) { el('spinner').classList.toggle('hidden', !on); }

function confirmModal(title, body, okLabel) {
  return new Promise(function (resolve) {
    el('modal-title').textContent = title;
    el('modal-body').textContent = body;
    el('modal-ok').textContent = okLabel || 'OK';
    el('modal-cancel').textContent = t('cancel');
    el('modal').classList.remove('hidden');
    function done(v) {
      el('modal').classList.add('hidden');
      el('modal-ok').onclick = el('modal-cancel').onclick = null;
      resolve(v);
    }
    el('modal-ok').onclick = function () { done(true); };
    el('modal-cancel').onclick = function () { done(false); };
  });
}

/* ---------------- API layer ---------------- */
function api(path, opts) {
  opts = opts || {};
  var headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  if (opts.headers) Object.assign(headers, opts.headers);
  spin(true);
  return fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }).then(function (res) {
    return res.text().then(function (txt) {
      var data = {};
      try { data = txt ? JSON.parse(txt) : {}; } catch (e) { data = { message: txt }; }
      if (res.status === 401 && state.token && path !== '/auth/login-password') {
        logout(false);
        throw new Error(data.message || 'Session expired. Please login again.');
      }
      if (!res.ok) {
        var err = new Error(data.message || data.error || ('Request failed (' + res.status + ')'));
        err.status = res.status; err.code = data.error || data.code; err.data = data;
        throw err;
      }
      return data;
    });
  }).finally(function () { spin(false); });
}
function adminApi(path, opts) {
  opts = opts || {};
  opts.headers = Object.assign({}, opts.headers || {});
  if (state.adminToken) opts.headers.Authorization = 'Bearer ' + state.adminToken;
  var saved = state.token; state.token = null; // avoid user-token 401 handler mixups
  return api(path, opts).catch(function (e) {
    if (e.status === 401) { state.adminToken = null; localStorage.removeItem('wep_admin_token'); }
    throw e;
  }).finally(function () { state.token = saved; });
}
function errMsg(e) { return (e && e.message) || t('error'); }

/* ---------------- Session ---------------- */
function setSession(token, user) {
  state.token = token; state.user = user || null;
  if (token) localStorage.setItem('wep_token', token);
  else localStorage.removeItem('wep_token');
  syncChrome();
}
function logout(notify) {
  setSession(null, null); state.me = null; state.wallet = null;
  if (location.hash !== '#/login') location.hash = '#/login';
  if (notify !== false) route();
}
function refreshMe() {
  if (!state.token) return Promise.resolve(null);
  return api('/me').then(function (res) {
    state.me = res; state.user = res.user || state.user;
    renderAnnouncement(); refreshNotifBadge(); syncChrome();
    return res;
  }).catch(function () { return null; });
}
function renderAnnouncement() {
  var box = el('announcement');
  var a = state.me && state.me.announcement;
  if (a && (a.text || a.title || typeof a === 'string')) {
    var txt = typeof a === 'string' ? a : [a.title, a.text || a.body].filter(Boolean).join(' — ');
    box.innerHTML = '<b>' + esc(t('announcement')) + ':</b> ' + esc(txt);
    box.classList.remove('hidden');
  } else box.classList.add('hidden');
}
function refreshNotifBadge() {
  if (!state.token) return;
  api('/notifications').then(function (res) {
    var list = asArray(res, 'notifications');
    state.notifCount = list.filter(function (n) { return !(n.read || n.isRead); }).length;
    var b = el('bell-badge');
    if (b) { b.textContent = state.notifCount; b.classList.toggle('hidden', !state.notifCount); }
  }).catch(function () { /* badge is best-effort */ });
}

/* ---------------- Chrome (nav / theme / lang) ---------------- */
function syncChrome() {
  /* Bottom nav (2026-12-06 restore): login ke baad dikhao, active tab highlight karo. */
  var nav = el('bottomnav');
  if (!nav) return;
  var page = (location.hash || '#/home').replace(/^#\//, '').split('/')[0] || 'home';
  var show = !!state.token && page !== 'admin' && page !== 'login';
  nav.classList.toggle('hidden', !show);
  if (show) {
    var key = page === 'play' ? 'ads' : (page === 'game' ? 'games' : page);
    nav.querySelectorAll('a[data-nav]').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-nav') === key);
    });
  }
}
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  el('icon-sun').classList.toggle('hidden', state.theme !== 'dark');
  el('icon-moon').classList.toggle('hidden', state.theme === 'dark');
}
function applyLang() {
  document.querySelectorAll('[data-i18n]').forEach(function (n) {
    n.textContent = t(n.getAttribute('data-i18n'));
  });
  document.documentElement.lang = state.lang === 'en' ? 'en' : state.lang;
}
function initChrome() {
  /* Simplified chrome: theme toggle only. Language is fixed to English. */
  var themeBtn = el('btn-theme');
  if (themeBtn) themeBtn.addEventListener('click', function () {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('wep_theme', state.theme); applyTheme();
  });
  window.addEventListener('hashchange', route);
  applyTheme(); applyLang();
}

/* ---------------- Config + Google ---------------- */
function loadConfig() {
  var meta = document.querySelector('meta[name="google-client-id"]');
  if (meta && meta.content) state.config.googleClientId = meta.content;
  return fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; })
    .then(function (cfg) {
      if (cfg) {
        if (cfg.googleClientId) state.config.googleClientId = cfg.googleClientId;
        if (cfg.appName) state.config.appName = cfg.appName;
      }
    }).catch(function () { /* config is optional */ });
}
var gisLoaded = null;
function loadGIS() {
  if (window.google && google.accounts) return Promise.resolve();
  if (gisLoaded) return gisLoaded;
  gisLoaded = new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
  return gisLoaded;
}
function googleSignIn() {
  if (!state.config.googleClientId) { toast(t('google_not_configured')); return; }
  loadGIS().then(function () {
    google.accounts.id.initialize({
      client_id: state.config.googleClientId,
      callback: function (resp) {
        api('/auth/google', { method: 'POST', body: { credential: resp.credential } })
          .then(function (res) {
            setSession(res.token, res.user);
            toast(t('success'));
            location.hash = '#/home'; refreshMe();
          })
          .catch(function (e) {
            if (e.status === 501 || e.code === 'google_not_configured') toast(t('google_not_configured'));
            else toast(errMsg(e));
          });
      }
    });
    google.accounts.id.prompt();
  }).catch(function () { toast(t('google_not_configured')); });
}

/* ============================================================
   VIEWS
   ============================================================ */
function view(html) { el('view').innerHTML = html; window.scrollTo(0, 0); syncChrome(); }

/* ---------- 1. Login / Register ---------- */
function vLogin() {
  var ref = new URLSearchParams(location.search).get('ref') ||
            sessionStorage.getItem('wep_ref') || '';
  if (ref) sessionStorage.setItem('wep_ref', ref);
  view(
    '<div class="hero center">' +
      '<div style="font-size:3rem">🪙</div>' +
      '<h1>' + esc(t('appName')) + '</h1>' +
      '<p class="muted">' + esc(t('tagline')) + '</p>' +
    '</div>' +
    '<div class="card">' +
      '<h2>' + esc(t('login_title')) + '</h2>' +
      '<p class="muted">' + esc(t('login_sub')) + '</p>' +
      '<div id="auth-step-mobile">' +
        '<div class="field"><label for="f-mobile">' + esc(t('mobile_label')) + '</label>' +
        '<input id="f-mobile" inputmode="numeric" autocomplete="tel" maxlength="10" placeholder="9876543210"></div>' +
        '<div id="auth-err" class="error-text hidden"></div>' +
        '<button id="btn-otp" class="btn btn-gold btn-big">' + esc(t('send_otp')) + '</button>' +
      '</div>' +
      '<div id="auth-step-otp" class="hidden">' +
        '<div id="dev-box" class="dev-box hidden"><div>' + esc(t('dev_otp_box')) + '</div><div class="otp" id="dev-otp"></div></div>' +
        '<div class="field"><label>' + esc(t('otp_label')) + '</label>' +
        '<div class="otp-row">' +
          '<input maxlength="1" inputmode="numeric"><input maxlength="1" inputmode="numeric">' +
          '<input maxlength="1" inputmode="numeric"><input maxlength="1" inputmode="numeric">' +
          '<input maxlength="1" inputmode="numeric"><input maxlength="1" inputmode="numeric">' +
        '</div></div>' +
        '<div class="field" id="f-name-wrap"><label for="f-name">' + esc(t('name_label')) + '</label>' +
        '<input id="f-name" autocomplete="name" placeholder="e.g. Rahul Kumar"></div>' +
        '<div class="field"><label for="f-ref">' + esc(t('referral_optional')) + '</label>' +
        '<input id="f-ref" value="' + esc(ref) + '" placeholder="ABCD12"></div>' +
        '<div id="otp-err" class="error-text hidden"></div>' +
        '<button id="btn-verify" class="btn btn-gold btn-big">' + esc(t('verify_otp')) + '</button>' +
        '<button id="btn-change-mobile" class="link-btn">' + esc(t('back_to_login')) + '</button>' +
      '</div>' +
      '<div class="divider">' + esc(t('or')) + '</div>' +
      '<button id="btn-google" class="btn btn-google btn-big">' +
        '<svg width="20" height="20" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>' +
        esc(t('google_btn')) + '</button>' +
      '<div class="center" style="margin-top:14px">' +
        '<button id="btn-pw-toggle" class="link-btn">' + esc(t('password_login')) + '</button>' +
      '</div>' +
      '<div id="pw-box" class="hidden">' +
        '<div class="field"><label for="f-pw-mobile">' + esc(t('mobile_label')) + '</label>' +
        '<input id="f-pw-mobile" inputmode="numeric" maxlength="10"></div>' +
        '<div class="field"><label for="f-pw">' + esc(t('password_label')) + '</label>' +
        '<input id="f-pw" type="password" autocomplete="current-password"></div>' +
        '<div id="pw-err" class="error-text hidden"></div>' +
        '<button id="btn-pw-login" class="btn btn-big">' + esc(t('login_btn')) + '</button>' +
        '<div class="center"><button id="btn-forgot" class="link-btn">' + esc(t('forgot_password')) + '</button></div>' +
      '</div>' +
      '<div id="reset-box" class="hidden">' +
        '<h3>' + esc(t('reset_title')) + '</h3>' +
        '<div class="field"><label for="f-rs-mobile">' + esc(t('mobile_label')) + '</label>' +
        '<input id="f-rs-mobile" inputmode="numeric" maxlength="10"></div>' +
        '<button id="btn-rs-otp" class="btn btn-big">' + esc(t('send_otp')) + '</button>' +
        '<div id="rs-dev" class="dev-box hidden" style="margin-top:12px"><div>' + esc(t('dev_otp_box')) + '</div><div class="otp" id="rs-dev-otp"></div></div>' +
        '<div class="field" style="margin-top:12px"><label for="f-rs-otp">' + esc(t('otp_label')) + '</label>' +
        '<input id="f-rs-otp" inputmode="numeric" maxlength="6"></div>' +
        '<div class="field"><label for="f-rs-pw">' + esc(t('new_password')) + '</label>' +
        '<input id="f-rs-pw" type="password" autocomplete="new-password"></div>' +
        '<div id="rs-err" class="error-text hidden"></div>' +
        '<button id="btn-rs-submit" class="btn btn-gold btn-big">' + esc(t('reset_btn')) + '</button>' +
      '</div>' +
    '</div>'
  );

  function showErr(id, e) { var n = el(id); n.textContent = errMsg(e); n.classList.remove('hidden'); }
  function validMobile(v) { return /^[6-9]\d{9}$/.test(v); }

  el('btn-otp').addEventListener('click', function () {
    var mobile = el('f-mobile').value.trim();
    if (!validMobile(mobile)) { showErr('auth-err', new Error('Please enter a valid 10-digit Indian mobile number.')); return; }
    api('/auth/request-otp', { method: 'POST', body: { mobile: mobile } }).then(function (res) {
      el('auth-step-mobile').classList.add('hidden');
      el('auth-step-otp').classList.remove('hidden');
      if (res.devMode && res.devOtp) {
        el('dev-otp').textContent = res.devOtp;
        el('dev-box').classList.remove('hidden');
      }
      var first = document.querySelector('.otp-row input'); if (first) first.focus();
    }).catch(function (e) { showErr('auth-err', e); });
  });
  document.querySelectorAll('.otp-row input').forEach(function (inp, i, all) {
    inp.addEventListener('input', function () {
      inp.value = inp.value.replace(/\D/g, '').slice(0, 1);
      if (inp.value && i < all.length - 1) all[i + 1].focus();
    });
    inp.addEventListener('keydown', function (ev) {
      if (ev.key === 'Backspace' && !inp.value && i > 0) all[i - 1].focus();
    });
  });
  el('btn-change-mobile').addEventListener('click', function () {
    el('auth-step-otp').classList.add('hidden');
    el('auth-step-mobile').classList.remove('hidden');
  });
  el('btn-verify').addEventListener('click', function () {
    var otp = Array.prototype.map.call(document.querySelectorAll('.otp-row input'), function (i) { return i.value; }).join('');
    var body = { mobile: el('f-mobile').value.trim(), otp: otp };
    var name = el('f-name').value.trim(); if (name) body.name = name;
    var rc = el('f-ref').value.trim(); if (rc) body.referralCode = rc;
    if (otp.length < 4) { showErr('otp-err', new Error('Please enter the full OTP.')); return; }
    api('/auth/verify-otp', { method: 'POST', body: body }).then(function (res) {
      setSession(res.token, res.user);
      sessionStorage.removeItem('wep_ref');
      toast(t('success'));
      location.hash = '#/home'; refreshMe();
    }).catch(function (e) { showErr('otp-err', e); });
  });
  el('btn-google').addEventListener('click', googleSignIn);
  el('btn-pw-toggle').addEventListener('click', function () { el('pw-box').classList.toggle('hidden'); });
  el('btn-pw-login').addEventListener('click', function () {
    api('/auth/login-password', { method: 'POST', body: {
      mobile: el('f-pw-mobile').value.trim(), password: el('f-pw').value
    }}).then(function (res) {
      setSession(res.token, res.user); toast(t('success'));
      location.hash = '#/home'; refreshMe();
    }).catch(function (e) { showErr('pw-err', e); });
  });
  el('btn-forgot').addEventListener('click', function () { el('reset-box').classList.toggle('hidden'); });
  el('btn-rs-otp').addEventListener('click', function () {
    var mobile = el('f-rs-mobile').value.trim();
    if (!validMobile(mobile)) { showErr('rs-err', new Error('Please enter a valid 10-digit mobile number.')); return; }
    api('/auth/request-otp', { method: 'POST', body: { mobile: mobile, purpose: 'reset' } }).then(function (res) {
      if (res.devMode && res.devOtp) {
        el('rs-dev-otp').textContent = res.devOtp;
        el('rs-dev').classList.remove('hidden');
      }
      toast(t('success'));
    }).catch(function (e) { showErr('rs-err', e); });
  });
  el('btn-rs-submit').addEventListener('click', function () {
    api('/auth/reset-password', { method: 'POST', body: {
      mobile: el('f-rs-mobile').value.trim(),
      otp: el('f-rs-otp').value.trim(),
      newPassword: el('f-rs-pw').value
    }}).then(function () {
      toast(t('success') + ' ' + t('password_login'));
      el('reset-box').classList.add('hidden');
    }).catch(function (e) { showErr('rs-err', e); });
  });
}

/* ---------- 2. Home Dashboard ---------- */
function coinCard(label, value, wide) {
  return '<div class="coin-card' + (wide ? ' wide' : '') + '"><div class="label">' + coinIc() + ' ' +
    esc(label) + '</div><div class="value">' + fmt(value) + '</div></div>';
}
/* ============================================================
   LEVELS FLOW (owner spec): Ad dekho → 2–3 personal sawal →
   phir ad → … 2 ads + unke sawal rounds = 1 level complete.
   Sawal = personal/preference (survey style), koi sahi/galat
   jawab nahi — koi bhi option chunna = jawab diya.
   Level badhne par sawal zyada detailed/specific hote hain.
   Coins SIRF existing /ads/complete flow se milte hain (ad ke
   baad); sawal sirf aage badhne ka gate hain.
   ============================================================ */
var TOTAL_LEVELS = 12;
var ADS_PER_LEVEL = 2; // level rule: 2 verified ads, each followed by a question round

function questionsPerRound(level) { return level <= 3 ? 2 : 3; }

/* Difficulty = level ke hisaab se sawal kitne detailed hain.
   tier 0: Level 1–2  — bahut simple (pasandeeda color/khana)
   tier 1: Level 3–4  — roz-marra ki cheezein (kapde, phone, gaadi)
   tier 2: Level 5–8  — thode specific (brand, kitni baar, kitne ghante)
   tier 3: Level 9–12 — sabse detailed (aadat, kharcha, sapne, nazdeeki pasand) */
function tierForLevel(level) {
  if (level <= 2) return 0;
  if (level <= 4) return 1;
  if (level <= 8) return 2;
  return 3;
}

var QUESTION_POOL = [
  /* ---- tier 0: bahut simple ---- */
  { tier: 0, q: 'Aapko kaun sa color sabse zyada pasand hai?', opts: ['Laal', 'Neela', 'Hara', 'Kaala'] },
  { tier: 0, q: 'Aapko kaun sa khana sabse zyada pasand hai?', opts: ['Biryani', 'Pizza', 'Ghar ka khana', 'Chaat'] },
  { tier: 0, q: 'Aap chai pasand karte ho ya coffee?', opts: ['Chai', 'Coffee', 'Dono', 'Koi nahi'] },
  { tier: 0, q: 'Aapko kaun sa mausam sabse achha lagta hai?', opts: ['Sardi (Winter)', 'Garmi (Summer)', 'Baarish (Monsoon)', 'Basant (Spring)'] },
  { tier: 0, q: 'Aapko mithaas mein kya sabse zyada pasand hai?', opts: ['Gulab Jamun', 'Jalebi', 'Ice Cream', 'Chocolate'] },
  { tier: 0, q: 'Aap din mein kab khana sabse zyada enjoy karte ho?', opts: ['Subah ka nashta', 'Dopahar ka khana', 'Raat ka khana', 'Shaam ka snack'] },
  { tier: 0, q: 'Aapko kaun sa phal (fruit) sabse pasand hai?', opts: ['Aam', 'Kela', 'Seb', 'Angoor'] },
  { tier: 0, q: 'Aapko ghoomne ke liye kaun si jagah pasand hai?', opts: ['Pahad', 'Samundar (Beach)', 'Sheher', 'Gaon'] },
  { tier: 0, q: 'Aapko kaun sa din sabse achha lagta hai?', opts: ['Ravivar (Sunday)', 'Shukravar (Friday)', 'Shanivar (Saturday)', 'Sab din ek jaise'] },
  { tier: 0, q: 'Aapko peene mein kya sabse pasand hai?', opts: ['Thanda (Cold drink)', 'Nimbu pani', 'Lassi', 'Juice'] },
  /* ---- tier 1: roz-marra ---- */
  { tier: 1, q: 'Aapke paas kaun se kapde sabse zyada hain?', opts: ['T-shirt / Shirt', 'Jeans', 'Kurta', 'Traditional kapde'] },
  { tier: 1, q: 'Aapke paas kaun sa phone hai?', opts: ['Android phone', 'iPhone', 'Purana/basic phone', 'Do phone hain'] },
  { tier: 1, q: 'Aapke paas kaun si gaadi hai?', opts: ['Bike', 'Scooty', 'Car', 'Koi gaadi nahi'] },
  { tier: 1, q: 'Aapko kaun sa tyohar sabse zyada pasand hai?', opts: ['Diwali', 'Holi', 'Eid', 'Christmas'] },
  { tier: 1, q: 'Aapko kaun sa khel (sport) sabse pasand hai?', opts: ['Cricket', 'Football', 'Kabaddi', 'Khel pasand nahi'] },
  { tier: 1, q: 'Aapko kaisi filmein (movies) pasand hain?', opts: ['Action', 'Comedy', 'Romantic', 'Drama'] },
  { tier: 1, q: 'Aap subah jaldi uthne wale ho ya raat ko jagna pasand hai?', opts: ['Subah jaldi uthna', 'Raat ko jagna', 'Dono chal jata hai', 'Neend sabse pyari'] },
  { tier: 1, q: 'Aapko sheher mein rehna pasand hai ya gaon mein?', opts: ['Sheher', 'Gaon', 'Dono achhe hain', 'Chhota kasba'] },
  { tier: 1, q: 'Aapko kaun sa music sunna pasand hai?', opts: ['Bollywood gaane', 'Punjabi gaane', 'Purane gaane', 'English gaane'] },
  { tier: 1, q: 'Aapke paas koi pet (paaltu janwar) hai?', opts: ['Kutta', 'Billi', 'Koi pet nahi', 'Pet rakhna chahte hain'] },
  { tier: 1, q: 'Aap aksar kya pehenna pasand karte ho?', opts: ['Jeans + T-shirt', 'Shirt + Pant', 'Kurta-Pajama', 'Jo saamne aaye'] },
  { tier: 1, q: 'Aapko safar (travel) ke liye kya pasand hai?', opts: ['Train', 'Bus', 'Apni gaadi', 'Flight'] },
  /* ---- tier 2: thode specific ---- */
  { tier: 2, q: 'Aapke phone ka brand kaun sa hai?', opts: ['Samsung', 'Xiaomi / Redmi / Poco', 'Vivo / Oppo / Realme', 'iPhone / OnePlus / doosra'] },
  { tier: 2, q: 'Aapke paas kul kitne jodi jute (shoes) hain?', opts: ['1–2 jodi', '3–4 jodi', '5 ya zyada', 'Sirf chappal/sandal'] },
  { tier: 2, q: 'Aap mahine mein kitni baar bahar khana khate ho?', opts: ['Kabhi nahi', '1–2 baar', '3–5 baar', 'Har hafte kai baar'] },
  { tier: 2, q: 'Aap shopping kahan se karna pasand karte ho?', opts: ['Online (app se)', 'Bazaar / dukaan se', 'Dono', 'Shopping kam karte hain'] },
  { tier: 2, q: 'Aap roz phone kitne ghante chalate ho?', opts: ['2 ghante se kam', '2–4 ghante', '4–6 ghante', '6 ghante se zyada'] },
  { tier: 2, q: 'Aap sabse zyada kaun si app use karte ho?', opts: ['WhatsApp', 'YouTube', 'Instagram', 'Facebook'] },
  { tier: 2, q: 'Aapke paas kitne dost (friends) sabse kareeb hain?', opts: ['1–2', '3–5', 'Bahut saare', 'Dosti kam, family zyada'] },
  { tier: 2, q: 'Aap apne baal (hair style) kaise rakhte ho?', opts: ['Chhote baal', 'Lambe baal', 'Style wala cut', 'Jaise hain waise'] },
  { tier: 2, q: 'Aap khana banana jante ho?', opts: ['Haan, achha bana lete hain', 'Thoda bahut', 'Sirf chai/maggi', 'Bilkul nahi'] },
  { tier: 2, q: 'Aap mahine mein kitni filmein/series dekhte ho?', opts: ['1–2', '3–5', 'Har hafte ek', 'Roz dekhte hain'] },
  { tier: 2, q: 'Aap zyada kharcha kis par karte ho?', opts: ['Khana', 'Kapde', 'Phone/gadgets', 'Ghoomna'] },
  { tier: 2, q: 'Aapko kis tarah ke kapdon ka color zyada pasand hai?', opts: ['Halke rang (light)', 'Gehre rang (dark)', 'Safed/kaala classic', 'Rang-birange'] },
  /* ---- tier 3: sabse detailed ---- */
  { tier: 3, q: 'Agar aapko 10,000 rupaye mil jayein to pehle kya karoge?', opts: ['Naya phone/gadget', 'Kapde aur shopping', 'Ghar walon ko dunga', 'Bachat (saving) karunga'] },
  { tier: 3, q: 'Aap paise bachane (saving) mein kaise ho?', opts: ['Har mahine bachat karte hain', 'Kabhi kabhi', 'Kharcha ho jata hai', 'Bachat ki soch rahe hain'] },
  { tier: 3, q: 'Weekend par aapko kya karna sabse pasand hai?', opts: ['Ghar par aaram', 'Doston ke saath bahar', 'Family ke saath time', 'Ghoomna/phirna'] },
  { tier: 3, q: 'Aapke sapno ki sabse badi khwahish kya hai?', opts: ['Apna ghar', 'Apni car', 'Videsh yatra', 'Apna business'] },
  { tier: 3, q: 'Aap apne aap ko kaisa insaan mante ho?', opts: ['Shaant (calm)', 'Mazaakiya (funny)', 'Mehnati', 'Sapne dekhne wala'] },
  { tier: 3, q: 'Aapko kaam ke liye kya sabse zyada motivate karta hai?', opts: ['Paisa', 'Family', 'Apni pehchan', 'Nayi cheezein seekhna'] },
  { tier: 3, q: 'Agar aapko ek din ki chhutti mile to kya karoge?', opts: ['Poora din sona', 'Film/series dekhna', 'Ghoomne jana', 'Ghar ke kaam'] },
  { tier: 3, q: 'Aap apne doston mein kis baat ke liye mashhoor ho?', opts: ['Mazaak/hasane ke liye', 'Madad karne ke liye', 'Salah (advice) dene ke liye', 'Party dene ke liye'] },
  { tier: 3, q: 'Aapko apne phone mein sabse zyada kya important hai?', opts: ['Camera', 'Battery', 'Speed', 'Badi screen'] },
  { tier: 3, q: 'Aap aage chal kar kya banna/karna chahte ho?', opts: ['Naukri mein aage badhna', 'Apna kaam/business', 'Content creator banna', 'Abhi socha nahi'] },
  { tier: 3, q: 'Aap din ka sabse achha waqt kisey mante ho?', opts: ['Subah ki taazi hawa', 'Dopahar ka khana', 'Shaam ki chai', 'Raat ki shaanti'] },
  { tier: 3, q: 'Aapko tohfe (gift) mein kya milna sabse pasand hai?', opts: ['Paisa', 'Naye kapde', 'Gadget', 'Khana/mithaas'] }
];

/* ============================================================
   PROFILE-BASED SAWAL (owner spec): user pehle batata hai wo
   kya karta hai (student/job/business/kheti/ghar ka kaam) —
   phir automatic sawal USI ke hisaab se aate hain, general
   personal sawalon ke saath mix hokar (~aadhe profile wale,
   aadhe general). Student ke liye class band halka flavour
   deta hai (kuch sawal sirf kuch bands ke liye hain — `bands`).
   Tier ka matlab general pool jaisa hi hai: level badhne par
   sawal zyada detailed hote hain.
   ============================================================ */
var OCCUPATIONS = [
  { key: 'student', label: '🎓 Student (Padhai)' },
  { key: 'job', label: '💼 Job / Naukri' },
  { key: 'business', label: '🏪 Business / Apna Kaam' },
  { key: 'kheti', label: '🌾 Kheti (Farming)' },
  { key: 'ghar', label: '🏠 Ghar Ka Kaam' },
  { key: 'other', label: '✨ Kuch Aur' }
];
var CLASS_BANDS = [
  { key: 'c1-5', label: 'Class 1–5' },
  { key: 'c6-8', label: 'Class 6–8' },
  { key: 'c9-10', label: 'Class 9–10' },
  { key: 'c11-12', label: 'Class 11–12' },
  { key: 'college', label: 'College' }
];

var OCC_QUESTION_POOLS = {
  /* ---------- STUDENT ---------- */
  student: [
    { tier: 0, q: 'Aapko school mein kaun sa subject sabse zyada pasand hai?', opts: ['Maths', 'Science', 'Hindi', 'English'] },
    { tier: 0, q: 'Aap school kaise jate ho?', opts: ['Paidal', 'Cycle', 'School bus / van', 'Mummy-papa ke saath'] },
    { tier: 0, q: 'Aapke tiffin mein sabse pasand kya hota hai?', opts: ['Paratha', 'Sandwich', 'Maggi / pasta', 'Jo ghar se mile'] },
    { tier: 0, bands: ['c1-5', 'c6-8'], q: 'Bade hokar aap kya banna chahte ho?', opts: ['Teacher', 'Doctor', 'Police', 'Cricketer'] },
    { tier: 1, q: 'Aapko school mein sabse zyada kya achha lagta hai?', opts: ['Doston ke saath time', 'Khel (games period)', 'Padhai', 'Canteen ka khana'] },
    { tier: 1, q: 'Aap homework kab karte ho?', opts: ['School se aate hi', 'Shaam ko', 'Raat ko khane ke baad', 'Subah jaldi uthkar'] },
    { tier: 1, q: 'School/college ke baad aapko sabse pasand kya hai?', opts: ['Khelna', 'Mobile / TV', 'Doston ke saath ghoomna', 'Aaram / sona'] },
    { tier: 2, q: 'Exam ki taiyari aap kaise karte ho?', opts: ['Roz thoda-thoda padhkar', 'Exam se pehle zor se', 'Doston ke saath group study', 'Sirf class notes se'] },
    { tier: 2, q: 'Aap roz padhai kitne ghante karte ho (school ke alawa)?', opts: ['1 ghante se kam', '1–2 ghante', '2–4 ghante', '4 ghante se zyada'] },
    { tier: 2, q: 'Aapko padhai mein sabse mushkil kya lagta hai?', opts: ['Yaad karna', 'Dhyaan (focus) lagana', 'Subah jaldi uthna', 'Homework pura karna'] },
    { tier: 2, bands: ['c11-12', 'college'], q: 'Aap aage kis line mein jana chahte ho?', opts: ['Science', 'Commerce', 'Arts', 'Abhi decide nahi'] },
    { tier: 3, bands: ['c6-8', 'c9-10', 'c11-12', 'college'], q: 'Bade hokar aap kya banna chahte ho?', opts: ['Doctor / Engineer', 'Teacher', 'Sarkari naukri', 'Cricketer / creator'] },
    { tier: 3, bands: ['college'], q: 'College ke baad aapka plan kya hai?', opts: ['Naukri', 'Aage padhai (PG)', 'Sarkari exam ki taiyari', 'Apna kaam / business'] }
  ],
  /* ---------- JOB / NAUKRI ---------- */
  job: [
    { tier: 0, q: 'Aap kaam par kaise jate ho?', opts: ['Bus / train', 'Apni bike / scooty', 'Paidal', 'Company ki gaadi / cab'] },
    { tier: 0, q: 'Aapko apne kaam mein sabse achha kya lagta hai?', opts: ['Achhi team', 'Samay par salary', 'Naya seekhna', 'Kaam ka mahaul'] },
    { tier: 1, q: 'Aapke kaam ki timing kaisi hai?', opts: ['Subah se shaam (9–5 type)', 'Shift wali duty', 'Raat ki shift', 'Samay fix nahi'] },
    { tier: 1, q: 'Aapko hafte mein chhutti kab milti hai?', opts: ['Ravivar (Sunday)', 'Shanivar–Ravivar', 'Beach hafte mein', 'Chhutti fix nahi'] },
    { tier: 1, q: 'Kaam ke beech mein aapko sabse zyada kya refresh karta hai?', opts: ['Chai break', 'Doston se baatein', 'Thoda sa walk', 'Mobile dekhna'] },
    { tier: 2, q: 'Aap apni salary ka sabse bada hissa kis par kharch karte ho?', opts: ['Ghar ka kharcha', 'Kiraya (rent)', 'Bachat / loan EMI', 'Khana aur safar'] },
    { tier: 2, q: 'Aap salary mein se bachat (saving) kar pate ho?', opts: ['Har mahine pakka', 'Kabhi kabhi', 'Bahut mushkil se', 'Abhi shuru karna hai'] },
    { tier: 2, q: 'Kaam par boss/team ka mahaul kaisa hai?', opts: ['Bahut achha', 'Theek-thaak', 'Thoda strict', 'Bahut pressure wala'] },
    { tier: 3, q: 'Aage career mein aap kya chahte ho?', opts: ['Promotion', 'Behtar naukri', 'Apna business shuru karna', 'Yahi kaam aaram se'] },
    { tier: 3, q: 'Kaam ke baad shaam ko aapko sabse pasand kya hai?', opts: ['Family ke saath time', 'Doston ke saath bahar', 'Akele aaram', 'Kuch naya seekhna'] }
  ],
  /* ---------- BUSINESS ---------- */
  business: [
    { tier: 0, q: 'Aapka business/kaam kis cheez ka hai?', opts: ['Dukaan (shop)', 'Khana / hotel / dhaba', 'Online kaam', 'Service (repair, salon aadi)'] },
    { tier: 0, q: 'Aapke yahan sabse zyada graahak (customer) kab aate hain?', opts: ['Subah', 'Dopahar', 'Shaam', 'Raat'] },
    { tier: 1, q: 'Grahak sabse zyada payment kaise karte hain?', opts: ['Online (UPI)', 'Cash', 'Dono barabar', 'Udhaar bhi chalta hai'] },
    { tier: 1, q: 'Aapki dukaan/kaam kitne baje khulta hai?', opts: ['Subah 7–8 baje', '9–10 baje', 'Dopahar ko', 'Samay fix nahi'] },
    { tier: 2, q: 'Tyohar (festival) season mein aapki sale kaisi rehti hai?', opts: ['Bahut badh jati hai', 'Thodi badhti hai', 'Waise hi rehti hai', 'Kam ho jati hai'] },
    { tier: 2, q: 'Business mein sabse badi dikkat kya aati hai?', opts: ['Grahak kam aana', 'Paise / udhaar fasna', 'Saaman mehenga hona', 'Staff ki dikkat'] },
    { tier: 2, q: 'Aap apne business ki mashhoori (advertising) kaise karte ho?', opts: ['WhatsApp / status', 'Board / banner', 'Sirf pehchan se', 'Online social media'] },
    { tier: 3, q: 'Aage business ko lekar aapka sapna kya hai?', opts: ['Badi dukaan / dusri shaakha', 'Online sale badhana', 'Naya kaam shuru karna', 'Yahi aaram se chalana'] },
    { tier: 3, q: 'Aapke hisaab se achhe business ke liye sabse zaroori kya hai?', opts: ['Grahak ki seva', 'Sahi daam', 'Saaman ki quality', 'Mehnat aur samay'] }
  ],
  /* ---------- KHETI (FARMING) ---------- */
  kheti: [
    { tier: 0, q: 'Aapke khet mein abhi kaun si fasal hai?', opts: ['Gehun', 'Dhaan (chawal)', 'Ganna', 'Sabzi / dalhan'] },
    { tier: 0, q: 'Aapko kheti mein sabse achha kya lagta hai?', opts: ['Khuli hawa aur hariyali', 'Apne samay ka kaam', 'Fasal pakne ki khushi', 'Parivar ke saath kaam'] },
    { tier: 1, q: 'Is baar baarish kaisi hui hai aapke yahan?', opts: ['Bahut achhi', 'Theek-thaak', 'Kam hui', 'Zyada hokar nuksaan'] },
    { tier: 1, q: 'Aapke paas kaun se jaanwar hain?', opts: ['Gaay / bhains', 'Bakra / bakri', 'Dono', 'Koi jaanwar nahi'] },
    { tier: 2, q: 'Aap apni fasal sabse zyada kahan bechte ho?', opts: ['Mandi mein', 'Gaon mein hi', 'Bichauliye ko', 'Seedha dukaan / company ko'] },
    { tier: 2, q: 'Kheti mein sabse badi dikkat kya aati hai?', opts: ['Baarish kam / zyada', 'Khaad-beej mehenga', 'Keede / bimari', 'Mazdoor milna'] },
    { tier: 2, q: 'Aap khet mein paani (sinchai) kaise karte ho?', opts: ['Nahar', 'Tube-well / boring', 'Baarish par nirbhar', 'Drip / sprinkler'] },
    { tier: 3, q: 'Aapko mandi ke bhaav (rate) ki jaankari kaise milti hai?', opts: ['Phone / app se', 'Doosre kisaanon se', 'Mandi jaakar', 'TV / akhbaar se'] },
    { tier: 3, q: 'Aage kheti ko lekar aap kya sochte ho?', opts: ['Nayi takneek apnana', 'Aur zameen lena', 'Bachche padhai / naukri karein', 'Aise hi chalti rahe'] }
  ],
  /* ---------- GHAR KA KAAM ---------- */
  ghar: [
    { tier: 0, q: 'Ghar mein khana sabse zyada kaun banata hai?', opts: ['Main khud', 'Mummy / saas', 'Sab milkar', 'Kaam-wali aati hai'] },
    { tier: 0, q: 'Aapko ghar ke kaam mein sabse pasand kya hai?', opts: ['Khana banana', 'Safai', 'Bachchon ke saath time', 'Koi kaam pasand nahi'] },
    { tier: 1, q: 'Aap bazaar (sabzi/kirana) kitni baar jate ho?', opts: ['Roz', 'Hafte mein 2–3 baar', 'Hafte mein ek baar', 'Online mangwate hain'] },
    { tier: 1, q: 'Ghar mein khana sabse zyada kis ki pasand ka banta hai?', opts: ['Bachchon ki', 'Sabki pasand milakar', 'Jo sabzi ghar mein ho', 'Badon ki pasand'] },
    { tier: 2, q: 'Ghar ke kaam mein sabse zyada samay kis mein jata hai?', opts: ['Khana banana', 'Safai / bartan', 'Kapde dhona', 'Bachchon ki dekhbhal'] },
    { tier: 2, q: 'Khali samay mein aapko sabse pasand kya hai?', opts: ['TV / serial dekhna', 'Mobile chalana', 'Padosi / doston se baatein', 'Aaram karna'] },
    { tier: 2, q: 'Aap ghar ke kharche ka hisaab kaise rakhte ho?', opts: ['Dimag mein hi', 'Copy / diary mein', 'Mobile app mein', 'Hisaab nahi rakhte'] },
    { tier: 3, q: 'Aapko apne liye samay kab milta hai?', opts: ['Subah jaldi', 'Dopahar ko', 'Raat ko sabke sone ke baad', 'Samay hi nahi milta'] },
    { tier: 3, q: 'Aage aap apne liye kya karna chahte ho?', opts: ['Chhota sa kaam / silai aadi', 'Naya kuch seekhna', 'Bachchon ko padhana', 'Abhi socha nahi'] }
  ]
  /* 'other' (Kuch Aur) ke liye alag pool nahi — sirf general sawal aate hain. */
};

/* Random sawal chuno: level ke tier se (kabhi kabhi ek tier neeche se bhi mix),
   ek level ke andar dohraaye nahi jate (usedIds — 'g<i>' = general pool,
   'o<i>' = occupation pool). Agar user ka profile hai to round ke ~aadhe
   sawal uske kaam wale pool se aate hain, baaki general pool se.
   profile na mile to khud loadProfile() se le lo (guarded). */
function pickQuestions(level, count, usedIds, profile) {
  var tier = tierForLevel(level);
  var prof = profile || null;
  if (!prof && typeof loadProfile === 'function') {
    try { prof = loadProfile(); } catch (e) { prof = null; }
  }
  function tierOk(itemTier) {
    return itemTier === tier || (tier > 0 && itemTier === tier - 1 && Math.random() < 0.35);
  }
  function shuffled(item) {
    // options ka order bhi random rakho taaki pattern na bane
    var opts = item.opts.slice();
    for (var i = opts.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = opts[i]; opts[i] = opts[j]; opts[j] = tmp;
    }
    return { q: item.q, opts: opts };
  }
  var gen = [];
  QUESTION_POOL.forEach(function (item, i) {
    if (tierOk(item.tier) && usedIds.indexOf('g' + i) === -1) gen.push({ key: 'g' + i, item: item });
  });
  var occ = [];
  var occPool = (prof && prof.occupation && OCC_QUESTION_POOLS[prof.occupation]) || [];
  occPool.forEach(function (item, i) {
    if (!tierOk(item.tier)) return;
    // student ke band-wale sawal sirf usi band ke liye (band na ho to sab chalega)
    if (item.bands && prof.classBand && item.bands.indexOf(prof.classBand) === -1) return;
    if (usedIds.indexOf('o' + i) === -1) occ.push({ key: 'o' + i, item: item });
  });
  var picks = [];
  function take(list, n) {
    while (n > 0 && list.length && picks.length < count) {
      var idx = Math.floor(Math.random() * list.length);
      var c = list.splice(idx, 1)[0];
      usedIds.push(c.key);
      picks.push(shuffled(c.item));
      n--;
    }
  }
  take(occ, occ.length ? Math.ceil(count / 2) : 0); // ~aadhe sawal profile se
  take(gen, count - picks.length);                  // baaki general se
  take(occ, count - picks.length);                  // general kam pade to profile se bharo
  // dono ka order mix kar do taaki profile/general ka pattern na dikhe
  for (var k = picks.length - 1; k > 0; k--) {
    var m = Math.floor(Math.random() * (k + 1));
    var t2 = picks[k]; picks[k] = picks[m]; picks[m] = t2;
  }
  return picks;
}

/* ---------- Level progress (per user, localStorage) ---------- */
function progressKey() {
  var u = (state.me && state.me.user) || state.user || {};
  return 'wep_progress_' + (u.userId || u.id || u.mobile || 'guest');
}
function loadProgress() {
  try {
    var p = JSON.parse(localStorage.getItem(progressKey()) || 'null');
    if (p && p.unlocked >= 1) return { unlocked: Math.min(p.unlocked, TOTAL_LEVELS), ads: p.ads || {} };
  } catch (e) { /* fresh start */ }
  return { unlocked: 1, ads: {} };
}
function saveProgress(p) {
  try { localStorage.setItem(progressKey(), JSON.stringify(p)); } catch (e) { /* storage optional */ }
}

/* ---------- User profile (per user, localStorage) ----------
   Ek baar poochha jata hai: aap kya karte ho? Student ho to
   kaun si class? Yahi profile automatic sawalon ko personal
   banata hai (pickQuestions). Levels screen se badal sakte ho. */
function profileKey() {
  var u = (state.me && state.me.user) || state.user || {};
  return 'wep_profile_' + (u.userId || u.id || u.mobile || 'guest');
}
function loadProfile() {
  try {
    var p = JSON.parse(localStorage.getItem(profileKey()) || 'null');
    if (p && p.occupation) return p;
  } catch (e) { /* no profile yet */ }
  return null;
}
function saveProfile(p) {
  try { localStorage.setItem(profileKey(), JSON.stringify(p)); } catch (e) { /* storage optional */ }
}
function profileLabel(p) {
  if (!p) return 'Profile';
  var occ = OCCUPATIONS.filter(function (o) { return o.key === p.occupation; })[0];
  var s = occ ? occ.label : p.occupation;
  if (p.occupation === 'student' && p.classBand) {
    var band = CLASS_BANDS.filter(function (b) { return b.key === p.classBand; })[0];
    if (band) s += ' • ' + band.label;
  }
  return s;
}

/* ---------- Profile step: Aap kya karte ho? ---------- */
function vProfile() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  refreshMe().then(function (res) {
    if (!res) { if (!state.token) location.hash = '#/login'; return; }
    profileStepOccupation();
  });
}
function profileStepOccupation() {
  var btns = OCCUPATIONS.map(function (o) {
    return '<button class="btn opt-btn" data-occ="' + o.key + '">' + esc(o.label) + '</button>';
  }).join('');
  var existing = loadProfile();
  view(
    '<div class="card">' +
      '<h1 class="center" style="margin:6px 0">👤 Pehle Apne Baare Mein Batao</h1>' +
      '<p class="muted center">Sawal aapke hisaab se automatic aayenge.</p>' +
      '<h2 class="center" style="margin:14px 0">Aap kya karte ho?</h2>' +
      '<div class="opt-grid">' + btns + '</div>' +
      (existing ? '<p class="center" style="margin-top:14px"><a class="link-btn" href="#/home">← Wapas (bina badle)</a></p>' : '') +
    '</div>'
  );
  document.querySelectorAll('[data-occ]').forEach(function (b) {
    b.addEventListener('click', function () {
      var occ = b.getAttribute('data-occ');
      if (occ === 'student') { profileStepClass(); return; }
      saveProfile({ occupation: occ });
      toast('✔ Profile set ho gaya!');
      location.hash = '#/home';
    });
  });
}
function profileStepClass() {
  var btns = CLASS_BANDS.map(function (b) {
    return '<button class="btn opt-btn" data-band="' + b.key + '">' + esc(b.label) + '</button>';
  }).join('');
  view(
    '<div class="card">' +
      '<h1 class="center" style="margin:6px 0">🎓 Padhai</h1>' +
      '<h2 class="center" style="margin:14px 0">Aap kaun si class mein padhte ho?</h2>' +
      '<div class="opt-grid">' + btns + '</div>' +
      '<p class="center" style="margin-top:14px"><button id="btn-prof-back" class="link-btn">← Peeche</button></p>' +
    '</div>'
  );
  document.querySelectorAll('[data-band]').forEach(function (b) {
    b.addEventListener('click', function () {
      saveProfile({ occupation: 'student', classBand: b.getAttribute('data-band') });
      toast('✔ Profile set ho gaya!');
      location.hash = '#/home';
    });
  });
  el('btn-prof-back').addEventListener('click', profileStepOccupation);
}
function balanceOf(res) {
  var w = (res && res.wallet) || (state.me && state.me.wallet) || {};
  return w.totalCoins != null ? w.totalCoins : (w.availableCoins || 0);
}
function balanceHeader(res) {
  return '<div class="coin-grid"><div class="coin-card wide"><div class="label">' + coinIc() + ' ' +
    esc(t('total_coins')) + '</div><div class="value">' + fmt(balanceOf(res)) + '</div></div></div>';
}

/* ---------- 2. Home = Levels screen ---------- */
function vHome() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  refreshMe().then(function (res) {
    if (!res) { if (!state.token) location.hash = '#/login'; return; }
    if (!loadProfile()) { location.hash = '#/profile'; return; }
    var u = res.user || {};
    var prog = loadProgress();
    var tiles = '';
    for (var lv = 1; lv <= TOTAL_LEVELS; lv++) {
      var locked = lv > prog.unlocked;
      var done = lv < prog.unlocked;
      tiles += '<button class="level-tile' + (locked ? ' locked' : '') + (done ? ' done' : '') + '"' +
        (locked ? ' disabled' : '') + ' data-level="' + lv + '">' +
        '<span class="level-num">' + (locked ? '🔒' : lv) + '</span>' +
        '<span class="level-name">Level ' + lv + '</span>' +
        '<span class="level-sub">' + (done ? '✔ Ho gaya' : locked ? 'Band hai' : 'Khelo →') + '</span></button>';
    }
    var curLevel = Math.min(prog.unlocked, TOTAL_LEVELS);
    var coinsPerAd = (state.adsStatus && state.adsStatus.coinsPerAd) || 2;
    view(
      balanceHeader(res) +
      '<div class="card center" style="padding:18px 14px">' +
        '<button id="btn-watch-home" class="btn btn-gold btn-big" style="font-size:1.4rem;padding:24px 20px;box-shadow:0 6px 18px rgba(0,0,0,.25)">▶ WATCH AD DEKHO' +
        '<br><span style="font-size:1rem;font-weight:600">Level ' + curLevel + ' ka ad • +' + coinsPerAd + ' Coins Kamao</span></button>' +
        '<p class="muted" style="margin:10px 0 0">Ad dekhte hi coins milenge — phir chhote sawal!</p>' +
      '</div>' +
      '<div class="card center">' +
        '<h2 style="margin:4px 0">🎯 Apna Level Chuno</h2>' +
        '<p class="muted" style="margin:4px 0">Ad dekho → sawalon ke jawab do → coins kamao.<br>' +
        'Har level mein ' + ADS_PER_LEVEL + ' ad aur unke sawal hain. Level badhega to sawal aur interesting honge!</p>' +
        '<p style="margin:6px 0"><b>' + esc(u.name || u.mobile || '') + '</b></p>' +
      '</div>' +
      '<div class="level-grid">' + tiles + '</div>' +
      '<div class="center" style="margin:14px 0"><button id="btn-profile" class="link-btn">👤 ' +
        esc(profileLabel(loadProfile())) + ' — Profile Badlo</button></div>' +
      '<div class="center" style="margin:14px 0"><button id="btn-logout" class="link-btn">' + esc(t('logout')) + '</button></div>'
    );
    var pb = el('btn-profile');
    if (pb) pb.addEventListener('click', function () { location.hash = '#/profile'; });
    var wh = el('btn-watch-home');
    if (wh) wh.addEventListener('click', function () { location.hash = '#/play/' + curLevel; });
    document.querySelectorAll('.level-tile').forEach(function (b) {
      b.addEventListener('click', function () {
        location.hash = '#/play/' + b.getAttribute('data-level');
      });
    });
    var lo = el('btn-logout');
    if (lo) lo.addEventListener('click', function () {
      api('/auth/logout', { method: 'POST', body: {} }).catch(function () {}).finally(function () { logout(); });
    });
  });
}

/* ---------- 3. Play: Ad → Sawal → Ad … ---------- */
function vPlay(level) {
  level = Math.max(1, Math.min(TOTAL_LEVELS, Number(level) || 1));
  var prog = loadProgress();
  if (level > prog.unlocked) { toast('Ye level abhi band hai — pehle wala level pura karo.'); location.hash = '#/home'; return; }
  if (!state.flow || state.flow.level !== level) {
    state.flow = { level: level, adsDone: prog.ads[level] || 0, usedQ: [], questions: null, qIndex: 0 };
  }
  var f = state.flow;
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  Promise.all([refreshMe(), api('/ads/status').catch(function () { return null; })]).then(function (r) {
    var res = r[0], s = r[1];
    if (!res) { if (!state.token) location.hash = '#/login'; return; }
    if (!loadProfile()) { location.hash = '#/profile'; return; }
    if (s) state.adsStatus = s;
    var remaining = s ? (s.remainingToday != null ? s.remainingToday : Math.max(0, (s.dailyLimit || 0) - (s.watchedToday || 0))) : 0;
    var canWatch = !!(s && s.adsEnabled && remaining > 0);
    view(
      balanceHeader(res) +
      '<div class="card center">' +
        '<h1 style="margin:4px 0">🎯 Level ' + level + '</h1>' +
        '<p class="muted">Ad ' + (f.adsDone + 1) + ' / ' + ADS_PER_LEVEL + ' — ad dekho, phir ' +
          questionsPerRound(level) + ' sawalon ke jawab do.</p>' +
        (s && s.sandboxMode ? '<p><span class="chip chip-gold">' + esc(t('test_mode_badge')) + '</span></p>' : '') +
        (s && !s.adsEnabled ? '<p class="error-text">' + esc(t('ads_not_live')) + ' ' + esc(s.message || '') + '</p>' : '') +
        (s && s.adsEnabled && remaining <= 0 ? '<p class="error-text">' + esc(s.message || 'Aaj ki limit khatam. Kal phir aana.') + '</p>' : '') +
        '<button id="btn-watch" class="btn btn-gold btn-big" ' + (canWatch ? '' : 'disabled') + '>▶ ' +
          esc(t('watch_ad_now')) + ' • ' + coinIc() + ' ' + fmt(s ? s.coinsPerAd : 2) + '</button>' +
        '<p style="margin-top:12px"><a class="link-btn" href="#/home">← Levels par wapas</a></p>' +
      '</div>'
    );
    var btn = el('btn-watch');
    if (btn) btn.addEventListener('click', function () { f.phase = 'ad'; startAd(); });
  });
}

/* Ad ke coins claim hone ke BAAD sawal shuru hote hain (gate). */
function beginQuestions() {
  var f = state.flow;
  if (!f) { location.hash = '#/home'; return; }
  f.questions = pickQuestions(f.level, questionsPerRound(f.level), f.usedQ, loadProfile());
  f.qIndex = 0;
  if (!f.questions.length) { finishRound(); return; }
  vQuestion();
}
function vQuestion() {
  var f = state.flow, item = f.questions[f.qIndex];
  var optsHtml = item.opts.map(function (o, i) {
    return '<button class="btn opt-btn" data-opt="' + i + '">' + esc(o) + '</button>';
  }).join('');
  view(
    balanceHeader(state.me) +
    '<div class="card">' +
      '<p class="muted center" style="margin:2px 0">Level ' + f.level + ' • Sawal ' + (f.qIndex + 1) + ' / ' + f.questions.length + '</p>' +
      '<h2 class="center" style="margin:10px 0 16px">' + esc(item.q) + '</h2>' +
      '<div class="opt-grid">' + optsHtml + '</div>' +
      '<p class="muted center small" style="margin-top:12px">Jo sach hai wahi chuno — koi jawab galat nahi hai.</p>' +
    '</div>'
  );
  document.querySelectorAll('.opt-btn').forEach(function (b) {
    b.addEventListener('click', function () {
      document.querySelectorAll('.opt-btn').forEach(function (x) { x.disabled = true; });
      b.classList.add('opt-picked');
      setTimeout(function () {
        f.qIndex++;
        if (f.qIndex < f.questions.length) vQuestion();
        else finishRound();
      }, 350);
    });
  });
}
function finishRound() {
  var f = state.flow;
  f.adsDone++;
  f.questions = null;
  var prog = loadProgress();
  if (f.adsDone >= ADS_PER_LEVEL) {
    // Level complete → agla level kholo
    prog.ads[f.level] = 0;
    if (f.level >= prog.unlocked && f.level < TOTAL_LEVELS) prog.unlocked = f.level + 1;
    saveProgress(prog);
    var next = f.level + 1;
    state.flow = null;
    view(
      balanceHeader(state.me) +
      '<div class="card center">' +
        '<h1>🎉 Level ' + f.level + ' Pura!</h1>' +
        '<p class="muted">Badhaai ho! Aapne is level ke saare ad aur sawal pure kar liye.</p>' +
        (next <= TOTAL_LEVELS
          ? '<a class="btn btn-gold btn-big" href="#/play/' + next + '">▶ Level ' + next + ' Khelo</a>'
          : '<p><b>Aapne saare level pure kar liye! 🏆</b></p>') +
        '<p style="margin-top:12px"><a class="link-btn" href="#/home">← Levels par wapas</a></p>' +
      '</div>'
    );
  } else {
    prog.ads[f.level] = f.adsDone;
    saveProgress(prog);
    view(
      balanceHeader(state.me) +
      '<div class="card center">' +
        '<h1>✔ Sawal Pure!</h1>' +
        '<p class="muted">Ab agla ad dekho — Level ' + f.level + ' ka ad ' + (f.adsDone + 1) + ' / ' + ADS_PER_LEVEL + '.</p>' +
        '<button id="btn-next-ad" class="btn btn-gold btn-big">▶ Agla Ad Dekho</button>' +
        '<p style="margin-top:12px"><a class="link-btn" href="#/home">← Levels par wapas</a></p>' +
      '</div>'
    );
    el('btn-next-ad').addEventListener('click', function () { vPlay(f.level); });
  }
}

/* ---------- 3. Watch Ads ---------- */
function vAds() {
  /* Purana alag Ads page hata diya gaya — ad sirf Levels flow ke andar chalte hain. */
  location.hash = '#/home';
}

/* Adsterra Smartlink (Abhi ne 2026-12-06 ko diya) - har ad-watch par naye tab me khulta hai,
   taaki Watch & Earn flow ke andar hi monetisation ho. Flow (session/video/claim) unchanged. */
var SMARTLINK_URL = 'https://asiafilm.org/4/62e9692007bcbf6121740b240beffffb';
function openSmartlink() {
  try { window.open(SMARTLINK_URL, '_blank'); } catch (e) { /* popup blocked - flow phir bhi chalega */ }
}

function startAd() {
  openSmartlink(); // click ke gesture ke andar hi kholna zaroori hai (popup blocker se bachne ke liye)
  api('/ads/session', { method: 'POST', body: {} }).then(function (sess) {
    state.ad = {
      sessionId: sess.sessionId, token: sess.token, creative: sess.creative || {},
      coins: (state.adsStatus && state.adsStatus.coinsPerAd) || 2,
      startedAt: Date.now(), ended: false, claimed: false, timer: null
    };
    openAdPlayer();
  }).catch(function (e) { toast(errMsg(e)); });
}

function openAdPlayer() {
  var ad = state.ad, c = ad.creative;
  el('ad-title').textContent = c.title || t('ads_title');
  el('ad-test-badge').classList.toggle('hidden', !(state.adsStatus && state.adsStatus.sandboxMode));
  if (state.adsStatus && state.adsStatus.sandboxMode) el('ad-test-badge').textContent = t('test_mode_badge');
  var claim = el('ad-claim');
  claim.classList.add('hidden');
  claim.textContent = t('claim_coins', { n: ad.coins });
  claim.disabled = false;
  el('ad-progress').style.width = '0%';
  el('ad-status').textContent = t('ad_finished_watch');
  el('coin-burst').classList.add('hidden');
  var video = el('ad-video');
  video.src = c.mediaUrl || '';
  video.currentTime = 0;
  el('ad-modal').classList.remove('hidden');

  var dur = Number(c.durationSec) || 0;
  function elapsed() { return (Date.now() - ad.startedAt) / 1000; }
  function maybeEnableClaim() {
    if (ad.ended && elapsed() >= dur) {
      claim.classList.remove('hidden');
      el('ad-status').textContent = t('success') + ' ' + t('claim_coins', { n: ad.coins });
    }
  }
  video.ontimeupdate = function () {
    if (video.duration) el('ad-progress').style.width = Math.min(100, video.currentTime / video.duration * 100) + '%';
  };
  video.onended = function () {
    ad.ended = true;
    el('ad-progress').style.width = '100%';
    maybeEnableClaim();
    if (!ad.ended || elapsed() < dur) { /* still waiting for minimum watch time */ }
    if (elapsed() < dur) {
      el('ad-status').textContent = t('ad_finished_watch');
      ad.timer = setInterval(function () {
        if (!state.ad) { clearInterval(ad.timer); return; }
        if (elapsed() >= dur) { clearInterval(ad.timer); maybeEnableClaim(); }
      }, 400);
    }
  };
  video.onerror = function () { el('ad-status').textContent = t('error'); };
  var p = video.play();
  if (p && p.catch) p.catch(function () { /* autoplay with sound may be blocked; user can tap the video */ });
}

function closeAdPlayer(fromClaim) {
  var video = el('ad-video');
  try { video.pause(); } catch (e) {}
  video.removeAttribute('src'); video.load();
  el('ad-modal').classList.add('hidden');
  if (state.ad && state.ad.timer) clearInterval(state.ad.timer);
  if (state.ad && !state.ad.claimed && !fromClaim) toast(t('ad_incomplete'));
  state.ad = null;
}

function coinBurst() {
  var wrap = el('coin-burst');
  wrap.innerHTML = '';
  for (var i = 0; i < 14; i++) {
    var s = document.createElement('span');
    s.textContent = '₹';
    s.style.left = (8 + Math.random() * 84) + '%';
    s.style.setProperty('--dx', (Math.random() * 160 - 80) + 'px');
    s.style.animationDelay = (Math.random() * 0.25) + 's';
    wrap.appendChild(s);
  }
  wrap.classList.remove('hidden');
}

function initAdModal() {
  el('ad-close').addEventListener('click', function () { closeAdPlayer(false); });
  el('ad-claim').addEventListener('click', function () {
    var ad = state.ad; if (!ad) return;
    el('ad-claim').disabled = true;
    api('/ads/complete', { method: 'POST', body: { sessionId: ad.sessionId, token: ad.token } })
      .then(function (res) {
        ad.claimed = true;
        coinBurst();
        el('ad-status').textContent = '🎉 ' + t('coins_credited') +
          (res.availableCoins != null ? ' (' + t('available_coins') + ': ' + fmt(res.availableCoins) + ')' : '');
        el('ad-claim').classList.add('hidden');
        refreshMe();
        setTimeout(function () {
          closeAdPlayer(true);
          // Coins mil gaye (server-verified). Ab sawalon ka round gate hai.
          if (state.flow) beginQuestions();
          else if (location.hash === '#/ads') vAds();
        }, 1700);
      })
      .catch(function (e) {
        el('ad-claim').disabled = false;
        toast(errMsg(e)); // e.g. 409 already rewarded / 400 too early — server message shown as-is
      });
  });
}

/* ---------- 5/6. Wallet + Withdraw ---------- */
function statusChip(st) {
  var k = String(st || 'pending').toLowerCase();
  var key = { pending: 'status_pending', approved: 'status_approved', rejected: 'status_rejected',
              paid: 'status_paid', credited: 'status_credited', completed: 'status_credited' }[k];
  return '<span class="chip chip-' + esc(k) + '">' + esc(key ? t(key) : st) + '</span>';
}
function balanceCards(w) {
  return '<div class="coin-grid">' +
    coinCard(t('total_coins'), w.totalCoins, true) +
    coinCard(t('available_coins'), w.availableCoins) +
    coinCard(t('pending_coins'), w.pendingCoins) +
    coinCard(t('approved_coins'), w.approvedCoins) +
    coinCard(t('redeemed_coins'), w.redeemedCoins) +
  '</div>';
}
function conversionNote(walletRes) {
  var rate = walletRes && walletRes.conversionCoinsPerRupee;
  if (rate && Number(rate) > 0) {
    var per1000 = 1000 / Number(rate);
    return '<p class="ok-text">💰 ' + esc(t('conversion_note', { x: per1000.toFixed(2) })) + '</p>';
  }
  return '<p class="muted">' + esc(t('conversion_pending')) + '</p>';
}
function vWallet() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  api('/wallet').then(function (res) {
    state.wallet = res;
    var txs = asArray(res, 'transactions');
    var rows = txs.length ? txs.map(function (tx) {
      var amt = Number(tx.coins != null ? tx.coins : tx.amount) || 0;
      return '<div class="list-item"><div><div>' + esc(tx.title || tx.type || tx.description || 'Transaction') + '</div>' +
        '<div class="small muted">' + esc(fmtDate(tx.createdAt || tx.date)) + '</div></div>' +
        '<div style="text-align:right"><div class="amt" style="color:' + (amt < 0 ? 'var(--danger)' : 'var(--ok)') + '">' +
        (amt > 0 ? '+' : '') + fmt(amt) + ' ' + coinIc() + '</div>' + statusChip(tx.status) + '</div></div>';
    }).join('') : '<p class="muted">' + esc(t('no_transactions')) + '</p>';
    view(
      '<h1>👛 ' + esc(t('wallet_title')) + '</h1>' +
      balanceCards(res) +
      '<div class="card">' + conversionNote(res) +
      '<a class="btn btn-gold btn-big" href="#/withdraw">' + esc(t('withdraw_title')) + '</a></div>' +
      '<div class="card"><h2>' + esc(t('transactions')) + '</h2>' + rows + '</div>'
    );
  }).catch(function (e) { view('<div class="card"><p class="error-text">' + esc(errMsg(e)) + '</p></div>'); });
}

function vWithdraw() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  Promise.all([
    api('/wallet').catch(function () { return null; }),
    api('/withdrawals').catch(function () { return []; })
  ]).then(function (r) {
    var w = r[0] || {};
    var list = asArray(r[1], 'withdrawals');
    var rate = w.conversionCoinsPerRupee ? Number(w.conversionCoinsPerRupee) : 0;
    var minW = w.minWithdrawalCoins != null ? Number(w.minWithdrawalCoins) : null;
    var hist = list.length ? list.map(function (wd) {
      return '<div class="list-item"><div><div>' + coinIc() + ' <b>' + fmt(wd.coins) + '</b> → ' + esc(wd.upiId || '') + '</div>' +
        '<div class="small muted">' + esc(fmtDate(wd.createdAt)) +
        (wd.txnRef ? ' • Ref: ' + esc(wd.txnRef) : '') + '</div></div>' + statusChip(wd.status) + '</div>';
    }).join('') : '<p class="muted">' + esc(t('no_transactions')) + '</p>';
    view(
      '<h1>🏦 ' + esc(t('withdraw_title')) + '</h1>' +
      balanceCards(w) +
      '<div class="card">' +
        (minW != null ? '<p class="muted">' + esc(t('min_withdrawal')) + ': <b>' + fmt(minW) + ' ' + coinIc() + '</b></p>' : '') +
        '<div class="field"><label for="f-upi">' + esc(t('upi_label')) + '</label>' +
        '<input id="f-upi" placeholder="yourname@okhdfcbank" autocomplete="off">' +
        '<div class="small muted">' + esc(t('upi_hint')) + '</div></div>' +
        '<div class="field"><label for="f-coins">' + esc(t('coins_amount')) + '</label>' +
        '<input id="f-coins" type="number" min="1" inputmode="numeric"></div>' +
        '<p id="wd-estimate" class="ok-text"></p>' +
        '<div id="wd-err" class="error-text hidden"></div>' +
        '<button id="btn-withdraw" class="btn btn-gold btn-big">' + esc(t('withdraw_btn')) + '</button>' +
      '</div>' +
      '<div class="card"><h2>' + esc(t('withdraw_history')) + '</h2>' + hist + '</div>'
    );
    var est = el('wd-estimate');
    function updateEst() {
      var coins = Number(el('f-coins').value) || 0;
      if (!coins) { est.textContent = ''; return; }
      est.textContent = rate > 0
        ? t('rupee_estimate') + ' ₹' + (coins / rate).toFixed(2)
        : t('conversion_announced');
    }
    el('f-coins').addEventListener('input', updateEst);
    el('btn-withdraw').addEventListener('click', function () {
      var upi = el('f-upi').value.trim();
      var coins = Number(el('f-coins').value) || 0;
      var err = el('wd-err');
      function fail(m) { err.textContent = m; err.classList.remove('hidden'); }
      if (!/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}/.test(upi)) return fail('Please enter a valid UPI ID (e.g. name@okhdfcbank).');
      if (!coins || coins <= 0) return fail('Please enter how many coins to withdraw.');
      if (minW != null && coins < minW) return fail(t('min_withdrawal') + ': ' + fmt(minW));
      if (w.availableCoins != null && coins > Number(w.availableCoins)) return fail('Not enough available coins.');
      api('/withdrawals', { method: 'POST', body: { coins: coins, upiId: upi } })
        .then(function () { toast(t('success')); vWithdraw(); refreshMe(); })
        .catch(function (e) { fail(errMsg(e)); });
    });
  });
}

/* ---------- 7. Refer & Earn ---------- */
function vRefer() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  api('/referrals').then(function (res) {
    var code = res.code || (state.user && state.user.referralCode) || '';
    var link = res.link || (location.origin + location.pathname + '?ref=' + encodeURIComponent(code));
    var text = encodeURIComponent(t('share_text', { code: code }) + ' ' + link);
    var refs = asArray(res, 'referrals');
    view(
      '<h1>🎁 ' + esc(t('refer_title')) + '</h1>' +
      '<div class="card center"><div class="muted">' + esc(t('your_code')) + '</div>' +
        '<div class="refer-code">' + esc(code) + '</div>' +
        '<div class="btn-row" style="margin-top:12px">' +
          '<button id="btn-copy-code" class="btn">📋 ' + esc(t('copy')) + '</button>' +
          '<button id="btn-copy-link" class="btn">🔗 ' + esc(t('share_link')) + '</button>' +
        '</div>' +
        '<p class="small muted" style="word-break:break-all">' + esc(link) + '</p>' +
        '<div class="share-row">' +
          '<a class="btn btn-wa" target="_blank" rel="noopener" href="https://wa.me/?text=' + text + '">' + esc(t('share_whatsapp')) + '</a>' +
          '<a class="btn btn-tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + text + '">' + esc(t('share_telegram')) + '</a>' +
        '</div></div>' +
      '<div class="coin-grid">' +
        coinCard(t('friends_joined'), res.totalReferrals) +
        coinCard(t('referral_earned'), res.earnedCoins) +
      '</div>' +
      (refs.length ? '<div class="card"><h2>' + esc(t('friends_joined')) + '</h2>' + refs.map(function (r) {
        return '<div class="list-item"><div>' + esc(r.name || r.mobile || 'Friend') + '</div>' +
          '<div class="small muted">' + esc(fmtDate(r.createdAt || r.joinedAt)) + '</div></div>';
      }).join('') + '</div>' : '') +
      '<div class="card"><p class="muted">⚠️ ' + esc(t('referral_note')) + '</p></div>'
    );
    function copy(txt) {
      if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast(t('copied')); });
      else toast(txt);
    }
    el('btn-copy-code').addEventListener('click', function () { copy(code); });
    el('btn-copy-link').addEventListener('click', function () { copy(link); });
  }).catch(function (e) { view('<div class="card"><p class="error-text">' + esc(errMsg(e)) + '</p></div>'); });
}

/* ---------- 8. Notifications ---------- */
function vNotifications() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  api('/notifications').then(function (res) {
    var list = asArray(res, 'notifications');
    view(
      '<h1>🔔 ' + esc(t('notifications_title')) + '</h1>' +
      '<button id="btn-read-all" class="btn" style="margin-bottom:14px">' + esc(t('mark_all_read')) + '</button>' +
      '<div class="card">' +
      (list.length ? list.map(function (n) {
        return '<div class="notif-item' + (!(n.read || n.isRead) ? ' unread' : '') + '">' +
          '<div><b>' + esc(n.title || '') + '</b></div><div>' + esc(n.body || n.message || '') + '</div>' +
          '<div class="time">' + esc(fmtDate(n.createdAt)) + '</div></div>';
      }).join('') : '<p class="muted">' + esc(t('no_notifications')) + '</p>') +
      '</div>'
    );
    el('btn-read-all').addEventListener('click', function () {
      api('/notifications/read-all', { method: 'POST', body: {} })
        .then(function () { state.notifCount = 0; refreshNotifBadge(); vNotifications(); })
        .catch(function (e) { toast(errMsg(e)); });
    });
  }).catch(function (e) { view('<div class="card"><p class="error-text">' + esc(errMsg(e)) + '</p></div>'); });
}

/* ---------- 4. Mini Games ---------- */
var GAME_DEFS = [
  { id: 'tic-tac-toe', name: 'Tic Tac Toe', icon: '❌' },
  { id: 'memory-match', name: 'Memory Matching', icon: '🃏' },
  { id: 'number-puzzle', name: 'Number Puzzle', icon: '🔢' },
  { id: 'snake', name: 'Snake Game', icon: '🐍' },
  { id: 'bubble-shooter', name: 'Bubble Shooter', icon: '🫧' },
  { id: 'tap-challenge', name: 'Tap Challenge', icon: '👆' },
  { id: 'color-match', name: 'Color Matching', icon: '🎨' },
  { id: 'quick-math', name: 'Quick Math Challenge', icon: '➕' },
  { id: 'word-puzzle', name: 'Word Puzzle', icon: '🔤' },
  { id: 'block-puzzle', name: 'Block Puzzle', icon: '🧩' }
];
function gameList() {
  if (window.MiniGames && Array.isArray(window.MiniGames.list) && window.MiniGames.list.length) {
    return GAME_DEFS.map(function (d) {
      var g = window.MiniGames.list.filter(function (x) { return x.id === d.id; })[0];
      return g ? { id: d.id, name: g.name || d.name, icon: g.icon || d.icon } : d;
    });
  }
  return GAME_DEFS;
}
function cleanupGame() {
  if (state.gameCleanup) { try { state.gameCleanup(); } catch (e) {} state.gameCleanup = null; }
}
function vGames() {
  cleanupGame();
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  api('/games/scores').then(function (res) {
    var scores = asArray(res, 'scores');
    var best = {};
    scores.forEach(function (s) { best[s.gameId] = s.best != null ? s.best : s.score; });
    view(
      '<h1>🎮 ' + esc(t('games_title')) + '</h1>' +
      '<p class="muted">' + esc(t('game_rewards_off')) + '</p>' +
      '<div class="game-grid">' + gameList().map(function (g) {
        return '<button class="game-card" data-game="' + esc(g.id) + '">' +
          '<div class="g-icon">' + esc(g.icon) + '</div>' +
          '<div class="g-name">' + esc(g.name) + '</div>' +
          '<div class="g-best">' + esc(t('best_score')) + ': ' + (best[g.id] != null ? fmt(best[g.id]) : '—') + '</div>' +
        '</button>';
      }).join('') + '</div>'
    );
    document.querySelectorAll('.game-card').forEach(function (b) {
      b.addEventListener('click', function () { location.hash = '#/game/' + b.getAttribute('data-game'); });
    });
  }).catch(function (e) { view('<div class="card"><p class="error-text">' + esc(errMsg(e)) + '</p></div>'); });
}
function vGame(id) {
  cleanupGame();
  var def = gameList().filter(function (g) { return g.id === id; })[0] || { id: id, name: id, icon: '🎮' };
  view(
    '<div class="game-toolbar">' +
      '<a class="btn" href="#/games">← ' + esc(t('back')) + '</a>' +
      '<h1 style="flex:1;margin:0;font-size:1.3rem">' + esc(def.icon) + ' ' + esc(def.name) + '</h1>' +
      '<span class="chip chip-gold">' + esc(t('best_score')) + ': <span id="game-best">—</span></span>' +
      '<label class="switch" title="' + esc(t('sound')) + '"><input type="checkbox" id="game-sound" ' + (state.sound ? 'checked' : '') + '><span class="track"></span></label>' +
      '<span class="small muted">' + esc(t('sound')) + '</span>' +
    '</div>' +
    '<div id="game-stage"></div>'
  );
  function loadBest() {
    api('/games/scores').then(function (res) {
      var s = asArray(res, 'scores').filter(function (x) { return x.gameId === id; })[0];
      if (s) el('game-best').textContent = fmt(s.best != null ? s.best : s.score);
    }).catch(function () {});
  }
  loadBest();
  el('game-sound').addEventListener('change', function (ev) {
    state.sound = ev.target.checked;
    localStorage.setItem('wep_sound', state.sound ? '1' : '0');
    mountGame(); // remount so the game picks up the new sound setting
  });
  function mountGame() {
    cleanupGame();
    var stage = el('game-stage'); if (!stage) return;
    stage.innerHTML = '';
    if (window.MiniGames && typeof window.MiniGames.mount === 'function') {
      try {
        var ret = window.MiniGames.mount(id, stage, {
          soundOn: state.sound,
          reportScore: function (score) {
            api('/games/score', { method: 'POST', body: { gameId: id, score: score } })
              .then(function () { loadBest(); })
              .catch(function () { /* score saving is best-effort */ });
          }
        });
        if (typeof ret === 'function') state.gameCleanup = ret;
        else if (ret && typeof ret.destroy === 'function') state.gameCleanup = function () { ret.destroy(); };
        else if (ret && typeof ret.unmount === 'function') state.gameCleanup = function () { ret.unmount(); };
        if (stage.innerHTML === '') stage.innerHTML = '<p class="muted center">' + esc(t('game_loading')) + '</p>';
      } catch (e) {
        stage.innerHTML = '<p class="error-text center">' + esc(t('error')) + '</p>';
      }
    } else {
      stage.innerHTML = '<p class="muted center">⏳ ' + esc(t('game_loading')) + '</p>';
    }
  }
  mountGame();
}

/* ---------- 9. Support ---------- */
var FAQS = [
  ['How do I earn coins?', 'Watch a full rewarded ad from the Watch Ads section. When the ad finishes and is verified by our server, exactly 2 coins are credited to your wallet. Skipped or incomplete ads earn nothing.'],
  ['Why did I not get coins for an ad?', 'Coins are credited only after the ad plays to the end and the server verification succeeds. Closing the ad early, losing internet, or watching the same ad reward twice will not credit coins.'],
  ['How many ads can I watch per day?', 'There is a daily limit set by the admin. Your Watch Ads page shows how many you have watched today and how many remain.'],
  ['When will ads be live?', 'Ads go live only after an advertising provider that allows this reward model approves the app. Until then the Watch Ads page shows an availability message and no fake ads are shown.'],
  ['How do I withdraw my coins?', 'Go to Wallet → Withdraw, enter your UPI ID and the number of coins. The admin reviews every request manually. Approved requests are paid to your UPI ID and marked Paid with a transaction reference.'],
  ['What is the value of my coins?', 'The coin-to-rupee rate is set by the admin and is not fixed in advance. When a rate is announced, your Wallet and Withdraw pages will show "1000 Coins = ₹X" and an estimate for your withdrawal.'],
  ['How does Refer & Earn work?', 'Share your referral code or link. When a real new user joins with your code and is verified, the referral reward set by the admin is credited. Fake, duplicate or self-referrals earn nothing.'],
  ['Do mini games give coins?', 'Game rewards are off by default. Games are for fun and high scores unless the admin enables a funded, approved game reward system. This is shown on the Games page.'],
  ['Why is my withdrawal rejected?', 'Withdrawals can be rejected if the UPI ID is wrong, the coins came from unverified or fraudulent activity, or the request breaks the Reward or Withdrawal Policy. Contact support with your request details.'],
  ['How do I delete my account?', 'Open Profile → Delete Account. Deletion is permanent: your profile, coins and history are removed and cannot be restored.']
];
function vSupport() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  api('/support/tickets').then(function (res) {
    var tickets = asArray(res, 'tickets');
    view(
      '<h1>🛟 ' + esc(t('support_title')) + '</h1>' +
      '<h2>' + esc(t('faq_title')) + '</h2>' +
      FAQS.map(function (f, i) {
        return '<div class="faq-item"><button class="faq-q" data-faq="' + i + '">' + esc(f[0]) +
          '<span>▾</span></button><div class="faq-a hidden">' + esc(f[1]) + '</div></div>';
      }).join('') +
      '<div class="card"><h2>' + esc(t('contact_support')) + ' / ' + esc(t('report_problem')) + '</h2>' +
        '<div class="field"><label for="tk-type">' + esc(t('subject')) + '</label>' +
        '<select id="tk-type"><option value="question">' + esc(t('type_question')) + '</option>' +
        '<option value="problem">' + esc(t('type_problem')) + '</option></select></div>' +
        '<div class="field"><label for="tk-subject">' + esc(t('subject')) + '</label><input id="tk-subject"></div>' +
        '<div class="field"><label for="tk-msg">' + esc(t('message')) + '</label><textarea id="tk-msg"></textarea></div>' +
        '<div id="tk-err" class="error-text hidden"></div>' +
        '<button id="btn-ticket" class="btn btn-gold btn-big">' + esc(t('send')) + '</button></div>' +
      (tickets.length ? '<div class="card"><h2>' + esc(t('my_tickets')) + '</h2>' + tickets.map(function (tk) {
        return '<div class="list-item"><div><div><b>' + esc(tk.subject || '') + '</b></div>' +
          '<div class="small muted">' + esc(fmtDate(tk.createdAt)) + '</div></div>' + statusChip(tk.status || 'pending') + '</div>';
      }).join('') + '</div>' : '') +
      '<div class="card"><h2>' + esc(t('policies')) + '</h2>' +
        ['terms', 'privacy', 'reward', 'withdrawal', 'disclosure'].map(function (p) {
          var key = { terms: 'terms', privacy: 'privacy', reward: 'reward_policy', withdrawal: 'withdrawal_policy', disclosure: 'ad_disclosure' }[p];
          return '<div class="list-item"><a href="#/policy/' + p + '">' + esc(t(key)) + '</a><span>→</span></div>';
        }).join('') + '</div>'
    );
    document.querySelectorAll('.faq-q').forEach(function (b) {
      b.addEventListener('click', function () {
        b.nextElementSibling.classList.toggle('hidden');
      });
    });
    el('btn-ticket').addEventListener('click', function () {
      var body = { subject: el('tk-subject').value.trim(), message: el('tk-msg').value.trim(), type: el('tk-type').value };
      if (!body.subject || !body.message) {
        var e = el('tk-err'); e.textContent = 'Please fill subject and message.'; e.classList.remove('hidden'); return;
      }
      api('/support/tickets', { method: 'POST', body: body })
        .then(function () { toast(t('success')); vSupport(); })
        .catch(function (e2) { var n = el('tk-err'); n.textContent = errMsg(e2); n.classList.remove('hidden'); });
    });
  }).catch(function (e) { view('<div class="card"><p class="error-text">' + esc(errMsg(e)) + '</p></div>'); });
}

/* ---------- 10. Policies ---------- */
var POLICIES = {
  terms: { titleKey: 'terms', body:
'<h3>Terms & Conditions — Watch & Earn Pro</h3>\nLast updated: November 2026.\n\n1. Acceptance. By creating an account or using Watch & Earn Pro ("the App"), you agree to these Terms, our Privacy Policy, Reward Policy, Withdrawal Policy and Advertising Disclosure.\n\n2. Eligibility. You must be at least 13 years old (18 for withdrawals where required by law) and a resident of India. One person may hold only ONE account. Duplicate accounts, fake accounts and accounts created with another person\'s mobile number are prohibited and may be suspended without notice.\n\n3. Accounts. You log in with an Indian mobile number verified by OTP, and may additionally link a Google account. You are responsible for activity on your account. We may suspend or delete accounts that violate these Terms or our fraud rules.\n\n4. Coins. Coins are in-app reward points with no cash value until a conversion rate is announced by the admin and a withdrawal is approved and paid under the Withdrawal Policy. Coins cannot be transferred, sold or exchanged outside the App.\n\n5. No guaranteed income. The App does not guarantee any earnings. Rewards depend on advertiser availability, successful verification and admin-configured limits, and may change or pause at any time.\n\n6. Fair use. You must not use bots, VPNs, emulators, auto-clickers, modified apps or any method to fake ad views, game scores or referrals. Fraudulent activity leads to removal of coins, rejection of withdrawals and account suspension.\n\n7. Availability. We may modify, suspend or discontinue any feature, including the ads programme and games, at any time. Ad availability depends on third-party providers outside our control.\n\n8. Liability. The App is provided "as is". To the maximum extent permitted by law, we are not liable for indirect losses, lost rewards or third-party provider failures.\n\n9. Changes. We may update these Terms; continued use after an update means you accept the new Terms.\n\n10. Contact. Questions: use the Help Center inside the App.' },
  privacy: { titleKey: 'privacy', body:
'<h3>Privacy Policy — Watch & Earn Pro</h3>\nLast updated: November 2026.\n\n1. Data we collect. (a) Mobile number and, if you choose, your name, email address and Google account identity, used to create and secure your account. (b) Your UPI ID, only when you request a withdrawal, used solely to pay you. (c) App activity needed to run the rewards system: verified ad completions, coin transactions, game scores, referrals, notifications and support tickets. (d) Basic device and log data used for security and fraud prevention.\n\n2. How we use data. To operate the App, verify ad rewards on our server, prevent duplicate accounts and fraud, process admin-approved withdrawals, send notifications and answer support requests.\n\n3. What we never do. We never sell your personal data. We never expose secret API keys or payment credentials in the App. OTPs are used only for verification and are never shared.\n\n4. Sharing. Data is shared only with: the advertising provider (in the limited, usually anonymised form needed to verify a rewarded ad), payment processors when paying an approved withdrawal, and authorities when legally required.\n\n5. Storage and security. Data is stored on secure servers with access controls and audit logs. UPI IDs are treated as sensitive data and are visible only to authorised admins processing your withdrawal.\n\n6. Your rights. You can view your profile in the App, and you can delete your account permanently from Profile → Delete Account, which removes your profile and reward history. You may also contact support for data questions.\n\n7. Children. The App is not directed at children under 13. If you believe a child has provided data, contact support and we will remove it.\n\n8. Changes. We will announce material changes to this policy inside the App.' },
  reward: { titleKey: 'reward_policy', body:
'<h3>Reward Policy — Watch & Earn Pro</h3>\nLast updated: November 2026.\n\n1. How coins are earned. Exactly 2 coins are credited for ONE fully watched, server-verified rewarded advertisement. The number of coins per ad can be changed by the admin for future ads; the rate shown on the Watch Ads page at the time you watch is the rate that applies.\n\n2. Verification. Every reward is verified on our server with the advertising provider\'s verification system. No coins are given for: skipped ads, ads closed early, incomplete playback, repeat claims for the same ad session, or views that fail verification for any reason.\n\n3. Limits. A daily ad limit set by the admin applies to every account. The Watch Ads page shows your watched count and remaining count for today.\n\n4. Pending coins. Coins may first appear as Pending while verification and fraud checks complete, and later move to Approved / Available. Only Available coins can be withdrawn.\n\n5. Games. Mini-game rewards are DISABLED by default. Games are for entertainment and high scores unless the admin enables a properly funded, approved game reward system, in which case the Games page will state the reward rules before you play.\n\n6. Referrals. Referral rewards are credited only for genuine new users who verify their mobile number and are not duplicates of existing users. Self-referrals, fake referrals and referral rings earn nothing and may cause suspension.\n\n7. Fraud. Coins earned through bots, VPNs, emulators, tampered apps or any deception may be removed, related withdrawals rejected, and the account suspended. Fraud decisions are logged for audit.\n\n8. Coin value. Coins have no fixed cash value. The coin-to-rupee conversion rate is set by the admin and announced in the Wallet. Until a rate is announced, no rupee value is promised for any coin balance.' },
  withdrawal: { titleKey: 'withdrawal_policy', body:
'<h3>Withdrawal Policy — Watch & Earn Pro</h3>\nLast updated: November 2026.\n\n1. Who can withdraw. Any verified user whose Available coin balance meets the minimum withdrawal amount set by the admin (shown on the Withdraw page).\n\n2. How it works. Enter the number of coins and your own UPI ID, then submit the request. Requests are reviewed MANUALLY by the admin. Statuses are: Pending → Approved → Paid, or Rejected. When paid, the payment transaction reference is shown in your withdrawal history.\n\n3. No automatic payments. Payments are not automatic. We do not claim instant or automatic UPI payments; every payment is approved and processed by the admin, normally within 7 working days of approval.\n\n4. Value. The rupee amount is calculated from the admin-configured conversion rate in force when the request is approved. If no rate is configured, withdrawals in rupees cannot be processed and the Withdraw page will say the rate will be announced.\n\n5. Rejections. A request may be rejected if the UPI ID is invalid or belongs to someone else, the coins are Pending or disputed, the coins came from unverified or fraudulent activity, or the request violates the Reward Policy. Rejected requests return the coins to your Available balance unless the coins themselves were removed for fraud.\n\n6. Responsibility. Please double-check your UPI ID. We are not responsible for payments sent to a wrong UPI ID that you entered.\n\n7. Taxes. You are responsible for any taxes that apply to rewards you receive under Indian law.' },
  disclosure: { titleKey: 'ad_disclosure', body:
'<h3>Advertising Disclosure — Watch & Earn Pro</h3>\nLast updated: November 2026.\n\n1. How ads fund rewards. Watch & Earn Pro shows rewarded video advertisements. Advertisers pay the App for verified ad views, and a share of that actual, verified revenue funds user coin rewards under the revenue-sharing settings configured by the admin.\n\n2. Approved providers only. Rewarded ads are shown ONLY through advertising providers that explicitly permit cash-redeemable / incentivised rewards for this exact model and have approved this App. Standard non-incentivised ad placements are never used for coin rewards.\n\n3. No fake ads. If no approved provider is live, the Watch Ads section shows an availability message instead of ads. The App never shows fake or house-made ads as if they were paid advertisements, and never promises revenue for views that were not verified.\n\n4. Test mode. During development and review, the App may run in sandbox / test mode with clearly labelled sample ads. Coins earned in test mode are test coins for trying the App and may be reset before public launch; test-mode rewards are not a promise of real-money earnings.\n\n5. Revenue honesty. Not every ad generates the same revenue. Revenue share calculations use only actual, verified and eligible advertising revenue after provider deductions and rules — never assumed or fixed per-ad amounts.\n\n6. Your data and ads. Ad providers may process limited device and advertising identifiers to deliver and verify ads, as described in the Privacy Policy.' }
};
function vPolicy(id) {
  var p = POLICIES[id] || POLICIES.terms;
  view(
    '<a class="btn" href="#/support">← ' + esc(t('back')) + '</a>' +
    '<div class="card" style="margin-top:14px"><div class="policy-text">' + p.body + '</div></div>'
  );
}

/* ---------- 11. Profile ---------- */
function vProfile() {
  view('<div class="card center"><p class="muted">' + esc(t('loading')) + '</p></div>');
  refreshMe().then(function (res) {
    var u = (res && res.user) || state.user || {};
    view(
      '<h1>👤 ' + esc(t('profile_title')) + '</h1>' +
      '<div class="card">' +
        '<div class="profile-chip" style="margin-bottom:10px"><div class="avatar">' + esc((u.name || 'U').charAt(0).toUpperCase()) + '</div>' +
        '<div><b style="font-size:1.15rem">' + esc(u.name || '') + '</b><div class="muted small">' + esc(u.mobile || '') + '</div></div></div>' +
        '<div class="kv"><span>' + esc(t('user_id')) + '</span><b>' + esc(u.userId || u.id || '') + '</b></div>' +
        '<div class="kv"><span>' + esc(t('mobile_label')) + '</span><b>' + esc(u.mobile || '') + '</b></div>' +
        '<div class="kv"><span>' + esc(t('email')) + '</span><b>' + esc(u.email || '—') + '</b></div>' +
        '<div class="kv"><span>' + esc(t('your_code')) + '</span><b>' + esc(u.referralCode || '') + '</b></div>' +
      '</div>' +
      '<div class="card"><h2>' + esc(t('set_password')) + '</h2>' +
        '<div class="field"><label for="pf-cur">' + esc(t('current_password')) + '</label><input id="pf-cur" type="password"></div>' +
        '<div class="field"><label for="pf-new">' + esc(t('new_password')) + '</label><input id="pf-new" type="password"></div>' +
        '<div id="pf-err" class="error-text hidden"></div>' +
        '<button id="btn-pf-save" class="btn btn-gold btn-big">' + esc(t('save')) + '</button></div>' +
      '<div class="card">' +
        '<a class="btn btn-gold btn-big" href="#/home" style="width:100%;margin-bottom:10px">WATCH AD DEKHO - Home Par Jao</a>' +
        '<a class="btn btn-big" href="#/support" style="width:100%">' + esc(t('support_title')) + '</a>' +
        '<button id="btn-logout" class="btn btn-big" style="width:100%;margin-top:10px">' + esc(t('logout')) + '</button>' +
        '<button id="btn-delete" class="btn btn-danger btn-big" style="margin-top:10px">' + esc(t('delete_account')) + '</button>' +
      '</div>'
    );
    el('btn-pf-save').addEventListener('click', function () {
      api('/me/password', { method: 'POST', body: {
        currentPassword: el('pf-cur').value, newPassword: el('pf-new').value
      }}).then(function () { toast(t('success')); })
        .catch(function (e) { var n = el('pf-err'); n.textContent = errMsg(e); n.classList.remove('hidden'); });
    });
    el('btn-logout').addEventListener('click', function () { logout(true); });
    el('btn-delete').addEventListener('click', function () {
      confirmModal(t('delete_account'), t('delete_confirm'), t('delete_btn')).then(function (ok) {
        if (!ok) return;
        api('/me', { method: 'DELETE' }).then(function () { logout(true); })
          .catch(function (e) { toast(errMsg(e)); });
      });
    });
  });
}

/* ---------- 12. Admin Panel ---------- */
function vAdmin() {
  if (!state.adminToken) {
    view(
      '<div class="card" style="max-width:440px;margin:30px auto">' +
      '<h1>🔐 ' + esc(t('admin_login')) + '</h1>' +
      '<div class="field"><label for="a-user">' + esc(t('username')) + '</label><input id="a-user" autocomplete="username"></div>' +
      '<div class="field"><label for="a-pass">' + esc(t('password_label')) + '</label><input id="a-pass" type="password" autocomplete="current-password"></div>' +
      '<div id="a-err" class="error-text hidden"></div>' +
      '<button id="btn-a-login" class="btn btn-gold btn-big">' + esc(t('login_btn')) + '</button></div>'
    );
    el('btn-a-login').addEventListener('click', function () {
      fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: el('a-user').value.trim(), password: el('a-pass').value }) })
        .then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.message || 'Login failed'); return d; }); })
        .then(function (d) {
          state.adminToken = d.token; localStorage.setItem('wep_admin_token', d.token); vAdmin();
        })
        .catch(function (e) { var n = el('a-err'); n.textContent = errMsg(e); n.classList.remove('hidden'); });
    });
    return;
  }
  view(
    '<h1>🛠️ ' + esc(t('admin_title')) + '</h1>' +
    '<div class="admin-tabs" id="a-tabs">' +
      ['dashboard', 'settings', 'users', 'withdrawals', 'revenue', 'fraud', 'announce'].map(function (tab) {
        var key = { dashboard: 'admin_dashboard', settings: 'settings', users: 'users', withdrawals: 'withdrawals',
                    revenue: 'revenue', fraud: 'fraud', announce: 'announce' }[tab];
        return '<button class="btn" data-atab="' + tab + '">' + esc(t(key)) + '</button>';
      }).join('') +
      '<button class="btn" id="a-export">' + esc(t('export_csv')) + '</button>' +
      '<button class="btn btn-ghost" id="a-logout">' + esc(t('logout')) + '</button>' +
    '</div>' +
    '<div id="a-body"><p class="muted">' + esc(t('loading')) + '</p></div>'
  );
  document.querySelectorAll('[data-atab]').forEach(function (b) {
    b.addEventListener('click', function () { adminTab(b.getAttribute('data-atab')); });
  });
  el('a-logout').addEventListener('click', function () {
    state.adminToken = null; localStorage.removeItem('wep_admin_token'); vAdmin();
  });
  el('a-export').addEventListener('click', function () {
    spin(true);
    fetch('/api/admin/export.csv', { headers: { Authorization: 'Bearer ' + state.adminToken } })
      .then(function (r) { if (!r.ok) throw new Error('Export failed (' + r.status + ')'); return r.blob(); })
      .then(function (blob) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = 'watch-earn-pro-export.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      })
      .catch(function (e) { toast(errMsg(e)); })
      .finally(function () { spin(false); });
  });
  adminTab('dashboard');
}
function adminTab(tab) {
  document.querySelectorAll('[data-atab]').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-atab') === tab);
  });
  var body = el('a-body'); if (!body) return;
  body.innerHTML = '<p class="muted">' + esc(t('loading')) + '</p>';
  if (tab === 'dashboard') {
    adminApi('/admin/stats').then(function (s) {
      function card(l, v) { return '<div class="stat-card"><div class="v">' + esc(v) + '</div><div class="l">' + esc(l) + '</div></div>'; }
      function rupees(paise) { return paise == null ? '—' : '₹' + (Number(paise) / 100).toFixed(2); }
      body.innerHTML = '<div class="stat-grid">' +
        card(t('total_users'), fmt(s.totalUsers)) +
        card(t('active_users'), fmt(s.activeUsers)) +
        card('Verified Mobile', fmt(s.verifiedMobile != null ? s.verifiedMobile : s.totalUsers)) +
        card('Google Accounts', fmt(s.googleUsers || 0)) +
        card(t('total_ad_views'), fmt(s.totalAdViews)) +
        card(t('total_revenue'), rupees(s.totalRevenuePaise)) +
        card(t('coins_distributed'), fmt(s.totalCoinsDistributed)) +
        card(t('pending_rewards'), fmt(s.pendingRewards)) +
        card(t('withdrawals') + ' • ' + t('status_pending'), fmt(s.pendingWithdrawals)) +
        card(t('withdrawals') + ' • ' + t('status_paid'), fmt(s.paidWithdrawals)) +
        card(t('withdrawals') + ' • ' + t('status_rejected'), fmt(s.rejectedWithdrawals)) +
        card(t('fraud'), fmt(s.fraudAlerts || 0)) +
      '</div>';
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'settings') {
    adminApi('/admin/settings').then(function (res) {
      var s = res.settings || res || {};
      function num(key, label) {
        return '<div class="field"><label for="s-' + key + '">' + label + '</label>' +
          '<input id="s-' + key + '" type="number" step="any" value="' + (s[key] == null ? '' : esc(s[key])) + '"></div>';
      }
      function chk(key, label) {
        return '<div class="field"><label><input type="checkbox" id="s-' + key + '" ' + (s[key] ? 'checked' : '') +
          ' style="width:22px;height:22px;vertical-align:-4px"> ' + label + '</label></div>';
      }
      body.innerHTML = '<div class="card">' +
        num('coinsPerAd', t('coins_per_ad')) +
        num('conversionCoinsPerRupee', 'Conversion: Coins per ₹1 (blank = not set)') +
        num('minWithdrawalCoins', t('min_withdrawal') + ' (coins)') +
        num('dailyAdLimit', 'Daily Ad Limit') +
        num('adminSharePct', 'Admin Share % (user gets the rest)') +
        num('referralRewardCoins', 'Referral Reward Coins') +
        chk('adsEnabled', 'Ads Enabled') +
        chk('sandboxMode', 'Sandbox / Test Mode') +
        num('sandboxRevenuePaise', 'Sandbox Revenue (paise)') +
        chk('gameRewardsEnabled', 'Game Rewards Enabled') +
        num('gameRewardCoins', 'Game Reward Coins') +
        num('gameRewardDailyCap', 'Game Reward Daily Cap') +
        '<div class="field"><label for="s-announcement">' + t('announcement') + '</label>' +
        '<input id="s-announcement" value="' + esc(s.announcement || '') + '"></div>' +
        '<button id="btn-a-settings" class="btn btn-gold btn-big">' + esc(t('save')) + '</button></div>';
      el('btn-a-settings').addEventListener('click', function () {
        function n(key) { var v = el('s-' + key).value; return v === '' ? null : Number(v); }
        function c(key) { return el('s-' + key).checked; }
        var payload = {
          coinsPerAd: n('coinsPerAd'), conversionCoinsPerRupee: n('conversionCoinsPerRupee'),
          minWithdrawalCoins: n('minWithdrawalCoins'), dailyAdLimit: n('dailyAdLimit'),
          adminSharePct: n('adminSharePct'), referralRewardCoins: n('referralRewardCoins'),
          adsEnabled: c('adsEnabled'), sandboxMode: c('sandboxMode'),
          sandboxRevenuePaise: n('sandboxRevenuePaise'),
          gameRewardsEnabled: c('gameRewardsEnabled'), gameRewardCoins: n('gameRewardCoins'),
          gameRewardDailyCap: n('gameRewardDailyCap'),
          announcement: el('s-announcement').value
        };
        adminApi('/admin/settings', { method: 'PUT', body: payload })
          .then(function () { toast(t('success')); refreshMe(); })
          .catch(function (e) { toast(errMsg(e)); });
      });
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'users') {
    adminApi('/admin/users').then(function (res) {
      var users = asArray(res, 'users');
      body.innerHTML = '<div class="card table-wrap"><table><thead><tr><th>User</th><th>Mobile</th><th>Email</th><th>Coins</th><th>Status</th><th></th></tr></thead><tbody>' +
        users.map(function (u) {
          var suspended = u.suspended || u.status === 'suspended';
          return '<tr><td><b>' + esc(u.name || '') + '</b><br><span class="small muted">' + esc(u.userId || u.id || '') + '</span></td>' +
            '<td>' + esc(u.mobile || '') + '</td><td>' + esc(u.email || '—') + '</td>' +
            '<td>' + fmt(u.availableCoins != null ? u.availableCoins : (u.wallet && u.wallet.availableCoins)) + '</td>' +
            '<td>' + (suspended ? statusChip('rejected').replace(t('status_rejected'), 'Suspended') : statusChip('approved').replace(t('status_approved'), 'Active')) + '</td>' +
            '<td><button class="btn" data-suspend="' + esc(u.id) + '" data-state="' + (suspended ? '1' : '0') + '">' +
              esc(suspended ? t('activate') : t('suspend')) + '</button></td></tr>';
        }).join('') + '</tbody></table></div>';
      body.querySelectorAll('[data-suspend]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-suspend');
          var target = b.getAttribute('data-state') !== '1';
          adminApi('/admin/users/' + encodeURIComponent(id) + '/suspend', { method: 'POST', body: { suspended: target } })
            .then(function () { toast(t('success')); adminTab('users'); })
            .catch(function (e) { toast(errMsg(e)); });
        });
      });
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'withdrawals') {
    adminApi('/admin/withdrawals').then(function (res) {
      var list = asArray(res, 'withdrawals');
      body.innerHTML = '<div class="card table-wrap"><table><thead><tr><th>User</th><th>Coins</th><th>UPI</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
        (list.length ? list.map(function (w) {
          var acts = '';
          if (String(w.status).toLowerCase() === 'pending') {
            acts = '<button class="btn" data-act="approve" data-id="' + esc(w.id) + '">' + esc(t('approve')) + '</button> ' +
                   '<button class="btn" data-act="reject" data-id="' + esc(w.id) + '">' + esc(t('reject')) + '</button>';
          } else if (String(w.status).toLowerCase() === 'approved') {
            acts = '<button class="btn btn-gold" data-act="paid" data-id="' + esc(w.id) + '">' + esc(t('mark_paid')) + '</button>';
          }
          return '<tr><td>' + esc(w.userName || w.userId || w.user || '') + '<br><span class="small muted">' + esc(w.mobile || '') + '</span></td>' +
            '<td><b>' + fmt(w.coins) + '</b></td><td>' + esc(w.upiId || '') + '</td>' +
            '<td>' + esc(fmtDate(w.createdAt)) + '</td><td>' + statusChip(w.status) +
            (w.txnRef ? '<br><span class="small muted">Ref: ' + esc(w.txnRef) + '</span>' : '') + '</td><td>' + acts + '</td></tr>';
        }).join('') : '<tr><td colspan="6" class="muted">' + esc(t('no_transactions')) + '</td></tr>') +
        '</tbody></table></div>';
      body.querySelectorAll('[data-act]').forEach(function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-id'), act = b.getAttribute('data-act');
          var payload = {};
          if (act === 'paid') {
            var ref = prompt(t('enter_txn_ref'));
            if (!ref) return;
            payload.txnRef = ref;
          }
          adminApi('/admin/withdrawals/' + encodeURIComponent(id) + '/' + act, { method: 'POST', body: payload })
            .then(function () { toast(t('success')); adminTab('withdrawals'); })
            .catch(function (e) { toast(errMsg(e)); });
        });
      });
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'revenue') {
    adminApi('/admin/revenue').then(function (r) {
      function row(l, v) { return '<div class="kv"><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>'; }
      function rupees(p) { return p == null ? '—' : '₹' + (Number(p) / 100).toFixed(2); }
      var userShare = r.userSharePct != null ? r.userSharePct : (r.adminSharePct != null ? 100 - Number(r.adminSharePct) : null);
      body.innerHTML = '<div class="card"><h2>' + esc(t('revenue')) + '</h2>' +
        row(t('total_revenue'), rupees(r.totalRevenuePaise)) +
        row('Admin Share' + (r.adminSharePct != null ? ' (' + r.adminSharePct + '%)' : ''), rupees(r.adminSharePaise)) +
        row('User Reward Share' + (userShare != null ? ' (' + userShare + '%)' : ''), rupees(r.userSharePaise)) +
        row('User Reward Liability', rupees(r.userRewardLiabilityPaise)) +
        row(t('pending_rewards'), fmt(r.pendingRewards)) +
        row('Total Paid Rewards', rupees(r.totalPaidPaise)) +
        row('Net Available Revenue', rupees(r.netAvailablePaise)) +
        '<p class="small muted">Calculated only from actual, verified and eligible advertising revenue after provider deductions.</p></div>';
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'fraud') {
    adminApi('/admin/fraud').then(function (res) {
      var list = asArray(res, 'fraud') || asArray(res, 'alerts') || asArray(res, 'logs');
      body.innerHTML = '<div class="card"><h2>' + esc(t('fraud')) + '</h2>' +
        (list.length ? list.map(function (f) {
          return '<div class="list-item"><div><div><b>' + esc(f.type || f.reason || 'Alert') + '</b></div>' +
            '<div class="small muted">' + esc(f.detail || f.message || '') + ' • ' + esc(f.userId || f.user || '') + '</div></div>' +
            '<div class="small muted">' + esc(fmtDate(f.createdAt)) + '</div></div>';
        }).join('') : '<p class="muted">No fraud alerts. ✅</p>') + '</div>';
    }).catch(function (e) { body.innerHTML = '<p class="error-text">' + esc(errMsg(e)) + '</p>'; });
  }
  if (tab === 'announce') {
    body.innerHTML = '<div class="card"><h2>' + esc(t('announce')) + '</h2>' +
      '<div class="field"><label for="an-title">' + esc(t('subject')) + '</label><input id="an-title"></div>' +
      '<div class="field"><label for="an-body">' + esc(t('message')) + '</label><textarea id="an-body"></textarea></div>' +
      '<button id="btn-announce" class="btn btn-gold btn-big">' + esc(t('send')) + '</button></div>';
    el('btn-announce').addEventListener('click', function () {
      adminApi('/admin/announce', { method: 'POST', body: {
        title: el('an-title').value.trim(), body: el('an-body').value.trim()
      }}).then(function () { toast(t('success')); el('an-title').value = ''; el('an-body').value = ''; })
        .catch(function (e) { toast(errMsg(e)); });
    });
  }
}

/* ============================================================
   ROUTER + BOOT
   ============================================================ */
function route() {
  var hash = location.hash || '#/home';
  var parts = hash.replace(/^#\//, '').split('/');
  var page = parts[0] || 'home';
  if (page !== 'game') cleanupGame();
  if (page === 'admin') { syncChrome(); vAdmin(); return; }
  if (!state.token) {
    if (page !== 'login') { location.hash = '#/login'; return; }
    vLogin(); syncChrome(); return;
  }
  if (page === 'login' || page === '') { location.hash = '#/home'; return; }
  /* Simple user flow only: Levels (home) + Play. Wallet/withdraw/refer/games
     user UI se hata diye gaye hain — purane links home par bhejte hain. */
  if (page === 'play') vPlay(parts[1] || '1');
  else if (page === 'profile') vProfile();
  else if (page === 'home') vHome();
  else if (page === 'ads') vAds();
  else if (page === 'wallet') vWallet();
  else if (page === 'withdraw') vWithdraw();
  else if (page === 'refer') vRefer();
  else if (page === 'games') vGames();
  else if (page === 'game') vGame(parts[1]);
  else if (page === 'support') vSupport();
  else if (page === 'policy') vPolicy(parts[1]);
  else { location.hash = '#/home'; return; }
  syncChrome();
}

function boot() {
  initChrome();
  initAdModal();
  // Prefill referral from ?ref=
  var ref = new URLSearchParams(location.search).get('ref');
  if (ref) sessionStorage.setItem('wep_ref', ref);
  loadConfig().then(function () {
    if (state.token) refreshMe();
    route();
  });
}
document.addEventListener('DOMContentLoaded', boot);
