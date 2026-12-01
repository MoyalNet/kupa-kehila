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
  var KEY = /(סה.?\s?[כב]|סך\s*ה?כל|לתשלום|לתשלו|total|amount|שולם|סכום\s*כולל|כולל\s*מע|נטו\s*לתשלום|סה״כ|סה"כ)/i;
  var SKIP_STORE = /(חשבונית|קבלה|עוסק|ח\.?\s?פ|ע\.?\s?מ|טל|פקס|כתובת|מס[׳']?|תאריך|שעה|קופה|www|http|@|\d{5,})/i;

  function numbers(line) {
    var out = [], re = /(\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?/g, m;
    while ((m = re.exec(line))) {
      var whole = m[1].replace(/[,\s]/g, ''), dec = m[2] || '';
      var v = parseFloat(whole + (dec ? '.' + (dec.length === 1 ? dec + '0' : dec) : ''));
      if (!isNaN(v)) out.push({ v: v, dec: !!dec });
    }
    return out;
  }

  function parse(text) {
    var raw = String(text || '').replace(/\r/g, '');
    var lines = raw.split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    var res = { amount: 0, date: '', store: '', text: raw };

    // סכום: קודם שורות עם "סה״כ / לתשלום", אחרת המספר העשרוני הגדול ביותר
    var best = 0;
    lines.forEach(function (l, i) {
      if (!KEY.test(l)) return;
      var ns = numbers(l).concat(i + 1 < lines.length ? numbers(lines[i + 1]) : []).filter(function (n) { return n.v > 0 && n.v < 100000 && (n.dec || n.v < 10000); });
      ns.forEach(function (n) { if (n.dec && n.v > best) best = n.v; });
      if (!best) ns.forEach(function (n) { if (n.v > best && !/\d{1,2}[\/.\-]\d{1,2}/.test(l)) best = n.v; });
    });
    if (!best) {
      lines.forEach(function (l) {
        if (/\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}/.test(l) || /\d{2}:\d{2}/.test(l)) return;
        numbers(l).forEach(function (n) { if (n.dec && n.v > best && n.v < 50000) best = n.v; });
      });
    }
    res.amount = Math.round(best * 100) / 100;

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
