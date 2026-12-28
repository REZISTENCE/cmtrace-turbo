/* CMTrace Turbo — application state, tabs, filtering, tailing */
(function (CMT) {
  'use strict';

  var DEFAULT_PREFS = {
    theme: 'pascal-modern',
    font: 'jetbrains',
    fontCustom: '',
    fontSize: 10,
    columns: { line: false, datetime: true, component: true, thread: true, type: false, file: false, source: false },
    localTime: true,
    showInfo: true,
    showTimeline: true,
    updateInterval: 500,
    merge: true,
    ignoreExisting: false
  };

  var COLUMN_DEFS = [
    { key: 'line', label: '#', cls: 'c-line', align: 'right', width: 44 },
    { key: 'datetime', label: 'Date/Time', cls: 'c-date', align: 'left', width: 196 },
    { key: 'component', label: 'Component', cls: 'c-comp', align: 'left', width: 168 },
    { key: 'thread', label: 'Thread', cls: 'c-thread', align: 'left', width: 64 },
    { key: 'type', label: 'Type', cls: 'c-type', align: 'left', width: 82 },
    { key: 'file', label: 'File', cls: 'c-file', align: 'left', width: 158 },
    { key: 'source', label: 'Source', cls: 'c-source', align: 'left', width: 132 }
  ];

  var MAX_FULL = 96 * 1024 * 1024;      // read whole files up to 96 MB
  var TAIL_BYTES = 32 * 1024 * 1024;    // for bigger logs, load the last 32 MB
  var CHUNK = 2 * 1024 * 1024;

  /* ----- event bus --------------------------------------------------------------- */
  var listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt, data) {
    var arr = listeners[evt];
    if (!arr) return;
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](data); } catch (e) { console.error('listener error [' + evt + ']', e); }
    }
  }

  /* ----- persistent bits ---------------------------------------------------------- */
  function loadPrefs() {
    var saved = CMT.storage.get('cmt.prefs.v1', null);
    var p = {};
    Object.keys(DEFAULT_PREFS).forEach(function (k) {
      if (k === 'columns') return;
      p[k] = saved && saved[k] !== undefined ? saved[k] : DEFAULT_PREFS[k];
    });
    p.columns = {};
    Object.keys(DEFAULT_PREFS.columns).forEach(function (k) {
      p.columns[k] = saved && saved.columns && saved.columns[k] !== undefined ? !!saved.columns[k] : DEFAULT_PREFS.columns[k];
    });
    return p;
  }

  var state = {
    tabs: [],
    activeId: null,
    nextTabId: 1,
    prefs: loadPrefs(),
    recents: CMT.storage.get('cmt.recents.v1', []) || [],
    server: null,
    serverChecked: false,
    serverAvailable: false,
    ready: false,
    pollTimer: null,
    viewingDemo: false
  };
  CMT.state = state;
  CMT.DEFAULT_PREFS = DEFAULT_PREFS;
  CMT.COLUMN_DEFS = COLUMN_DEFS;
  CMT.bus = { on: on, emit: emit };

  function savePrefs() { CMT.storage.set('cmt.prefs.v1', state.prefs); }
  function saveRecents() { CMT.storage.set('cmt.recents.v1', state.recents.slice(0, 12)); }

  function addRecent(path) {
    if (!path) return;
    var name = CMT.baseName(path);
    state.recents = state.recents.filter(function (r) { return r.path !== path; });
    state.recents.unshift({ path: path, name: name, ts: Date.now() });
    state.recents = state.recents.slice(0, 10);
    saveRecents();
  }

  /* ----- preferences / columns ---------------------------------------------------- */
  function visibleColumns() {
    var cols = state.prefs.columns || {};
    return COLUMN_DEFS.filter(function (c) { return !!cols[c.key]; });
  }

  function gridTemplate() {
    var parts = ['36px'];
    visibleColumns().forEach(function (c) { parts.push(c.width + 'px'); });
    parts.push('minmax(160px, 1fr)');
    return parts.join(' ');
  }

  function sevKey(sev) { return sev === 3 ? 'error' : sev === 2 ? 'warn' : 'info'; }
  function sevLabel(sev) { return sev === 3 ? 'Error' : sev === 2 ? 'Warning' : 'Info'; }

  function typeLabel(e) {
    if (e.typeNum === 3) return '3 Error';
    if (e.typeNum === 2) return '2 Warning';
    if (e.typeNum === 1) return '1 Info';
    if (e.sevBy === 'keyword') return e.sev === 3 ? 'Error' : 'Warning';
    return e.format === 'plain' ? '—' : 'Info';
  }

  function dateTimeText(e) {
    if (state.prefs.localTime && e.ts != null) return e.local;
    var raw = ((e.dateRaw || '') + ' ' + (e.timeRaw || '')).trim();
    return raw;
  }

  function columnText(e, key) {
    switch (key) {
      case 'line': return String(e.line);
      case 'datetime': return dateTimeText(e);
      case 'component': return e.component || '';
      case 'thread': return e.thread || '';
      case 'type': return typeLabel(e);
      case 'file': return e.file || '';
      case 'source': return e.srcName || '';
      case 'text': return e.msg;
      default: return '';
    }
  }

  /** TSV for selected entries using the currently visible columns (CMTrace-style copy). */
  function copyTextForEntries(entries) {
    var cols = visibleColumns().map(function (c) { return c.key; });
    cols.push('text');
    return entries.map(function (e) {
      return cols.map(function (k) {
        var v = columnText(e, k);
        if (k === 'text') v = v.replace(/\r?\n/g, ' ');
        return String(v).replace(/\t/g, '    ');
      }).join('\t');
    }).join('\r\n');
  }

  function exportTextForEntries(entries) {
    var cols = visibleColumns();
    var head = cols.map(function (c) { return c.label; }).concat(['Log Text']).join('\t');
    return head + '\r\n' + copyTextForEntries(entries) + '\r\n';
  }

  /* ----- tabs & sources ------------------------------------------------------------ */
  function makeSource(reader, opts) {
    opts = opts || {};
    return {
      id: CMT.uid('src'),
      name: reader.name,
      path: reader.path || reader.name,
      kind: reader.kind,
      reader: reader,
      live: !!reader.live && !opts.noTail,
      ignoreExisting: !!opts.ignoreExisting,
      color: 0,
      parser: null,
      decoder: null,
      encoding: 'utf-8',
      offset: 0,
      size: 0,
      mtime: 0,
      ino: 0,
      loaded: false,
      error: null,
      lastErrorAt: 0,
      entryCount: 0,
      errorCount: 0,
      warnCount: 0,
      rolledOver: 0,
      truncated: false,
      progressTotal: 0,
      progressDone: 0,
      startOffset: 0,
      liveDemo: !!opts.liveDemo
    };
  }

  function createTab(title, sourceSpecs, opts) {
    opts = opts || {};
    var tab = {
      id: state.nextTabId++,
      title: title,
      sources: [],
      merge: sourceSpecs.length > 1 && opts.merge !== false,
      liveDemo: !!opts.liveDemo,
      entries: [],
      nextEntryId: 1,
      nextOrd: 1,
      filtered: [],
      visibleIds: null,
      filterDirty: true,
      findDirty: true,
      hlDirty: true,
      totalCounts: { info: 0, warn: 0, error: 0, total: 0 },
      filter: { join: 'and', rules: [] },
      sev: 'all',
      highlight: { text: '', caseSensitive: false },
      hlTerms: [],
      hlRes: [],
      hlThreads: null,
      hlThreadVals: null,
      find: { open: false, query: '', caseSensitive: false, regex: false, matches: [], idx: -1, error: '', re: null },
      selected: {},
      selectedCount: 0,
      anchorIdx: -1,
      focusIdx: -1,
      autoScroll: true,
      paused: false,
      newEntries: 0,
      scrollTop: 0,
      loading: true,
      loaded: false,
      loadError: '',
      truncated: false,
      progress: 0,
      _grid: '',
      createdAt: Date.now()
    };
    sourceSpecs.forEach(function (spec, i) {
      var src = makeSource(spec.reader, { ignoreExisting: !!spec.ignoreExisting, noTail: !!spec.noTail, liveDemo: !!spec.liveDemo });
      src.color = i % 6;
      tab.sources.push(src);
    });
    state.tabs.push(tab);
    return tab;
  }

  function getTab(id) {
    for (var i = 0; i < state.tabs.length; i++) if (state.tabs[i].id === id) return state.tabs[i];
    return null;
  }

  function activeTab() { return getTab(state.activeId); }

  function setActiveTab(id) {
    if (state.activeId === id && getTab(id)) return;
    state.activeId = id;
    emit('tabs');
    emit('data', activeTab());
  }

  function closeTab(id) {
    var idx = -1;
    for (var i = 0; i < state.tabs.length; i++) if (state.tabs[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    var tab = state.tabs[idx];
    state.tabs.splice(idx, 1);
    if (state.activeId === id) {
      var next = state.tabs[Math.min(idx, state.tabs.length - 1)] || null;
      state.activeId = next ? next.id : null;
    }
    emit('tabs');
    emit('data', activeTab());
  }

  /* ----- loading ------------------------------------------------------------------- */
  function makeParserHandlers(tab, src) {
    return {
      onEntry: function (rec) { addEntry(tab, src, rec); },
      onContinuation: function (entry) {
        tab.filterDirty = true;
        tab.findDirty = true;
      }
    };
  }

  function addEntry(tab, src, rec) {
    rec.id = tab.nextEntryId++;
    rec.ord = tab.nextOrd++;
    rec.srcId = src.id;
    if (rec.ts == null) rec.ts = null;
    if (rec.ts != null) {
      var lp = CMT.localParts(rec.ts);
      rec.local = lp.full;
      rec.localDate = lp.date;
      rec.localTime = lp.time;
      rec.localTz = lp.tz;
    } else {
      rec.local = ''; rec.localDate = ''; rec.localTime = ''; rec.localTz = '';
    }
    tab.entries.push(rec);
    src.entryCount += 1;
    if (rec.sev === 3) src.errorCount += 1;
    else if (rec.sev === 2) src.warnCount += 1;
    tab.newEntries += 1;
    tab.filterDirty = true;
    tab.findDirty = true;
    return rec;
  }

  function sortEntries(tab) {
    tab.entries.sort(function (a, b) {
      if (a.ts != null && b.ts != null) return (a.ts - b.ts) || (a.ord - b.ord);
      if (a.ts != null) return -1;
      if (b.ts != null) return 1;
      return a.ord - b.ord;
    });
  }

  function computeTabProgress(tab) {
    var total = 0, done = 0;
    tab.sources.forEach(function (s) { total += s.progressTotal; done += Math.min(s.progressDone, s.progressTotal); });
    tab.progress = total > 0 ? Math.min(1, done / total) : (tab.loaded ? 1 : 0);
    return tab.progress;
  }

  /** Read [start, end) of a source and feed the parser. Returns a promise. */
  function readRange(tab, src, start, end) {
    var reader = src.reader;
    src.startOffset = start;
    src.offset = start;
    src.progressTotal = Math.max(1, end - start);
    src.progressDone = 0;
    function loop() {
      if (src.offset >= end) return Promise.resolve();
      var len = Math.min(CHUNK, end - src.offset);
      var at = src.offset;
      return reader.read(at, len).then(function (bytes) {
        if (!bytes || !bytes.length) { src.offset = end; return; }
        src.offset = at + bytes.length;
        src.progressDone = src.offset - start;
        var text = src.decoder.decode(bytes, { stream: true });
        src.parser.pushText(text);
        computeTabProgress(tab);
        emit('progress', tab);
        return loop();
      });
    }
    return loop();
  }

  /** Initial load for one source. opts.force makes ignoreExisting read the whole file (used after rollover). */
  function initSource(tab, src, opts) {
    opts = opts || {};
    var reader = src.reader;
    return reader.stat().then(function (st) {
      src.size = st.size;
      src.mtime = st.mtime;
      src.ino = st.ino || 0;
      var headLen = Math.min(65536, st.size);
      var headPromise = headLen > 0 ? reader.read(0, headLen) : Promise.resolve(new Uint8Array(0));
      return headPromise.then(function (head) {
        src.encoding = CMT.detectEncoding(head);
        src.decoder = new TextDecoder(src.encoding);
        src.parser = new CMT.SourceParser(src.name, src.color, makeParserHandlers(tab, src));
        if (src.ignoreExisting && reader.live && !opts.force) {
          // "Ignore existing lines": start at the current end of file and wait for appends.
          src.offset = st.size;
          src.size = st.size;
          src.startOffset = st.size;
          src.progressTotal = 0;
          src.progressDone = 0;
          return;
        }
        if (st.size > MAX_FULL) {
          // Huge log: load only the last TAIL_BYTES, starting on a clean line boundary.
          var probeAt = st.size - TAIL_BYTES;
          src.truncated = true;
          tab.truncated = true;
          return reader.read(probeAt, Math.min(65536, TAIL_BYTES)).then(function (probe) {
            var nl = -1;
            for (var i = 0; i < probe.length; i++) { if (probe[i] === 10) { nl = i; break; } }
            var start = nl >= 0 ? probeAt + nl + 1 : probeAt;
            return readRange(tab, src, start, st.size);
          });
        }
        return readRange(tab, src, 0, st.size);
      });
    }).then(function () {
      src.loaded = true;
      src.error = null;
    });
  }

  function loadTab(tab) {
    tab.loading = true;
    tab.loaded = false;
    tab.loadError = '';
    emit('tabs');
    var jobs = tab.sources.map(function (src) {
      return initSource(tab, src).catch(function (err) {
        src.error = (err && err.message) || String(err);
        src.loaded = false;
        if (!tab.loadError) tab.loadError = src.name + ': ' + src.error;
        console.warn('Failed to load ' + src.name + ':', src.error);
      });
    });
    return Promise.all(jobs).then(function () {
      finalizeTabLoad(tab);
    });
  }

  function finalizeTabLoad(tab) {
    tab.loading = false;
    tab.loaded = true;
    var okSources = tab.sources.filter(function (s) { return s.loaded; });
    if (!okSources.length) {
      tab.loadError = tab.loadError || 'Could not open any of the selected files.';
    } else {
      tab.loadError = '';
    }
    if (tab.merge) sortEntries(tab);
    tab.filterDirty = true;
    tab.findDirty = true;
    tab.hlDirty = true;
    tab.newEntries = 0;
    computeTabProgress(tab);
    emit('tabs');
    emit('data', tab);
    emit('tick');
  }

  /** Re-read one source from scratch (after rollover). */
  function reloadSource(tab, src) {
    // Drop entries that belonged to this source.
    if (tab.entries.length) {
      tab.entries = tab.entries.filter(function (e) { return e.srcId !== src.id; });
      var seen = {};
      tab.entries.forEach(function (e) { seen[e.id] = true; });
      Object.keys(tab.selected).forEach(function (id) { if (!seen[id]) { delete tab.selected[id]; tab.selectedCount = Math.max(0, tab.selectedCount - 1); } });
    }
    src.entryCount = 0; src.errorCount = 0; src.warnCount = 0;
    src.offset = 0; src.size = 0; src.mtime = 0;
    src.rolledOver += 1;
    src.truncated = false;
    return initSource(tab, src, { force: true }).then(function () {
      CMT.toast(src.name + ' rolled over — reloaded ' + CMT.fmtInt(src.entryCount) + ' entries', 'info');
      emit('tabs');
      return 'rolled';
    }, function (err) {
      src.error = (err && err.message) || String(err);
      src.lastErrorAt = Date.now();
      return false;
    });
  }

  /* ----- tailing ------------------------------------------------------------------- */
  var polling = false;

  function pollSource(tab, src) {
    return src.reader.stat().then(function (st) {
      if (src.error) { src.error = null; emit('tabs'); }
      if (st.size < src.offset || (st.ino && src.ino && st.ino !== src.ino)) {
        return reloadSource(tab, src);
      }
      src.mtime = st.mtime;
      if (st.ino) src.ino = st.ino;
      if (st.size <= src.offset) { src.size = st.size; return false; }
      var endAt = st.size;
      var gotBytes = 0;
      function loop() {
        if (src.offset >= endAt) return Promise.resolve();
        var at = src.offset;
        var len = Math.min(CHUNK, endAt - at);
        return src.reader.read(at, len).then(function (bytes) {
          if (!bytes || !bytes.length) return;
          src.offset = at + bytes.length;
          gotBytes += bytes.length;
          src.parser.pushText(src.decoder.decode(bytes, { stream: true }));
          return loop();
        });
      }
      return loop().then(function () {
        src.size = Math.max(src.size, src.offset);
        if (gotBytes > 0) return true;
        return false;
      });
    });
  }

  function pollOnce() {
    if (polling) return Promise.resolve();
    var any = false;
    for (var i = 0; i < state.tabs.length; i++) {
      var t = state.tabs[i];
      if (!t.paused && !t.loading) {
        for (var j = 0; j < t.sources.length; j++) {
          if (t.sources[j].live && t.sources[j].loaded) { any = true; break; }
        }
      }
      if (any) break;
    }
    if (!any) { emit('tick'); return Promise.resolve(); }
    polling = true;
    var chain = Promise.resolve();
    state.tabs.forEach(function (tab) {
      chain = chain.then(function () {
        if (tab.paused || tab.loading) return;
        var changed = false;
        var srcs = tab.sources.slice();
        var srcChain = Promise.resolve();
        srcs.forEach(function (src) {
          srcChain = srcChain.then(function () {
            if (!src.live || !src.loaded) return;
            if (src.error && Date.now() - src.lastErrorAt < 2000) return;
            return pollSource(tab, src).then(function (res) {
              if (res) changed = true;
            }, function (err) {
              var msg = (err && err.message) || String(err);
              src.lastErrorAt = Date.now();
              if (src.error !== msg) { src.error = msg; emit('tabs'); }
            });
          });
        });
        return srcChain.then(function () {
          if (changed) {
            if (tab.merge) sortEntries(tab);
            tab.filterDirty = true;
            tab.findDirty = true;
            emit('data', tab);
            emit('tick');
          }
        });
      });
    });
    return chain.then(function () {
      polling = false;
      emit('tick');
    }, function (err) {
      polling = false;
      console.error('poll error', err);
      emit('tick');
    });
  }

  function restartPollTimer() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    var ms = Math.max(150, Number(state.prefs.updateInterval) || 500);
    state.pollTimer = setInterval(function () { pollOnce(); }, ms);
  }

  /* ----- filtering & finding -------------------------------------------------------- */
  function sevName(e) { return e.sev === 3 ? 'error' : e.sev === 2 ? 'warn' : 'info'; }

  function fieldValue(e, field) {
    switch (field) {
      case 'text': return e.msg;
      case 'component': return e.component || '';
      case 'thread': return e.thread || '';
      case 'source': return e.srcName || '';
      case 'file': return e.file || '';
      case 'severity': return sevName(e);
      case 'any': return [e.msg, e.component, e.thread, e.file, e.srcName, sevName(e)].join(' ');
      case 'datetime': return dateTimeText(e);
      default: return '';
    }
  }

  function parseDateFilter(value) {
    var v = String(value || '').trim();
    if (!v) return null;
    var t = Date.parse(v);
    if (!isNaN(t)) return t;
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
    return null;
  }

  function evalRule(e, rule) {
    var op = rule.op || 'contains';
    var field = rule.field || 'text';
    var val = String(rule.value == null ? '' : rule.value);
    if (op === 'regex') {
      if (rule._bad) return false;
      var re = rule._re;
      if (!re) {
        try { re = rule._re = new RegExp(val, rule.caseSensitive ? '' : 'i'); } catch (err) { rule._bad = true; return false; }
      }
      return re.test(fieldValue(e, field));
    }
    if (field === 'datetime' && (op === 'gt' || op === 'lt' || op === 'ge' || op === 'le')) {
      var target = rule._dateTs;
      if (target === undefined) target = rule._dateTs = parseDateFilter(val);
      if (target == null || e.ts == null) return false;
      if (op === 'gt') return e.ts > target;
      if (op === 'lt') return e.ts < target;
      if (op === 'ge') return e.ts >= target;
      return e.ts <= target;
    }
    var a = fieldValue(e, field);
    var b = val;
    if (!rule.caseSensitive) { a = a.toLowerCase(); b = b.toLowerCase(); }
    switch (op) {
      case 'contains': return a.indexOf(b) !== -1;
      case 'ncontains': return a.indexOf(b) === -1;
      case 'equals': return a === b;
      case 'nequals': return a !== b;
      case 'startswith': return a.lastIndexOf(b, 0) === 0;
      case 'gt': return a > b;
      case 'lt': return a < b;
      default: return true;
    }
  }

  function activeRules(tab) {
    return (tab.filter.rules || []).filter(function (r) {
      return r.enabled !== false && String(r.value == null ? '' : r.value) !== '';
    });
  }

  function prepareRules(rules) {
    rules.forEach(function (r) {
      r._re = null;
      r._bad = false;
      r._dateTs = undefined;
      if ((r.op || 'contains') === 'regex') {
        try { r._re = new RegExp(String(r.value), r.caseSensitive ? '' : 'i'); } catch (e) { r._bad = true; }
      }
    });
    return rules;
  }

  function passRules(e, rules, join) {
    if (!rules.length) return true;
    if (join === 'or') {
      for (var i = 0; i < rules.length; i++) if (evalRule(e, rules[i])) return true;
      return false;
    }
    for (var j = 0; j < rules.length; j++) if (!evalRule(e, rules[j])) return false;
    return true;
  }

  function recomputeFiltered(tab) {
    var entries = tab.entries;
    var rules = prepareRules(activeRules(tab));
    var join = tab.filter.join === 'or' ? 'or' : 'and';
    var counts = { info: 0, warn: 0, error: 0, total: entries.length };
    var out = [];
    var vis = {};
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var key = sevName(e);
      counts[key] += 1;
      if (tab.sev !== 'all' && key !== tab.sev) continue;
      if (rules.length && !passRules(e, rules, join)) continue;
      out.push(e);
      vis[e.id] = true;
    }
    tab.totalCounts = counts;
    tab.filtered = out;
    tab.visibleIds = vis;
    var removed = 0;
    for (var id in tab.selected) {
      if (!vis[id]) { delete tab.selected[id]; removed++; }
    }
    if (removed) tab.selectedCount = Math.max(0, tab.selectedCount - removed);
    if (tab.focusIdx >= out.length) tab.focusIdx = out.length - 1;
    if (tab.anchorIdx >= out.length) tab.anchorIdx = out.length - 1;
    // Keep filtered index pointing at the same entry when possible.
    if (removed && tab.focusIdx >= 0) {
      // focusIdx may now point at a different row; clamp only. Selection drives the info pane.
    }
  }

  function compileFind(tab) {
    var f = tab.find;
    f.error = '';
    f.re = null;
    if (!f.query) { f.matches = []; f.idx = -1; return; }
    try {
      f.re = new RegExp(f.regex ? f.query : CMT.escapeRegExp(f.query), 'g' + (f.caseSensitive ? '' : 'i'));
    } catch (e) {
      f.error = e.message || 'Invalid regular expression';
      f.matches = [];
      f.idx = -1;
    }
  }

  function recomputeFind(tab) {
    var f = tab.find;
    compileFind(tab);
    var matches = [];
    if (f.re) {
      var list = tab.filtered;
      for (var i = 0; i < list.length; i++) {
        f.re.lastIndex = 0;
        if (f.re.test(list[i].msg)) matches.push(i);
        if (matches.length >= 50000) break;
      }
    }
    f.matches = matches;
    if (!matches.length) f.idx = -1;
    else if (f.idx < 0 || f.idx >= matches.length) f.idx = 0;
  }

  function parseThreadNumbers(thread) {
    var vals = [];
    if (!thread) return vals;
    var s = String(thread);
    var m;
    var reHex = /0x([0-9a-f]+)/gi;
    while ((m = reHex.exec(s))) vals.push(parseInt(m[1], 16) >>> 0);
    var stripped = s.replace(/0x[0-9a-f]+/gi, ' ');
    var reDec = /\d+/g;
    while ((m = reDec.exec(stripped))) vals.push(parseInt(m[0], 10) >>> 0);
    return vals;
  }

  function compileHighlight(tab) {
    var h = tab.highlight;
    var parts = String(h.text || '').split(',').map(function (t) { return t.trim(); }).filter(Boolean);
    tab.hlTerms = [];
    tab.hlRes = [];
    tab.hlThreadVals = [];
    parts.forEach(function (term) {
      if (/^(?:0x[0-9a-f]+|\d+)$/i.test(term)) {
        var v = /^0x/i.test(term) ? (parseInt(term.slice(2), 16) >>> 0) : (parseInt(term, 10) >>> 0);
        tab.hlThreadVals.push(v);
      } else {
        try {
          tab.hlRes.push(new RegExp(CMT.escapeRegExp(term), h.caseSensitive ? 'g' : 'gi'));
          tab.hlTerms.push(term);
        } catch (e) { /* ignore invalid */ }
      }
    });
    tab.hlDirty = false;
  }

  /** Make sure filtered/find/highlight state for a tab is up to date. Call before rendering. */
  function ensureComputed(tab) {
    if (!tab) return;
    if (tab.hlDirty) compileHighlight(tab);
    if (tab.filterDirty) {
      recomputeFiltered(tab);
      tab.filterDirty = false;
      tab.findDirty = true;
    }
    if (tab.findDirty) {
      recomputeFind(tab);
      tab.findDirty = false;
    }
  }

  /* ----- actions on tabs -------------------------------------------------------------- */
  function setSevFilter(tab, sev) {
    tab.sev = sev;
    tab.filterDirty = true;
    tab.findDirty = true;
    emit('data', tab);
  }

  function setFilter(tab, filter) {
    tab.filter = { join: filter.join === 'or' ? 'or' : 'and', rules: (filter.rules || []).map(function (r) { return Object.assign({}, r); }) };
    tab.filterDirty = true;
    tab.findDirty = true;
    emit('data', tab);
  }

  function clearFilters(tab) {
    tab.filter = { join: 'and', rules: [] };
    tab.sev = 'all';
    tab.filterDirty = true;
    tab.findDirty = true;
    emit('data', tab);
  }

  function setHighlight(tab, text, caseSensitive) {
    tab.highlight = { text: text || '', caseSensitive: !!caseSensitive };
    tab.hlDirty = true;
    emit('data', tab);
  }

  function setPaused(tab, paused) {
    tab.paused = !!paused;
    emit('tabs');
    if (!tab.paused) pollOnce();
    emit('tick');
  }

  function hasLiveSources(tab) {
    if (!tab) return false;
    for (var i = 0; i < tab.sources.length; i++) if (tab.sources[i].live && tab.sources[i].loaded) return true;
    return false;
  }

  function tailState(tab) {
    if (!tab) return 'static';
    if (tab.loading) return 'loading';
    if (!hasLiveSources(tab)) return 'static';
    return tab.paused ? 'paused' : 'live';
  }

  function selectedEntries(tab) {
    if (!tab || !tab.selectedCount) return [];
    var out = [];
    for (var i = 0; i < tab.filtered.length; i++) {
      var e = tab.filtered[i];
      if (tab.selected[e.id]) out.push(e);
    }
    return out;
  }

  function firstSelectedIndex(tab) {
    if (!tab || !tab.selectedCount) return -1;
    for (var i = 0; i < tab.filtered.length; i++) if (tab.selected[tab.filtered[i].id]) return i;
    return -1;
  }

  /* ----- open helpers (used by app.js) -------------------------------------------------- */
  function tabTitleForSources(names, opts) {
    opts = opts || {};
    if (opts.title) return opts.title;
    if (names.length === 1) return names[0];
    return names[0] + ' +' + (names.length - 1) + (opts.merged ? ' (merged)' : '');
  }

  /**
   * Create and load a tab from specs: [{ reader, ignoreExisting?, liveDemo? }].
   * Returns the tab. Merging decisions are made by the caller through opts.merge.
   */
  function openSources(specs, opts) {
    opts = opts || {};
    if (!specs.length) return null;
    var names = specs.map(function (s) { return s.reader.name; });
    var merged = specs.length > 1 && opts.merge !== false;
    var title = tabTitleForSources(names, { merged: merged, title: opts.title });
    var tab = createTab(title, specs, { merge: merged, liveDemo: !!opts.liveDemo });
    state.activeId = tab.id;
    emit('tabs');
    emit('data', tab);
    loadTab(tab).then(function () { maybeAutoCloseFailed(); });
    return tab;
  }

  function maybeAutoCloseFailed() {
    // Leave failed tabs open showing the error; users can close them. Placeholder for symmetry.
  }

  function savePrefsAndNotify() {
    savePrefs();
    emit('prefs');
  }

  CMT.store = {
    on: on, emit: emit,
    createTab: createTab, getTab: getTab, activeTab: activeTab, setActiveTab: setActiveTab, closeTab: closeTab,
    loadTab: loadTab, openSources: openSources, pollOnce: pollOnce, restartPollTimer: restartPollTimer,
    ensureComputed: ensureComputed, recomputeFind: recomputeFind,
    setSevFilter: setSevFilter, setFilter: setFilter, clearFilters: clearFilters, setHighlight: setHighlight,
    setPaused: setPaused, tailState: tailState, hasLiveSources: hasLiveSources,
    selectedEntries: selectedEntries, firstSelectedIndex: firstSelectedIndex,
    visibleColumns: visibleColumns, gridTemplate: gridTemplate, columnText: columnText, typeLabel: typeLabel,
    sevKey: sevKey, sevLabel: sevLabel, sevName: sevName, dateTimeText: dateTimeText, fieldValue: fieldValue,
    copyTextForEntries: copyTextForEntries, exportTextForEntries: exportTextForEntries,
    parseThreadNumbers: parseThreadNumbers, parseDateFilter: parseDateFilter,
    addRecent: addRecent, savePrefs: savePrefs, savePrefsAndNotify: savePrefsAndNotify,
    activeRules: activeRules, sortEntries: sortEntries
  };

})(window.CMT);
