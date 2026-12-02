/* קופת הקהילה – עזרים משותפים לדפי החברים ולממשק הניהול */
(function () {
  'use strict';
  // כתובת השרת (Google Apps Script Web App). ריק = מצב הדגמה מקומי.
  var API = window.KUPA_API || '';

  var K = window.Kupa = {};
  K.api = API;
  K.demo = !API;

  K.$ = function (s, r) { return (r || document).querySelector(s); };
  K.$$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  K.esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  K.nf = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 });
  K.money = function (n) { return '⁦' + K.nf.format(Math.round((+n || 0) * 100) / 100) + ' ₪⁩'; };
  K.today = function () { var d = new Date(); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); };
  K.time = function (d) { d = d ? new Date(d) : new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  K.date = function (d) { if (!d) return ''; d = new Date(d); if (isNaN(d)) return ''; return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear(); };
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  K.store = {
    get: function (k, d) { try { var v = localStorage.getItem('kupa.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('kupa.' + k, JSON.stringify(v)); } catch (e) {} }
  };

  K.toast = function (t) {
    var el = K.$('#toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = t; el.classList.add('show');
    clearTimeout(K._tt); K._tt = setTimeout(function () { el.classList.remove('show'); }, 3200);
  };

  /* ---- sprite (סמל הסל) ---- */
  K.sprite = function (base) {
    return fetch((base || '') + 'assets/sprite.svg').then(function (r) { return r.text(); }).then(function (t) {
      var d = document.createElement('div'); d.style.display = 'none'; d.setAttribute('aria-hidden', 'true'); d.innerHTML = t;
      document.body.insertBefore(d, document.body.firstChild);
    }).catch(function () {});
  };

  /* ---- server calls ---- */
  K.get = function (params) {
    if (K.demo) return Promise.resolve(K.demoGet(params));
    var q = Object.keys(params).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return fetch(API + '?' + q, { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (r) { if (r && r.error === 'busy') throw new Error('יש עומס רגעי. נסו שוב בעוד כמה דקות.'); return r; });
  };
  K.post = function (body) {
    if (K.demo) return new Promise(function (res) { setTimeout(function () { res(K.demoPost(body)); }, 700); });
    return fetch(API, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (r) { if (r && r.error === 'busy') throw new Error('יש עומס רגעי. נסו שוב בעוד כמה דקות.'); return r; });
  };

  /* ---- config with local cache (opens instantly, then refreshes) ---- */
  K.config = function (onData) {
    var cached = K.store.get('config', null);
    if (cached) onData(cached, true);
    return K.get({ a: 'config' }).then(function (r) {
      if (r && r.ok) { K.store.set('config', r.config); onData(r.config, false); }
      else if (!cached) throw new Error((r && r.error) || 'שגיאה');
    });
  };

  /* ---- file → base64 (images shrunk on the phone before upload) ---- */
  K.readFile = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve(null);
      var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (isPdf) {
        if (file.size > 6 * 1024 * 1024) return reject(new Error('קובץ ה-PDF גדול מדי (עד 6MB)'));
        var fr = new FileReader();
        fr.onload = function () { resolve({ type: 'application/pdf', b64: String(fr.result).split(',')[1], preview: '' }); };
        fr.onerror = reject; fr.readAsDataURL(file); return;
      }
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1600 / Math.max(img.width, img.height));
        var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        var data = c.toDataURL('image/jpeg', 0.78); URL.revokeObjectURL(url);
        resolve({ type: 'image/jpeg', b64: data.split(',')[1], preview: data });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('לא הצלחנו לפתוח את התמונה. נסו צילום רגיל (JPG)')); };
      img.src = url;
    });
  };

  K.copy = function (text, btn) {
    var done = function () { if (btn) { var o = btn.textContent; btn.textContent = 'הועתק ✓'; setTimeout(function () { btn.textContent = o; }, 1600); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { K.toast('לא הצלחנו להעתיק'); });
    else { var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) {} t.remove(); }
  };

  K.wa = function (phone) {
    var p = String(phone || '').replace(/\D/g, '');
    if (!p) return '';
    if (p.charAt(0) === '0') p = '972' + p.slice(1);
    return 'https://wa.me/' + p;
  };

  /* ---- my items (kept on this phone only) ---- */
  K.mine = {
    list: function (kind) { return K.store.get('mine', []).filter(function (x) { return !kind || x.kind === kind; }); },
    add: function (item) { var l = K.store.get('mine', []); l.unshift(item); K.store.set('mine', l.slice(0, 30)); },
    refresh: function (kind) {
      var l = K.mine.list(kind); if (!l.length) return Promise.resolve(l);
      return K.get({ a: 'status', ids: l.map(function (x) { return x.id; }).join(',') }).then(function (r) {
        if (!r || !r.ok) return l;
        var all = K.store.get('mine', []), by = {};
        r.items.forEach(function (i) { by[i.id] = i.status; });
        all.forEach(function (x) { if (by[x.id]) x.status = by[x.id]; });
        K.store.set('mine', all);
        return all.filter(function (x) { return !kind || x.kind === kind; });
      }).catch(function () { return l; });
    }
  };

  K.statusText = {
    'new': ['ממתין לאישור', 'wait'], approved: ['אושר · יועבר בקרוב', 'ok'], paid: ['הכסף הועבר', 'ok'], rejected: ['לא אושר · כדאי לדבר עם הרכזת', 'no'],
    pending: ['ממתין לאישור', 'wait'], confirmed: ['התשלום התקבל', 'ok']
  };

  /* ---- demo mode (no server yet): everything stays on this device ---- */
  var DEMO = {
    org: 'הקהילה', coordinator: 'הרכזת', coordinatorWhatsapp: '',
    dues: { title: 'דמי קהילה', notice: 'גרסת הדגמה: שום דבר לא נשלח באמת.', tiers: [{ label: 'זוג, או זוג עם ילד אחד', amount: 150 }, { label: 'זוג עם 2 ילדים', amount: 280 }, { label: 'זוג עם 3 ילדים', amount: 540 }, { label: 'זוג עם 4 ילדים ומעלה', amount: 700 }], tierNote: 'ילדים מתחת לגיל 18', avrech: { enabled: true, discount: 20, label: 'אברכים' }, hardship: '', methods: { paybox: { enabled: true, phone: '050-000-0000', link: '', note: '' }, bank: { enabled: true, bank: '[בנק]', branch: '[000]', account: '[000000]', owner: '[שם]', note: '' } }, screenshot: 'opt' },
    refund: { title: 'דיווח הוצאה והחזר כספי', invoiceName: '[שם העמותה]', intro: '', receipt: 'req', payMethods: { bit: true, paybox: true, bank: true }, other: true },
    cats: [{ id: 'c1', name: 'אירועי קהילה' }, { id: 'c2', name: 'פעילות חוץ' }, { id: 'c3', name: 'פעילויות ילדים' }, { id: 'c4', name: 'נשים' }]
  };
  K.demoGet = function (p) { if (p.a === 'config') return { ok: true, config: DEMO }; if (p.a === 'status') return { ok: true, items: [] }; return { ok: false }; };
  K.demoPost = function () { return { ok: true, id: 'demo' + Date.now().toString(36) }; };
})();
