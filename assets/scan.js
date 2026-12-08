/* קופת הקהילה – סורק חשבוניות
 * קורא את החשבונית בדפדפן של החבר: תמונה → זיהוי טקסט (Tesseract, עברית), PDF → שכבת הטקסט (pdf.js).
 * מחזיר הצעה לסכום, תאריך ושם בית העסק. החבר תמיד יכול לתקן.
 */
(function () {
  'use strict';
  var TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  var PDFW = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  var loaded = {};

  function load(src) {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = res; s.onerror = function () { delete loaded[src]; rej(new Error('load')); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }

  /* ---------- text → fields ---------- */
  // דירוג שורות סכום: הגבוה מנצח. שורות "שליליות" (עודף, מזומן שנמסר, מע"מ, הנחה) לעולם לא נבחרות.
  var RULES = [
    [/(סה.?\s?[כב].{0,4}לתשלו|נטו\s*לתשלו|לתשלו|total\s*due|amount\s*due|balance\s*due|grand\s*total|to\s*pay)/i, 10],
    [/(סכום\s*(ה)?(עסקה|חיוב|כולל|לחיוב)|סה.?\s?[כב].{0,3}(כולל|כ\.?\s?מע)|כולל\s*מע|total\s*incl|incl\.?\s*vat)/i, 9],
    [/(סה.?\s?[כב]|סה״כ|סה"כ|סך\s*ה?כל|^\s*total\b|\btotal\s*[:₪]|\btotal\s*$|\btotal\b)/i, 7],
    [/(אשראי|כרטיס|ויזה|visa|master\s*card|mastercard|isracard|ישראכרט|אמריקן|amex|diners|דיינרס|credit|ביט\b|bit\b|פייבוקס|paybox|apple\s*pay|google\s*pay|העברה)/i, 5]
  ];
  var NEG = /(עודף|change\b|מזומן|cash|התקבל|נתקבל|tender|received|מע.?\s?מ(?!.{0,6}כולל)|vat\b|\btax\b|הנחה|חסכת|חיסכון|discount|saving|ביניים|subtotal|sub\s*total|לפני\s*מע|ללא\s*מע|נקוד|points|יתרה\s*בכרטיס|טיפ|tip\b|פיקדון|deposit)/i;
  var CASH = /(מזומן|cash|התקבל|נתקבל|tender)/i, CHANGE = /(עודף|change\b)/i;
  var DATEISH = /\d{1,2}\s?[\/.\-]\s?\d{1,2}\s?[\/.\-]\s?\d{2,4}|\d{1,2}:\d{2}/;
  var SKIP_STORE = /(חשבונית|קבלה|עוסק|ח\.?\s?פ|ע\.?\s?מ|טל|פקס|כתובת|מס[׳']?|תאריך|שעה|קופה|www|http|@|\d{5,})/i;

  function numbers(line) {
    var out = [], re = /(\d{1,3}(?:,\d{3})+|\d+)(?:\s?[.,]\s?(\d{1,2}))?(?!\d)/g, m;
    line = String(line).replace(DATEISH, ' ').replace(/\b0\d{1,2}-?\d{6,7}\b/g, ' '); // בלי תאריכים, שעות וטלפונים
    while ((m = re.exec(line))) {
      var whole = m[1].replace(/,/g, ''), dec = m[2] || '';
      if (whole.length > 6) continue; // מספרי עוסק / אסמכתא
      var v = parseFloat(whole + (dec ? '.' + (dec.length === 1 ? dec + '0' : dec) : ''));
      if (!isNaN(v) && v > 0 && v < 100000) out.push({ v: v, dec: !!dec });
    }
    return out;
  }
  function pick(ns) { // מספר עשרוני עדיף; מבין כמה – האחרון בשורה בעברית הוא לרוב השמאלי = הסכום
    var d = ns.filter(function (n) { return n.dec; });
    if (d.length) return d.reduce(function (a, b) { return b.v > a.v ? b : a; }).v;
    var w = ns.filter(function (n) { return n.v < 10000; });
    return w.length ? w.reduce(function (a, b) { return b.v > a.v ? b : a; }).v : 0;
  }
  function lineNums(lines, i) { // מספרים בשורה, ואם אין – בשורה הבאה כשהיא רק מספר
    var ns = numbers(lines[i]);
    if (!ns.length && i + 1 < lines.length && !/[א-תa-z]{2,}/i.test(lines[i + 1])) ns = numbers(lines[i + 1]);
    return ns;
  }

  function findAmount(lines) {
    var cands = [], cash = 0, change = 0;
    lines.forEach(function (l, i) {
      if (CHANGE.test(l)) { change = pick(lineNums(lines, i)) || change; return; }
      if (CASH.test(l)) { cash = Math.max(cash, pick(lineNums(lines, i))); return; }
      for (var r = 0; r < RULES.length; r++) {
        if (!RULES[r][0].test(l)) continue;
        var w = RULES[r][1];
        if (w < 9 && NEG.test(l)) return; // "סה״כ כולל מע״מ" נשאר; "סה״כ ביניים", "מע״מ" לא
        var ns = lineNums(lines, i);
        if (w === 5) ns = ns.filter(function (n) { return n.dec; }); // בשורת אשראי: לא 4 ספרות הכרטיס
        var v = pick(ns); if (v) cands.push({ v: v, w: w, i: i });
        return;
      }
    });
    var paid = cash && change && cash > change ? Math.round((cash - change) * 100) / 100 : 0;
    if (paid) { // מזומן פחות עודף = הסכום ששולם; מאמת או מכריע
      var match = cands.filter(function (c) { return Math.abs(c.v - paid) < 0.05; });
      if (match.length || !cands.length) return { v: paid, sure: true };
    }
    if (cands.length) {
      var top = Math.max.apply(null, cands.map(function (c) { return c.w; }));
      var tops = cands.filter(function (c) { return c.w === top; });
      // כמה שורות באותה דרגה: הסכום שמופיע הכי הרבה, ואם אין – האחרון בקבלה (הסה"כ בתחתית)
      var count = {}; tops.forEach(function (c) { count[c.v] = (count[c.v] || 0) + 1; });
      tops.sort(function (a, b) { return (count[b.v] - count[a.v]) || (b.i - a.i); });
      // סכום שמופיע גם בשורת אשראי מחזק את הבחירה
      var card = cands.filter(function (c) { return c.w === 5; }).map(function (c) { return c.v; });
      var both = tops.filter(function (c) { return card.indexOf(c.v) >= 0; });
      return { v: (both[0] || tops[0]).v, sure: top >= 7 };
    }
    // אין מילת מפתח: המספר העשרוני הגדול שאינו מזומן/עודף/מע"מ
    var best = 0;
    lines.forEach(function (l) {
      if (NEG.test(l) || CASH.test(l) || CHANGE.test(l)) return;
      numbers(l).forEach(function (n) { if (n.dec && n.v > best && n.v < 50000 && n.v !== cash) best = n.v; });
    });
    return { v: best, sure: false };
  }

  function parse(text) {
    var raw = String(text || '').replace(/\r/g, '');
    var lines = raw.split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    var res = { amount: 0, sure: false, date: '', store: '', text: raw };
    var a = findAmount(lines);
    res.amount = Math.round((a.v || 0) * 100) / 100; res.sure = !!a.sure && res.amount > 0;

    // תאריך
    var dm, dre = /(\d{1,2})\s?[\/.\-]\s?(\d{1,2})\s?[\/.\-]\s?(\d{2,4})/g;
    while ((dm = dre.exec(raw))) {
      var d = +dm[1], mo = +dm[2], y = +dm[3];
      if (y < 100) y += 2000;
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 2015 && y <= 2100) {
        res.date = (d < 10 ? '0' : '') + d + '/' + (mo < 10 ? '0' : '') + mo + '/' + y; break;
      }
    }

    // שם בית העסק: שורה ראשונה עם מספיק אותיות עבריות
    for (var i = 0; i < Math.min(lines.length, 8); i++) {
      var l = lines[i], heb = (l.match(/[א-ת]/g) || []).length;
      if (heb >= 3 && !SKIP_STORE.test(l)) { res.store = l.replace(/[^א-ת0-9 "'׳״\-–.&]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40); if (res.store.length >= 3) break; res.store = ''; }
    }
    return res;
  }

  /* ---------- image → text ---------- */
  function prep(dataUrl) {
    // גווני אפור + חידוד ניגודיות: עוזר מאוד לקבלות תרמיות דהויות
    return new Promise(function (res) {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, 2000 / Math.max(img.width, img.height));
        var c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        var x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
        try {
          var id = x.getImageData(0, 0, c.width, c.height), p = id.data;
          for (var i = 0; i < p.length; i += 4) {
            var g = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
            g = g < 110 ? Math.max(0, g * 0.55) : Math.min(255, (g - 110) * 1.6 + 110);
            p[i] = p[i + 1] = p[i + 2] = g;
          }
          x.putImageData(id, 0, 0);
        } catch (e) {}
        res(c.toDataURL('image/png'));
      };
      img.onerror = function () { res(dataUrl); };
      img.src = dataUrl;
    });
  }

  function ocr(dataUrl, progress) {
    return load(TESS).then(function () {
      return window.Tesseract.createWorker(window.KUPA_OCR_LANG || 'heb+eng', 1, {
        logger: function (m) { if (m && m.status === 'recognizing text' && progress) progress(Math.round((m.progress || 0) * 100)); }
      });
    }).then(function (worker) {
      return prep(dataUrl).then(function (img) { return worker.recognize(img); }).then(function (r) {
        worker.terminate(); return r.data.text || '';
      }, function (e) { worker.terminate(); throw e; });
    });
  }

  /* ---------- pdf → text (or image when scanned) ---------- */
  function pdfText(b64, progress) {
    return load(PDFJS).then(function () {
      var lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = PDFW;
      var bin = atob(b64), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return lib.getDocument({ data: u8 }).promise;
    }).then(function (pdf) {
      var pages = [], n = Math.min(pdf.numPages, 3);
      for (var p = 1; p <= n; p++) pages.push(pdf.getPage(p));
      return Promise.all(pages).then(function (ps) {
        return Promise.all(ps.map(function (pg) { return pg.getTextContent(); })).then(function (tcs) {
          var text = tcs.map(function (tc) {
            var rows = {};
            tc.items.forEach(function (it) { var y = Math.round(it.transform[5] / 3); (rows[y] = rows[y] || []).push(it); });
            return Object.keys(rows).sort(function (a, b) { return b - a; }).map(function (y) {
              return rows[y].sort(function (a, b) { return b.transform[4] - a.transform[4]; }).map(function (it) { return it.str; }).join(' ');
            }).join('\n');
          }).join('\n');
          if (text.replace(/\s/g, '').length > 25) return text;
          // PDF סרוק: מציירים את העמוד הראשון ומריצים זיהוי טקסט
          var vp = ps[0].getViewport({ scale: 2 }), c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          return ps[0].render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () { return ocr(c.toDataURL('image/png'), progress); });
        });
      });
    });
  }

  window.KupaScan = {
    parse: parse,
    read: function (file, progress) {
      var job = file.type === 'application/pdf' ? pdfText(file.b64, progress) : ocr(file.preview || ('data:' + file.type + ';base64,' + file.b64), progress);
      return job.then(parse);
    }
  };
})();
