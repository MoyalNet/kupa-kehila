/**
 * קופת הקהילה – שרת (Google Apps Script)
 * מסד הנתונים הוא הגיליון שאליו הסקריפט מחובר. קבלות נשמרות בתיקייה ב-Google Drive.
 *
 * פריסה: Deploy → New deployment → Web app → Execute as: Me, Who has access: Anyone.
 * קוד הניהול נקבע ב-ADMIN_KEY למטה (או ב-Script Properties בשם ADMIN_KEY).
 */

const ADMIN_KEY = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '__ADMIN_KEY__';
const RECEIPTS_FOLDER = 'קופת הקהילה – קבלות';

const SHEETS = {
  settings: { name: 'הגדרות', cols: ['json'] },
  cats: { name: 'קטגוריות', cols: ['id', 'name', 'budget', 'visible', 'order'] },
  refunds: { name: 'בקשות החזר', cols: ['id', 'createdAt', 'kind', 'catId', 'catName', 'other', 'amount', 'desc', 'date', 'name', 'phone', 'payMethod', 'payDetails', 'fileId', 'fileType', 'status', 'adminNote', 'updatedAt'] },
  payments: { name: 'דמי קהילה', cols: ['id', 'createdAt', 'family', 'phone', 'track', 'tier', 'amount', 'method', 'payer', 'note', 'fileId', 'fileType', 'status', 'adminNote', 'updatedAt'] }
};

const DEFAULT_SETTINGS = {
  org: 'הקהילה',
  coordinator: 'הרכזת',
  coordinatorWhatsapp: '',
  dues: {
    title: 'דמי קהילה',
    notice: '',
    note: '',
    tiers: [
      { label: 'זוג, או זוג עם ילד אחד', amount: 150 },
      { label: 'זוג עם 2 ילדים', amount: 280 },
      { label: 'זוג עם 3 ילדים', amount: 540 },
      { label: 'זוג עם 4 ילדים ומעלה', amount: 700 }
    ],
    tierNote: 'ילדים מתחת לגיל 18',
    avrech: { enabled: true, discount: 20, label: 'אברכים' },
    hardship: '',
    methods: {
      paybox: { enabled: true, phone: '', link: '', note: '' },
      bank: { enabled: true, bank: '', branch: '', account: '', owner: '', note: '' }
    },
    screenshot: 'opt'
  },
  refund: {
    title: 'דיווח הוצאה והחזר כספי',
    invoiceName: '',
    intro: '',
    receipt: 'req',
    payMethods: { bit: true, paybox: true, bank: true },
    other: true
  }
};

/* ---------------- HTTP ---------------- */

function doGet(e) {
  try {
    const a = (e.parameter.a || 'config');
    if (a === 'config') return out_({ ok: true, config: publicConfig_() });
    if (a === 'status') return out_({ ok: true, items: statusOf_(String(e.parameter.ids || '').split(',').filter(String)) });
    return out_({ ok: false, error: 'unknown' });
  } catch (err) { return out_({ ok: false, error: String(err) }); }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.a === 'refund' || body.a === 'payment') {
      if (!allow_('sub', 60, 600)) return out_({ ok: false, error: 'busy' });
      lock.waitLock(20000);
      return out_({ ok: true, id: body.a === 'refund' ? addRefund_(body.data || {}) : addPayment_(body.data || {}) });
    }
    if (body.a === 'admin') {
      if (count_('authfail') >= 20) return out_({ ok: false, error: 'locked' });
      if (!body.key || String(body.key) !== ADMIN_KEY) { allow_('authfail', 1e9, 900); return out_({ ok: false, error: 'auth' }); }
      lock.waitLock(20000);
      return out_(admin_(body));
    }
    return out_({ ok: false, error: 'unknown' });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

// Simple counters in CacheService (shared, no per-IP data in Apps Script).
function count_(k) { return Number(CacheService.getScriptCache().get('rl_' + k) || 0); }
function allow_(k, max, sec) {
  const c = CacheService.getScriptCache(), n = Number(c.get('rl_' + k) || 0);
  if (n >= max) return false;
  c.put('rl_' + k, String(n + 1), sec);
  return true;
}

function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ---------------- storage helpers ---------------- */

