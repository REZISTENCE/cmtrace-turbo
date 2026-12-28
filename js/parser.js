/* CMTrace Turbo — log parsers (CCM, legacy "simple", plain text) */
(function (CMT) {
  'use strict';

  var CCM_PREFIX = '<![LOG[';
  var CCM_MARK = ']LOG]!>';
  var SIMPLE_RE = /^(.*?)\s*\$\$<([^>]*)><([^<>]+)><thread=([^>]*)>\s*$/;

  function parseAttrs(tail) {
    var attrs = {};
    var re = /(\w+)="([^"]*)"/g;
    var m;
    while ((m = re.exec(tail))) attrs[m[1]] = m[2];
    return attrs;
  }

  /** Parse a CCM-format record. Returns null when the buffer is not (yet) a complete record. */
  function tryParseCcm(buf) {
    if (!buf || buf.lastIndexOf(CCM_PREFIX, 0) !== 0) return null;
    var end = buf.indexOf(CCM_MARK, CCM_PREFIX.length);
    if (end < 0) return null;
    var tail = buf.slice(end + CCM_MARK.length);
    if (!/(^|\s)time="/.test(tail) && !/(^|\s)date="/.test(tail)) return null;
    var attrs = parseAttrs(tail);
    return {
      format: 'ccm',
      msg: buf.slice(CCM_PREFIX.length, end),
      timeRaw: attrs.time || '',
      dateRaw: attrs.date || '',
      component: attrs.component || '',
      context: attrs.context || '',
      thread: attrs.thread || '',
      file: attrs.file || '',
      typeRaw: attrs.type != null ? attrs.type : '',
      ts: combineDateTime(attrs.date, attrs.time)
    };
  }

  /** Parse the legacy ConfigMgr "simple" format: message  $$<Component><MM-DD-YYYY HH:mm:ss.SSS+00><thread=1234 (0x4D2)> */
  function tryParseSimple(line) {
    var m = SIMPLE_RE.exec(line);
    if (!m) return null;
    var dt = m[3].trim();
    var dm = /^(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4})\s+(\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2,4})?)$/i.exec(dt);
    var dateRaw = dm ? dm[1] : '';
    var timeRaw = dm ? dm[2] : '';
    return {
      format: 'simple',
      msg: m[1].replace(/\s+$/, ''),
      timeRaw: timeRaw,
      dateRaw: dateRaw,
      component: m[2].trim(),
      context: '',
      thread: m[4].trim(),
      file: '',
      typeRaw: '',
      ts: dm ? combineDateTime(dateRaw, timeRaw) : null
    };
  }

  /**
   * Parse the timezone bias of a ConfigMgr timestamp.
   * ConfigMgr writes total minutes ("-300", "+000"); ISO-style "+0530" is accepted too.
   * Returns minutes east of UTC, or null when absent / "local time".
   */
  function parseBias(b) {
    if (!b) return null;
    b = String(b).trim();
    if (b === 'Z' || b === 'z') return 0;
    var m = /^([+-])(\d{1,4})$/.exec(b);
    if (!m) return null;
    var sign = m[1] === '-' ? -1 : 1;
    var digits = m[2];
    var mins;
    if (digits.length <= 3) mins = parseInt(digits, 10);
    else mins = parseInt(digits.slice(0, 2), 10) * 60 + parseInt(digits.slice(2, 4), 10);
    return sign * mins;
  }

  /** Combine ConfigMgr date ("MM-DD-YYYY" or "M-d-yyyy") and time ("HH:mm:ss.fffffff-300") into epoch ms. */
  function combineDateTime(dateStr, timeStr) {
    if (!dateStr || !timeStr) return null;
    var dm = /^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/.exec(String(dateStr).trim());
    if (!dm) return null;
    var tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,](\d+))?\s*(Z|[+-]\d{1,4})?/i.exec(String(timeStr).trim());
    if (!tm) return null;
    var y = parseInt(dm[3], 10);
    if (dm[3].length === 2) y += y >= 70 ? 1900 : 2000;
    var mo = parseInt(dm[1], 10) - 1;
    var d = parseInt(dm[2], 10);
    var H = parseInt(tm[1], 10), M = parseInt(tm[2], 10), S = parseInt(tm[3] || '0', 10);
    var ms = parseInt(((tm[4] || '0') + '000').slice(0, 3), 10);
    var bias = parseBias(tm[5]);
    var ts;
    if (bias === null) {
      ts = new Date(y, mo, d, H, M, S, ms).getTime();
    } else {
      ts = Date.UTC(y, mo, d, H, M, S, ms) - bias * 60000;
    }
    return isNaN(ts) ? null : ts;
  }

  /** Severity + normalised fields for a freshly parsed record. */
  function finalize(rec) {
    var sev, sevBy, typeNum = 0;
    if (rec.format !== 'plain' && rec.typeRaw !== '' && /^\d+$/.test(String(rec.typeRaw))) {
      var t = parseInt(rec.typeRaw, 10);
      if (t === 2 || t === 3) { sev = t; typeNum = t; } else { sev = 1; typeNum = 1; }
      sevBy = 'type';
    } else {
      typeNum = 0;
      var low = rec.msg.toLowerCase();
      if (low.indexOf('error') !== -1) { sev = 3; sevBy = 'keyword'; }
      else if (low.indexOf('warn') !== -1) { sev = 2; sevBy = 'keyword'; }
      else { sev = 1; sevBy = 'none'; }
    }
    rec.sev = sev;
    rec.sevBy = sevBy;
    rec.typeNum = typeNum;
    if (rec.ts == null) rec.ts = null;
    return rec;
  }

  function plainRecord(line) {
    return finalize({
      format: 'plain', msg: line, timeRaw: '', dateRaw: '', component: '', context: '',
      thread: '', file: '', typeRaw: '', ts: null
    });
  }

  /** Parse a single complete line (never buffers). Handy for tests and pasted lines. */
  function parseLine(line) {
    var ccm = tryParseCcm(line);
    if (ccm) return finalize(ccm);
    var simple = tryParseSimple(line);
    if (simple) return finalize(simple);
    return plainRecord(line);
  }

  function pad3(n) { return (n < 10 ? '00' : n < 100 ? '0' : '') + n; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** Local-time parts for an epoch timestamp. */
  function localParts(ts) {
    var d = new Date(ts);
    var date = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    var time = pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + '.' + pad3(d.getMilliseconds());
    return { date: date, time: time, full: date + ' ' + time, tz: formatTzOffset(d.getTimezoneOffset()) };
  }

  function formatTzOffset(offsetMinutes) {
    // Date#getTimezoneOffset returns minutes to add to local time to get UTC (sign is inverted vs ISO).
    var total = -offsetMinutes;
    var sign = total >= 0 ? '+' : '-';
    total = Math.abs(total);
    return sign + pad2(Math.floor(total / 60)) + ':' + pad2(total % 60);
  }

  /** Detect a sensible text encoding from the first bytes of a file. */
  function detectEncoding(bytes) {
    if (!bytes || !bytes.length) return 'utf-8';
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return 'utf-8';
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return 'utf-16le';
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return 'utf-16be';
    // UTF-16LE without BOM: every second byte is NUL for ASCII-heavy text.
    var n = Math.min(bytes.length, 1024);
    if (n >= 8) {
      var zeroOdd = 0, zeroEven = 0;
      for (var i = 0; i + 1 < n; i += 2) {
        if (bytes[i + 1] === 0) zeroOdd++;
        if (bytes[i] === 0) zeroEven++;
      }
      var pairs = Math.floor(n / 2);
      if (zeroOdd > pairs * 0.35 && zeroEven < pairs * 0.1) return 'utf-16le';
      if (zeroEven > pairs * 0.35 && zeroOdd < pairs * 0.1) return 'utf-16be';
    }
    // Invalid UTF-8 sequences: fall back to the Windows ANSI code page.
    try {
      var sample = bytes.subarray(0, Math.min(bytes.length, 4096));
      new TextDecoder('utf-8', { fatal: true }).decode(sample);
      return 'utf-8';
    } catch (e) {
      return 'windows-1252';
    }
  }

  /**
   * Incremental line -> record parser for one source.
   * Handles partial lines across chunks, multi-line CCM messages and continuation lines.
   */
  function SourceParser(name, color, handlers) {
    this.name = name;
    this.color = color;
    this.handlers = handlers || {};
    this.carry = '';
    this.recordBuf = null;
    this.lastEntry = null;
    this.entryNo = 0;
    this.stats = { ccm: 0, simple: 0, plain: 0, continuation: 0 };
    this.crlf = false;
    this.sawLine = false;
  }

  SourceParser.prototype.pushText = function (text) {
    if (!text) return;
    var data = this.carry + text;
    var pos = 0, idx;
    while ((idx = data.indexOf('\n', pos)) !== -1) {
      var line = data.slice(pos, idx);
      if (line.charAt(line.length - 1) === '\r') { line = line.slice(0, -1); this.crlf = true; }
      this.sawLine = true;
      pos = idx + 1;
      this._line(line);
    }
    this.carry = data.slice(pos);
    // Guard against a pathological multi-megabyte "line" (e.g. binary file opened as text).
    if (this.carry.length > 4 * 1024 * 1024) {
      var big = this.carry;
      this.carry = '';
      this._line(big);
    }
  };

  SourceParser.prototype._line = function (line) {
    if (this.recordBuf !== null) {
      this.recordBuf += '\n' + line;
      var rec = tryParseCcm(this.recordBuf);
      if (rec) {
        this.recordBuf = null;
        this._emit(rec);
      } else if (this.recordBuf.length > 2 * 1024 * 1024) {
        var raw = this.recordBuf;
        this.recordBuf = null;
        this._emitPlain(raw);
      }
      return;
    }
    if (line.length >= CCM_PREFIX.length && line.lastIndexOf(CCM_PREFIX, 0) === 0) {
      var rec2 = tryParseCcm(line);
      if (rec2) { this._emit(rec2); return; }
      if (line.indexOf(CCM_MARK) === -1) { this.recordBuf = line; return; }
      this._emitPlain(line);
      return;
    }
    var simple = tryParseSimple(line);
    if (simple) { this._emit(simple); return; }
    if (this.lastEntry && this.lastEntry.format !== 'plain') {
      this.lastEntry.msg += '\n' + line;
      this.stats.continuation += 1;
      if (this.handlers.onContinuation) this.handlers.onContinuation(this.lastEntry, line);
      return;
    }
    this._emitPlain(line);
  };

  SourceParser.prototype._emit = function (rec) {
    finalize(rec);
    this.entryNo += 1;
    rec.line = this.entryNo;
    rec.srcName = this.name;
    rec.srcColor = this.color;
    this.lastEntry = rec;
    this.stats[rec.format] = (this.stats[rec.format] || 0) + 1;
    if (this.handlers.onEntry) this.handlers.onEntry(rec);
  };

  SourceParser.prototype._emitPlain = function (line) {
    var rec = plainRecord(line);
    this.entryNo += 1;
    rec.line = this.entryNo;
    rec.srcName = this.name;
    rec.srcColor = this.color;
    this.lastEntry = rec;
    this.stats.plain += 1;
    if (this.handlers.onEntry) this.handlers.onEntry(rec);
  };

  CMT.tryParseCcm = tryParseCcm;
  CMT.tryParseSimple = tryParseSimple;
  CMT.combineDateTime = combineDateTime;
  CMT.parseBias = parseBias;
  CMT.finalize = finalize;
  CMT.parseLine = parseLine;
  CMT.plainRecord = plainRecord;
  CMT.localParts = localParts;
  CMT.detectEncoding = detectEncoding;
  CMT.SourceParser = SourceParser;

})(window.CMT);
