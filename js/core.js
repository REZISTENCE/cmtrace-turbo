/* CMTrace Turbo — core helpers */
window.CMT = window.CMT || {};
(function (CMT) {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  CMT.$ = $;
  CMT.$$ = $$;

  CMT.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  CMT.pad = function (n, w) {
    var s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
  };

  CMT.clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, v)); };

  CMT.baseName = function (p) {
    var s = String(p || '').replace(/[\\/]+$/, '');
    var i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    return i >= 0 ? s.slice(i + 1) : s;
  };

  CMT.dirName = function (p) {
    var s = String(p || '').replace(/[\\/]+$/, '');
    var i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
    return i > 0 ? s.slice(0, i) : (i === 0 ? s.slice(0, 1) : '');
  };

  CMT.fmtBytes = function (n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1048576).toFixed(n < 10485760 ? 2 : 1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  };

  CMT.fmtInt = function (n) {
    try { return Number(n).toLocaleString('en-US'); } catch (e) { return String(n); }
  };

  CMT.fmtClock = function (ms) {
    var d = new Date(ms);
    var now = new Date();
    var hm = CMT.pad(d.getHours(), 2) + ':' + CMT.pad(d.getMinutes(), 2);
    if (d.toDateString() === now.toDateString()) return hm;
    return CMT.pad(d.getMonth() + 1, 2) + '-' + CMT.pad(d.getDate(), 2) + ' ' + hm;
  };

  CMT.debounce = function (fn, ms) {
    var t = null;
    var wrapped = function () {
      var args = arguments, self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
    };
    wrapped.cancel = function () { if (t) { clearTimeout(t); t = null; } };
    wrapped.flush = function () { if (t) { clearTimeout(t); t = null; fn.call(this); } };
    return wrapped;
  };

  CMT.uid = (function () { var n = 0; return function (prefix) { n += 1; return (prefix || 'id') + n; }; })();

  var storage = {
    get: function (key, fallback) {
      try {
        var raw = window.localStorage.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    },
    remove: function (key) {
      try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ }
    }
  };
  CMT.storage = storage;

  CMT.toast = function (msg, kind, ms) {
    var stack = $('#toastStack');
    if (!stack) return;
    var icons = { info: '\uf05a', ok: '\uf058', error: '\uf057', warn: '\uf071' };
    var el = document.createElement('div');
    el.className = 'toast' + (kind && kind !== 'info' ? ' ' + kind : '');
    el.innerHTML = '<span class="nf" aria-hidden="true">' + (icons[kind] || icons.info) + '</span><span>' + CMT.esc(msg) + '</span>';
    stack.appendChild(el);
    while (stack.children.length > 4) stack.removeChild(stack.firstChild);
    var life = ms || (kind === 'error' ? 5200 : 2800);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 230);
    }, life);
  };

  CMT.copyText = function (text) {
    function legacyCopy(value) {
      var ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      return ok;
    }
    if (navigator.clipboard && window.isSecureContext && typeof navigator.clipboard.writeText === 'function') {
      // The async clipboard can stay pending forever when the document is not focused; fall back after a short wait.
      return new Promise(function (resolve) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          resolve(legacyCopy(text));
        }, 900);
        navigator.clipboard.writeText(text).then(function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(true);
        }, function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(legacyCopy(text));
        });
      });
    }
    return Promise.resolve(legacyCopy(text));
  };

  CMT.download = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 400);
  };

  /** CMTrace-style elapsed time string. */
  CMT.formatElapsed = function (ms) {
    var neg = ms < 0;
    ms = Math.abs(Math.round(ms));
    var h = Math.floor(ms / 3600000);
    var m = Math.floor((ms % 3600000) / 60000);
    var s = Math.floor((ms % 60000) / 1000);
    var milli = ms % 1000;
    var total = (ms / 1000).toFixed(3);
    return (neg ? '-' : '') + 'Elapsed time is ' + h + 'h ' + m + 'm ' + s + 's ' + milli + 'ms (' + total + ' seconds)';
  };

  /** Subsequence fuzzy matcher for the command palette. Returns a score (higher is better) or -1. */
  CMT.fuzzyScore = function (query, text) {
    if (!query) return 0;
    var q = query.toLowerCase();
    var t = text.toLowerCase();
    var qi = 0, score = 0, streak = 0, last = -2;
    for (var i = 0; i < t.length && qi < q.length; i++) {
      if (t[i] === q[qi]) {
        qi++;
        if (i === last + 1) { streak++; score += 4 + streak * 2; } else { streak = 0; score += 1; }
        if (i === 0 || /[\s\-_\/]/.test(t[i - 1])) score += 6;
        last = i;
      }
    }
    return qi === q.length ? score : -1;
  };

  /** Escape a string so it can be embedded in a RegExp. */
  CMT.escapeRegExp = function (s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

})(window.CMT);