function sheet_(key) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const def = SHEETS[key];
  let sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.cols.length).setValues([def.cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setRightToLeft(true);
  }
  return sh;
}

function rows_(key) {
  const sh = sheet_(key), cols = SHEETS[key].cols;
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, cols.length).getValues().map(function (r, i) {
    const o = { _row: i + 2 };
    cols.forEach(function (c, j) { o[c] = r[j] instanceof Date ? r[j].toISOString() : r[j]; });
    return o;
  });
}

function append_(key, obj) {
  const cols = SHEETS[key].cols;
  sheet_(key).appendRow(cols.map(function (c) { return obj[c] === undefined ? '' : obj[c]; }));
}

function update_(key, id, patch) {
  const sh = sheet_(key), cols = SHEETS[key].cols;
  const r = rows_(key).filter(function (x) { return String(x.id) === String(id); })[0];
  if (!r) throw new Error('not found');
  Object.keys(patch).forEach(function (k) {
    const j = cols.indexOf(k);
    if (j >= 0) sh.getRange(r._row, j + 1).setValue(patch[k]);
  });
}

function settings_() {
  const sh = sheet_('settings');
  const v = sh.getLastRow() >= 2 ? sh.getRange(2, 1).getValue() : '';
  let s = {};
  try { s = v ? JSON.parse(v) : {}; } catch (e) { s = {}; }
  return merge_(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), s);
}

function saveSettings_(s) { sheet_('settings').getRange(2, 1).setValue(JSON.stringify(s)); }

function merge_(base, over) {
  Object.keys(over || {}).forEach(function (k) {
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) merge_(base[k], over[k]);
    else base[k] = over[k];
  });
  return base;
}

function cats_() {
  return rows_('cats').map(function (c) {
    return { id: String(c.id), name: String(c.name), budget: Number(c.budget) || 0, visible: c.visible === true || c.visible === 'TRUE', order: Number(c.order) || 0 };
  }).sort(function (a, b) { return a.order - b.order; });
}

function newId_(prefix) { return prefix + Utilities.getUuid().replace(/-/g, '').slice(0, 10); }

function clean_(v, n) { return String(v == null ? '' : v).replace(/^[=+\-@]/, "'$&").slice(0, n || 200); }

/* ---------------- public ---------------- */

function publicConfig_() {
  const s = settings_();
  return {
    org: s.org, coordinator: s.coordinator, coordinatorWhatsapp: s.coordinatorWhatsapp,
    dues: s.dues, refund: s.refund,
    cats: cats_().filter(function (c) { return c.visible; }).map(function (c) { return { id: c.id, name: c.name }; })
  };
}

function statusOf_(ids) {
  ids = ids.slice(0, 50);
  const want = {}; ids.forEach(function (i) { want[i] = 1; });
  const outp = [];
  rows_('refunds').forEach(function (r) { if (want[r.id]) outp.push({ id: r.id, status: r.status }); });
  rows_('payments').forEach(function (r) { if (want[r.id]) outp.push({ id: r.id, status: r.status }); });
  return outp;
}

function saveFile_(f, prefix) {
  if (!f || !f.b64) return { id: '', type: '' };
  const type = String(f.type || 'application/octet-stream');
  if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(type)) throw new Error('סוג קובץ לא נתמך');
  const bytes = Utilities.base64Decode(f.b64);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('הקובץ גדול מדי');
  const it = DriveApp.getFoldersByName(RECEIPTS_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(RECEIPTS_FOLDER);
  const ext = type === 'application/pdf' ? '.pdf' : '.jpg';
  const file = folder.createFile(Utilities.newBlob(bytes, type, prefix + ext));
  return { id: file.getId(), type: type };
}

function addRefund_(d) {
  const cats = cats_();
  const cat = cats.filter(function (c) { return c.id === String(d.catId); })[0];
  const amount = Math.round(Number(d.amount) * 100) / 100;
  if (!(amount > 0) || amount > 100000) throw new Error('סכום לא תקין');
  if (!d.name) throw new Error('חסר שם');
  const id = newId_('r');
  const f = saveFile_(d.file, id);
  append_('refunds', {
    id: id, createdAt: new Date(), kind: d.kind === 'deposit' ? 'deposit' : 'refund',
    catId: cat ? cat.id : (d.catId === 'other' ? 'other' : ''), catName: cat ? cat.name : (d.catId === 'other' ? 'אחר' : ''),
    other: clean_(d.other, 80), amount: amount, desc: clean_(d.desc, 200), date: clean_(d.date, 20),
    name: clean_(d.name, 80), phone: clean_(d.phone, 30), payMethod: clean_(d.payMethod, 20), payDetails: clean_(d.payDetails, 200),
    fileId: f.id, fileType: f.type, status: 'new', adminNote: '', updatedAt: new Date()
  });
  return id;
}

function addPayment_(d) {
  const amount = Math.round(Number(d.amount) * 100) / 100;
  if (!(amount > 0) || amount > 100000) throw new Error('סכום לא תקין');
  if (!d.family) throw new Error('חסר שם משפחה');
  const id = newId_('p');
  const f = saveFile_(d.file, id);
  append_('payments', {
    id: id, createdAt: new Date(), family: clean_(d.family, 80), phone: clean_(d.phone, 30),
    track: d.track === 'avrech' ? 'avrech' : 'regular', tier: clean_(d.tier, 80), amount: amount,
    method: clean_(d.method, 20), payer: clean_(d.payer, 80), note: clean_(d.note, 200),
    fileId: f.id, fileType: f.type, status: 'pending', adminNote: '', updatedAt: new Date()
  });
  return id;
}

/* ---------------- admin ---------------- */

function admin_(b) {
  const op = b.op;
  if (op === 'load') {
    return { ok: true, settings: settings_(), cats: cats_(), refunds: rows_('refunds').map(strip_), payments: rows_('payments').map(strip_) };
  }
  if (op === 'saveSettings') { saveSettings_(merge_(settings_(), b.settings || {})); return { ok: true, settings: settings_() }; }
  if (op === 'saveCats') {
    const sh = sheet_('cats');
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, SHEETS.cats.cols.length).clearContent();
    const list = (b.cats || []).map(function (c, i) { return [String(c.id || newId_('c')), clean_(c.name, 60), Number(c.budget) || 0, !!c.visible, i]; });
    if (list.length) sh.getRange(2, 1, list.length, SHEETS.cats.cols.length).setValues(list);
    return { ok: true, cats: cats_() };
  }
  if (op === 'setRefund') { if (['new', 'approved', 'paid', 'rejected'].indexOf(b.status) < 0) return { ok: false, error: 'status' }; update_('refunds', b.id, { status: b.status, adminNote: clean_(b.note || '', 200), updatedAt: new Date() }); return { ok: true }; }
  if (op === 'setPayment') { if (['pending', 'confirmed', 'rejected'].indexOf(b.status) < 0) return { ok: false, error: 'status' }; update_('payments', b.id, { status: b.status, adminNote: clean_(b.note || '', 200), updatedAt: new Date() }); return { ok: true }; }
  if (op === 'addPayment') { const id = addPayment_(b.data || {}); update_('payments', id, { status: 'confirmed' }); return { ok: true, id: id }; }
  if (op === 'delete') {
    const coll = b.coll === 'payments' ? 'payments' : 'refunds';
    const r = rows_(coll).filter(function (x) { return String(x.id) === String(b.id); })[0];
    if (!r) return { ok: false, error: 'not found' };
    if (r.fileId) { try { DriveApp.getFileById(String(r.fileId)).setTrashed(true); } catch (x) {} }
    sheet_(coll).deleteRow(r._row);
    return { ok: true };
  }
  if (op === 'file') {
    const fid = String(b.fileId || '');
    const known = rows_('refunds').concat(rows_('payments')).some(function (x) { return fid && String(x.fileId) === fid; });
    if (!known) return { ok: false, error: 'not found' };
    const f = DriveApp.getFileById(fid);
    return { ok: true, type: f.getMimeType(), b64: Utilities.base64Encode(f.getBlob().getBytes()) };
  }
  return { ok: false, error: 'unknown op' };
}

function strip_(r) { delete r._row; return r; }

/** הרצה ידנית חד-פעמית מהעורך: יוצרת את הגיליונות וממלאת ברירות מחדל */
function setup() {
  Object.keys(SHEETS).forEach(sheet_);
  const sh = sheet_('settings');
  if (sh.getLastRow() < 2) saveSettings_(DEFAULT_SETTINGS);
  return 'ok';
}
