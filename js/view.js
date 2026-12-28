/* CMTrace Turbo — rendering: tabs, virtual log list, timeline, info pane, status bar */
(function (CMT) {
  'use strict';

  var $ = CMT.$, esc = CMT.esc;
  var store = CMT.store;
  var state = CMT.state;

  var ICON = {
    search: '\uf002', file: '\uf15b', files: '\uf0c5', folder: '\uf07c', sitemap: '\uf0e8', bolt: '\uf0e7',
    info: '\uf05a', warn: '\uf071', error: '\uf057', filter: '\uf0b0', bug: '\uf188', clock: '\uf017',
    cube: '\uf1b2', list: '\uf0cb', source: '\uf15c', close: '\uf00d', play: '\uf04b', pause: '\uf04c',
    follow: '\uf103', brush: '\uf1fc', terminal: '\uf120', spinner: '\uf110', dot: '\uf111',
    arrowDown: '\uf063', code: '\uf121', link: '\uf0c1', keyboard: '\uf11c', copy: '\uf0c5', check: '\uf00c',
    exclamation: '\uf06a', folderOpen: '\uf07c', history: '\uf1da', palette: '\uf043', sliders: '\uf1de'
  };
  CMT.ICON = ICON;

  var SEV_ICON = { 1: ICON.info, 2: ICON.warn, 3: ICON.error };

  var view = {
    rowH: 23,
    lastActiveId: null,
    pendingScroll: null,
    rowsStart: -1, rowsEnd: -1, rowsTabId: null, rowsSig: '',
    scrollRaf: 0, renderRaf: 0, renderTimer: 0, renderPending: false, renderForce: false,
    lastFilteredLen: 0, tlBuckets: null, tlDrag: false, tlLastIdx: -1,
    initDone: false
  };
  CMT.view = view;

  var el = {};

  function cacheEls() {
    el.tabbar = $('#tabbar');
    el.menus = $('#menus');
    el.sevChips = $('#sevChips');
    el.findbar = $('#findbar');
    el.findInput = $('#findInput');
    el.findCount = $('#findCount');
    el.findMsg = $('#findMsg');
    el.findCase = $('#findCase');
    el.findRegex = $('#findRegex');
    el.findPrev = $('#findPrev');
    el.findNext = $('#findNext');
    el.findClose = $('#findClose');
    el.timelineWrap = $('#timelineWrap');
    el.timeline = $('#timeline');
    el.timelineTip = $('#timelineTip');
    el.logpane = $('#logpane');
    el.logHeader = $('#logHeader');
    el.logScroll = $('#logScroll');
    el.logSpacer = $('#logSpacer');
    el.logRows = $('#logRows');
    el.logOverlay = $('#logOverlay');
    el.newLinesPill = $('#newLinesPill');
    el.infoPane = $('#infoPane');
    el.sbState = $('#sbState');
    el.sbMain = $('#sbMain');
    el.sbRight = $('#sbRight');
    el.btnPause = $('#btnPause');
    el.btnFollow = $('#btnFollow');
    el.btnInfo = $('#btnInfo');
    el.btnFilter = $('#btnFilter');
    el.btnHighlight = $('#btnHighlight');
    el.themeName = $('#themeName');
  }

  function active() { return store.activeTab(); }

  function fontStackFor(p) {
    var fallback = '"JetBrainsMono Nerd Font", "Symbols Nerd Font", "Cascadia Mono", Consolas, monospace';
    switch (p.font) {
      case 'symbols': return '"Symbols Nerd Font", "Cascadia Mono", Consolas, "Courier New", monospace';
      case 'cascadia': return '"CaskaydiaCove Nerd Font", "Cascadia Code", "JetBrainsMono Nerd Font", "Symbols Nerd Font", Consolas, monospace';
      case 'consolas': return 'Consolas, "JetBrainsMono Nerd Font", "Symbols Nerd Font", "Courier New", monospace';
      case 'custom':
        var c = String(p.fontCustom || '').trim().replace(/["\\]/g, '');
        return (c ? '"' + c + '", ' : '') + fallback;
      default: return fallback;
    }
  }

  /* ==========================================================================
     Preferences -> DOM
     ========================================================================== */
  function applyPrefs() {
    var p = state.prefs;
    var theme = p.theme === 'pascal-modern' ? 'pascal-modern' : 'pascal';
    document.documentElement.setAttribute('data-theme', theme);
    var fs = CMT.clamp(Number(p.fontSize) || 14, 10, 26);
    view.rowH = Math.round(fs * 1.62);
    document.documentElement.style.setProperty('--log-font-size', fs + 'px');
    document.documentElement.style.setProperty('--row-h', view.rowH + 'px');
    document.documentElement.style.setProperty('--font-mono', fontStackFor(p));
    document.documentElement.style.setProperty('--grid-cols', store.gridTemplate());
    if (el.themeName) el.themeName.textContent = theme === 'pascal-modern' ? 'Turbo Pascal Modern' : 'Turbo Pascal';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'pascal-modern' ? '#1b2029' : '#0000aa');
    view.rowsSig = '';
    scheduleRender(true);
  }

  /* ==========================================================================
     Render scheduling
     ========================================================================== */
  function scheduleRender(force) {
    if (force) view.renderForce = true;
    if (view.renderPending) return;
    view.renderPending = true;
    // requestAnimationFrame keeps scrolling smooth; the timer makes sure state changes still paint
    // when the tab is in the background (where rAF is throttled or paused).
    var run = function () {
      if (!view.renderPending) return;
      view.renderPending = false;
      if (view.renderRaf) { cancelAnimationFrame(view.renderRaf); view.renderRaf = 0; }
      if (view.renderTimer) { clearTimeout(view.renderTimer); view.renderTimer = 0; }
      var f = view.renderForce; view.renderForce = false;
      renderAll(f);
    };
    view.renderRaf = requestAnimationFrame(run);
    view.renderTimer = setTimeout(run, 60);
  }

  /* ==========================================================================
     Tabs
     ========================================================================== */
  function tabIcon(tab) {
    if (tab.loading) return ICON.spinner;
    if (tab.liveDemo) return ICON.bolt;
    if (tab.merge) return ICON.files;
    return ICON.file;
  }

  function tabTitleAttr(tab) {
    var parts = [tab.title];
    tab.sources.forEach(function (s) {
      var line = (s.path || s.name) + (s.loaded ? ' — ' + CMT.fmtInt(s.entryCount) + ' entries' : (s.error ? ' — ' + s.error : ''));
      parts.push(line);
    });
    return parts.join('\n');
  }

  function renderTabs() {
    var html = '';
    state.tabs.forEach(function (tab) {
      var st = store.tailState(tab);
      var isActive = tab.id === state.activeId;
      var errs = 0;
      tab.sources.forEach(function (s) { errs += s.errorCount || 0; });
      html += '<div class="tab' + (isActive ? ' active' : '') + (tab.loading ? ' loading' : '') + (st === 'paused' ? ' paused' : '') + (st === 'static' ? ' static' : '') +
        '" role="tab" aria-selected="' + (isActive ? 'true' : 'false') + '" tabindex="' + (isActive ? '0' : '-1') + '" data-tab-id="' + tab.id + '" title="' + esc(tabTitleAttr(tab)) + '">' +
        '<span class="nf tab-icon" aria-hidden="true">' + tabIcon(tab) + '</span>' +
        '<span class="tab-title">' + esc(tab.title) + '</span>' +
        (errs > 0 ? '<span class="tab-err" title="' + errs + ' error entries">' + (errs > 999 ? '999+' : errs) + '</span>' : '') +
        '<span class="tab-dot" aria-hidden="true"></span>' +
        '<button class="tab-close" data-tab-close="' + tab.id + '" title="Close tab (Ctrl+W)" aria-label="Close ' + esc(tab.title) + '"><span class="nf" aria-hidden="true">' + ICON.close + '</span></button>' +
        '</div>';
    });
    html += '<button class="tab-add" data-action="open-files" title="Open log files (Ctrl+O)" aria-label="Open log files"><span class="nf" aria-hidden="true">\uf067</span></button>';
    el.tabbar.innerHTML = html;
    var activeEl = el.tabbar.querySelector('.tab.active');
    if (activeEl && activeEl.scrollIntoView) {
      try { activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ }
    }
  }

  /* ==========================================================================
     Welcome / loading / error / no-match overlays
     ========================================================================== */
  function welcomeHtml() {
    var server = state.serverAvailable;
    var recents = (state.recents || []).slice(0, 5);
    var html = '<div class="welcome">' +
      '<div class="welcome-icon nf" aria-hidden="true">' + ICON.terminal + '</div>' +
      '<h1>CMTrace <span>Turbo</span></h1>' +
      '<p>A retro log viewer for ConfigMgr, Intune and plain text logs. Tail live files, merge timelines, and decode error codes — all in your browser.</p>' +
      '<div class="welcome-feats">' +
      '<span><span class="nf">' + ICON.bolt + '</span>Live tail &amp; follow</span>' +
      '<span><span class="nf">' + ICON.files + '</span>Merge logs by time</span>' +
      '<span><span class="nf">' + ICON.bug + '</span>Offline error lookup</span>' +
      '<span><span class="nf">' + ICON.filter + '</span>Filter, find, highlight</span>' +
      '</div>' +
      '<div class="welcome-actions">' +
      '<button class="btn primary" data-action="open-files"><span class="nf" aria-hidden="true">' + ICON.folderOpen + '</span>Open files…</button>' +
      '<button class="btn" data-action="browse"' + (server ? '' : ' disabled title="Needs the built-in server - use the CMTrace Turbo desktop app"') + '><span class="nf" aria-hidden="true">' + ICON.sitemap + '</span>Browse logs…</button>' +
      '<button class="btn" data-action="open-path"' + (server ? '' : ' disabled title="Needs the built-in server - use the CMTrace Turbo desktop app"') + '><span class="nf" aria-hidden="true">' + ICON.link + '</span>Open path…</button>' +
      '<button class="btn ghost" data-action="open-demo"><span class="nf" aria-hidden="true">' + ICON.bolt + '</span>Try the demo logs</button>' +
      '</div>' +
      '<div class="welcome-keys"><kbd>Ctrl</kbd>+<kbd>O</kbd> open · <kbd>Ctrl</kbd>+<kbd>F</kbd> find · <kbd>Ctrl</kbd>+<kbd>K</kbd> commands · <kbd>F1</kbd> shortcuts' +
      (server ? '' : '<br><span class="welcome-offline">Static preview mode - install the <b>CMTrace Turbo desktop app</b> for live tail, path opening and folder browsing.</span>') +
      '</div>';
    if (recents.length) {
      html += '<div class="welcome-recent"><div class="welcome-recent-title">Recent files</div><div class="pick-chips">' +
        recents.map(function (r) {
          return '<button class="pick-chip" data-action="open-recent" data-path="' + esc(r.path) + '" title="' + esc(r.path) + '"><span class="nf" aria-hidden="true">' + ICON.file + '</span>' + esc(r.name) + ' <span class="welcome-recent-dir">· ' + esc(CMT.dirName(r.path)) + '</span></button>';
        }).join('') + '</div></div>';
    }
    html += '</div>';
    return html;
  }

  function loadingHtml(tab) {
    var pct = Math.round((tab.progress || 0) * 100);
    var name = tab.merge ? tab.sources.length + ' logs' : tab.title;
    return '<div class="loading-card">' +
      '<div class="loading-title"><span class="nf" aria-hidden="true">' + ICON.spinner + '</span>Loading ' + esc(name) + '…</div>' +
      '<div class="progress"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="loading-sub">' + loadingSubText(tab) + '</div>' +
      '</div>';
  }

  function loadingSubText(tab) {
    var total = 0, done = 0;
    tab.sources.forEach(function (s) { total += s.progressTotal; done += Math.min(s.progressDone, s.progressTotal); });
    if (!total) return 'Waiting for data…';
    return 'Reading ' + CMT.fmtBytes(done) + ' of ' + CMT.fmtBytes(total) + ' · entries appear as they are parsed';
  }

  function errorHtml(tab) {
    return '<div class="nomatch-card">' +
      '<div class="nomatch-icon nf" aria-hidden="true">' + ICON.bug + '</div>' +
      '<h2>Couldn\'t open this log</h2>' +
      '<p>' + esc(tab.loadError || 'The file could not be read.') + '</p>' +
      '<div class="row-inline" style="justify-content:center">' +
      '<button class="btn primary" data-action="retry-tab"><span class="nf" aria-hidden="true">\uf021</span>Retry</button>' +
      '<button class="btn" data-action="open-files"><span class="nf" aria-hidden="true">' + ICON.folderOpen + '</span>Open files…</button>' +
      '<button class="btn ghost" data-action="close-tab"><span class="nf" aria-hidden="true">' + ICON.close + '</span>Close tab</button>' +
      '</div></div>';
  }

  function noMatchHtml(tab) {
    var rules = CMT.store.activeRules(tab).length;
    var parts = [];
    if (tab.sev !== 'all') parts.push('severity = ' + tab.sev);
    if (rules) parts.push(rules + (rules === 1 ? ' rule' : ' rules'));
    var desc = parts.length ? 'Active: ' + parts.join(' + ') + '. ' : '';
    return '<div class="nomatch-card">' +
      '<div class="nomatch-icon nf" aria-hidden="true">' + ICON.filter + '</div>' +
      '<h2>No entries match</h2>' +
      '<p>' + esc(desc) + CMT.fmtInt(tab.entries.length) + ' entries are loaded, but none pass the current filter.</p>' +
      '<button class="btn primary" data-action="clear-filters"><span class="nf" aria-hidden="true">' + ICON.close + '</span>Clear filters</button>' +
      '</div>';
  }

  function waitingHtml(tab) {
    var live = store.hasLiveSources(tab);
    if (tab.entries.length === 0) {
      if (live) {
        return '<div class="nomatch-card">' +
          '<div class="nomatch-icon nf" aria-hidden="true">' + ICON.bolt + '</div>' +
          '<h2>Waiting for new lines…</h2>' +
          '<p>Existing lines were ignored. Entries will appear here as ' + (tab.merge ? 'the files are' : 'the file is') + ' written. Pause and resume any time with <kbd>Ctrl</kbd>+<kbd>P</kbd>.</p>' +
          '</div>';
      }
      return '<div class="nomatch-card">' +
        '<div class="nomatch-icon nf" aria-hidden="true">' + ICON.file + '</div>' +
        '<h2>This log is empty</h2>' +
        '<p>The file was read successfully but contains no lines.</p>' +
        '</div>';
    }
    return noMatchHtml(tab);
  }

  function renderOverlay(tab) {
    var ov = el.logOverlay;
    if (!tab) {
      ov.className = 'log-overlay show plain';
      ov.innerHTML = welcomeHtml();
      return;
    }
    if (tab.loading) {
      ov.className = 'log-overlay show';
      ov.innerHTML = loadingHtml(tab);
      return;
    }
    var ok = tab.sources.filter(function (s) { return s.loaded; });
    if (!ok.length) {
      ov.className = 'log-overlay show';
      ov.innerHTML = errorHtml(tab);
      return;
    }
    if (tab.filtered.length === 0) {
      ov.className = 'log-overlay show';
      ov.innerHTML = waitingHtml(tab);
      return;
    }
    if (ov.classList.contains('show')) {
      ov.className = 'log-overlay';
      ov.innerHTML = '';
    }
  }

  function onProgress(tab) {
    if (!tab || tab.id !== state.activeId || !tab.loading) return;
    var fill = el.logOverlay.querySelector('.progress-fill');
    if (fill) fill.style.width = Math.round((tab.progress || 0) * 100) + '%';
    var sub = el.logOverlay.querySelector('.loading-sub');
    if (sub) sub.textContent = loadingSubText(tab);
  }

  /* ==========================================================================
     Highlighting helpers
     ========================================================================== */
  function threadHit(tab, e) {
    if (!tab.hlThreadVals || !tab.hlThreadVals.length) return false;
    if (e._tv === undefined) e._tv = store.parseThreadNumbers(e.thread || '');
    for (var i = 0; i < tab.hlThreadVals.length; i++) {
      if (e._tv.indexOf(tab.hlThreadVals[i]) !== -1) return true;
    }
    return false;
  }

  function collectMatches(re, text, kind, list, limit) {
    if (!re) return;
    re.lastIndex = 0;
    var m, guard = 0;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex += 1;
        if (re.lastIndex > text.length) break;
        continue;
      }
      list.push({ s: m.index, e: m.index + m[0].length, kind: kind });
      if (++guard >= (limit || 1500)) break;
    }
    re.lastIndex = 0;
  }

  function buildMarkedFragment(tab, text) {
    var findRe = null;
    if (tab.find && tab.find.query && tab.find.re) {
      try { findRe = new RegExp(tab.find.re.source, tab.find.re.flags.indexOf('g') >= 0 ? tab.find.re.flags : tab.find.re.flags + 'g'); } catch (e) { findRe = null; }
    }
    var hlRes = [];
    (tab.hlRes || []).forEach(function (re) { try { hlRes.push(new RegExp(re.source, re.flags)); } catch (e) { /* ignore */ } });
    if (!findRe && !hlRes.length) return document.createTextNode(text);
    var marks = [];
    collectMatches(findRe, text, 'hit', marks, 1200);
    hlRes.forEach(function (re) { collectMatches(re, text, 'hl', marks, 600); });
    if (!marks.length) return document.createTextNode(text);
    var points = [0, text.length];
    marks.forEach(function (m) { if (m.s > 0) points.push(m.s); if (m.e < text.length && m.e > 0) points.push(m.e); });
    points.sort(function (a, b) { return a - b; });
    var uniq = [];
    for (var i = 0; i < points.length; i++) if (!i || points[i] !== points[i - 1]) uniq.push(points[i]);
    var frag = document.createDocumentFragment();
    for (var k = 0; k < uniq.length - 1; k++) {
      var s = uniq[k], e = uniq[k + 1];
      if (e <= s) continue;
      var hit = false, hl = false;
      for (var j = 0; j < marks.length; j++) {
        var mk = marks[j];
        if (mk.s < e && mk.e > s) {
          if (mk.kind === 'hit') hit = true; else hl = true;
          if (hit && hl) break;
        }
      }
      var seg = text.slice(s, e);
      if (hit || hl) {
        var markEl = document.createElement('mark');
        markEl.className = hit ? 'hit' : 'hl';
        markEl.textContent = seg;
        frag.appendChild(markEl);
      } else {
        frag.appendChild(document.createTextNode(seg));
      }
    }
    return frag;
  }

  /* ==========================================================================
     Virtual log rows
     ========================================================================== */
  function renderHeader() {
    var cols = store.visibleColumns();
    var html = '<span class="hcell center" role="columnheader" title="Severity" aria-label="Severity"><span class="nf" aria-hidden="true">' + ICON.filter + '</span></span>';
    cols.forEach(function (c) {
      html += '<span class="hcell ' + c.align + '" role="columnheader" data-col="' + c.key + '">' + esc(c.label) + '</span>';
    });
    html += '<span class="hcell" role="columnheader">Log Text</span>';
    el.logHeader.innerHTML = html;
  }

  function buildRow(tab, e, i) {
    var rh = view.rowH;
    var row = document.createElement('div');
    var cls = 'row sev-' + e.sev;
    if (i % 2 === 1) cls += ' alt';
    if (tab.selected[e.id]) cls += ' selected';
    if (threadHit(tab, e)) cls += ' hl-thread';
    row.className = cls;
    row.dataset.idx = i;
    row.dataset.id = e.id;
    row.setAttribute('role', 'row');
    row.style.transform = 'translateY(' + (i * rh) + 'px)';
    var title = CMT.store.columnText(e, 'datetime') + '  ' + (e.component ? '[' + e.component + '] ' : '') + e.msg;
    if (title.length > 1200) title = title.slice(0, 1200) + '…';
    row.title = title;

    var sevSpan = document.createElement('span');
    sevSpan.className = 'c-sev nf';
    sevSpan.setAttribute('aria-hidden', 'true');
    sevSpan.textContent = SEV_ICON[e.sev] || SEV_ICON[1];
    row.appendChild(sevSpan);

    var cols = store.visibleColumns();
    for (var c = 0; c < cols.length; c++) {
      var col = cols[c];
      var cell = document.createElement('span');
      cell.className = col.cls;
      cell.textContent = store.columnText(e, col.key);
      if (col.key === 'source') cell.style.color = 'var(--src-' + (e.srcColor || 0) + ')';
      row.appendChild(cell);
    }

    var msg = document.createElement('span');
    msg.className = 'c-msg';
    if (tab.merge && tab.sources.length > 1) {
      var tag = document.createElement('span');
      tag.className = 'src-tag';
      tag.style.setProperty('--src-c', 'var(--src-' + (e.srcColor || 0) + ')');
      tag.textContent = e.srcName;
      tag.title = 'Source: ' + e.srcName + ' · line ' + e.line;
      msg.appendChild(tag);
    }
    msg.appendChild(buildMarkedFragment(tab, e.msg));
    row.appendChild(msg);
    return row;
  }

  function renderRows(force) {
    var tab = active();
    if (!tab || !tab.loaded) {
      el.logRows.innerHTML = '';
      el.logSpacer.style.height = '0px';
      view.rowsStart = view.rowsEnd = -1; view.rowsTabId = null; view.rowsSig = '';
      return;
    }
    var list = tab.filtered;
    var n = list.length;
    var rh = view.rowH;
    el.logSpacer.style.height = (n * rh) + 'px';
    if (!n) { el.logRows.innerHTML = ''; view.rowsStart = view.rowsEnd = -1; view.rowsTabId = null; view.rowsSig = ''; return; }
    var st = el.logScroll.scrollTop;
    var vh = el.logScroll.clientHeight || 420;
    var start = Math.max(0, Math.floor(st / rh) - 6);
    var end = Math.min(n, Math.ceil((st + vh) / rh) + 6);
    var sig = [tab.id, n, tab.sev, tab.filterDirty, tab.find.query, tab.highlight.text, tab.selectedCount, tab.autoScroll, state.prefs.localTime, state.prefs.columns].join('|');
    if (!force && start === view.rowsStart && end === view.rowsEnd && tab.id === view.rowsTabId && sig === view.rowsSig) return;
    view.rowsStart = start; view.rowsEnd = end; view.rowsTabId = tab.id; view.rowsSig = sig;
    var frag = document.createDocumentFragment();
    for (var i = start; i < end; i++) frag.appendChild(buildRow(tab, list[i], i));
    el.logRows.innerHTML = '';
    el.logRows.appendChild(frag);
    drawTimelineViewport();
  }

  /* ==========================================================================
     Info pane
     ========================================================================== */
  function infoMeta(icon, label, value, title) {
    if (value === '' || value == null) return '';
    return '<span class="info-meta" title="' + esc(title || label) + '"><span class="nf" aria-hidden="true">' + icon + '</span><span>' + esc(label) + ' <b>' + esc(value) + '</b></span></span>';
  }

  function renderInfo(tab) {
    var pane = el.infoPane;
    if (!state.prefs.showInfo || !tab) {
      pane.classList.add('hidden');
      return;
    }
    pane.classList.remove('hidden');
    if (!tab.loaded) {
      pane.innerHTML = '<div class="info-empty">No log open. Select a row to inspect its full message and decoded error codes.</div>';
      return;
    }
    var sel = store.selectedEntries(tab);
    if (!sel.length) {
      pane.innerHTML = '<div class="info-empty"><span class="nf" aria-hidden="true">' + ICON.info + '</span> Select a row to inspect its details, full message and decoded error codes. Use <kbd>Shift</kbd>+click or <kbd>Shift</kbd>+arrows to select a range, then <kbd>Ctrl</kbd>+<kbd>C</kbd> to copy.</div>';
      return;
    }
    var e = sel[0];
    var sevName = e.sev === 3 ? 'ERROR' : e.sev === 2 ? 'WARNING' : 'INFO';
    var head = '<div class="info-head">' +
      '<span class="info-badge sev-' + e.sev + '"><span class="nf" aria-hidden="true">' + (SEV_ICON[e.sev] || SEV_ICON[1]) + '</span>' + sevName + (sel.length > 1 ? ' · ' + sel.length + ' selected' : '') + '</span>';
    if (e.ts != null) {
      head += '<span class="info-meta" title="Local time (raw timestamp: ' + esc(((e.dateRaw || '') + ' ' + (e.timeRaw || '')).trim()) + ')"><span class="nf" aria-hidden="true">' + ICON.clock + '</span><span><b>' + esc(e.local + ' ' + (e.localTz || '')) + '</b></span></span>';
    } else {
      head += '<span class="info-meta"><span class="nf" aria-hidden="true">' + ICON.clock + '</span><span>no timestamp</span></span>';
    }
    head += infoMeta(ICON.cube, 'Component', e.component, 'Component');
    head += infoMeta(ICON.sitemap, 'Thread', e.thread, 'Thread');
    head += infoMeta(ICON.file, 'File', e.file, 'Source file: ' + e.file);
    head += infoMeta(ICON.source, e.srcName, 'line ' + e.line, 'Line ' + e.line + ' of ' + e.srcName);
    var codes = CMT.extractErrorCodes(sel.map(function (x) { return x.msg; }).join('\n'));
    if (codes.length) {
      head += '<div class="info-codes"><span class="info-codes-label">Error codes</span>';
      codes.forEach(function (c) {
        head += '<button class="code-chip" data-action="lookup-code" data-code="' + esc(c.raw) + '" title="Look up ' + esc(c.raw) + '"><span class="nf" aria-hidden="true">' + ICON.bug + '</span>' + esc(c.raw) + '</button>';
      });
      head += '</div>';
    }
    head += '</div>';
    pane.innerHTML = head + '<div class="info-msg-wrap"><pre class="info-msg"></pre></div>';
    // infoMeta with empty label/icon needs a cleaner rendering for file/source.
    // (Handled by infoMeta returning a span; fine.)
    var pre = pane.querySelector('.info-msg');
    pre.appendChild(buildMarkedFragment(tab, sel.length > 1 ? sel.map(function (x) { return x.msg; }).join('\n') : e.msg));
  }

  /* ==========================================================================
     Status bar, action bar, find bar, pill
     ========================================================================== */
  function updateStatus() {
    var tab = active();
    if (!tab) {
      el.sbState.className = 'sb-seg sb-state state-static';
      el.sbState.innerHTML = '<span class="sb-dot nf" aria-hidden="true">' + ICON.dot + '</span>Ready <span class="sb-extra">no log open</span>';
      el.sbMain.textContent = 'Open a log or try the demo logs to get started.';
      el.sbRight.textContent = state.serverAvailable ? 'Local server connected' : 'Static preview mode';
      return;
    }
    var st = store.tailState(tab);
    var dot = st === 'live' ? ICON.dot : st === 'paused' ? ICON.pause : st === 'loading' ? ICON.spinner : ICON.dot;
    var stateText = st === 'live' ? 'LIVE' : st === 'paused' ? 'PAUSED' : st === 'loading' ? 'LOADING' : 'STATIC';
    var extra = st === 'live' ? 'tail ' + (Number(state.prefs.updateInterval) || 500) + ' ms' : st === 'paused' ? 'monitoring suspended' : st === 'static' ? (tab.liveDemo ? 'snapshot' : 'snapshot / no tail') : '';
    var errs = 0;
    tab.sources.forEach(function (s) { if (s.error) errs++; });
    if (errs) extra += ' · ' + errs + ' source error' + (errs > 1 ? 's' : '');
    el.sbState.className = 'sb-seg sb-state state-' + (st === 'loading' ? 'static' : st);
    el.sbState.innerHTML = '<span class="sb-dot nf" aria-hidden="true">' + dot + '</span>' + stateText + (extra ? ' <span class="sb-extra">· ' + esc(extra) + '</span>' : '');

    // main segment: elapsed time for selection, otherwise a hint
    var sel = store.selectedEntries(tab);
    if (sel.length) {
      var elapsedText = '';
      var stamp = function (x) { return x.ts != null ? x.ts : null; };
      if (sel.length === 1) {
        var target = stamp(sel[0]);
        var firstTs = null;
        for (var i = 0; i < tab.entries.length; i++) { if (tab.entries[i].ts != null) { firstTs = tab.entries[i].ts; break; } }
        if (target != null && firstTs != null) elapsedText = CMT.formatElapsed(target - firstTs);
      } else {
        var topTs = null, bottomTs = null;
        for (var k = 0; k < sel.length; k++) { if (sel[k].ts != null) { if (topTs == null) topTs = sel[k].ts; bottomTs = sel[k].ts; } }
        if (topTs != null && bottomTs != null) elapsedText = CMT.formatElapsed(bottomTs - topTs);
      }
      el.sbMain.innerHTML = (sel.length > 1 ? '<b>' + sel.length + '</b> selected · ' + esc(elapsedText || 'no timestamps in selection') : esc(elapsedText || 'Selected entry has no timestamp'));
    } else {
      el.sbMain.innerHTML = '<span class="sb-key">Click a row to inspect</span> · <kbd>Ctrl</kbd>+<kbd>F</kbd> find · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> filter · <kbd>Ctrl</kbd>+<kbd>K</kbd> commands';
    }

    // right segment: counts, encoding, size
    var parts = [];
    var total = tab.entries.length, shown = tab.filtered.length;
    parts.push('<b>' + CMT.fmtInt(shown) + '</b>' + (shown !== total ? ' of ' + CMT.fmtInt(total) : '') + (shown === 1 ? ' row' : ' rows'));
    var enc = tab.sources[0] ? String(tab.sources[0].encoding || 'utf-8').toUpperCase() : '';
    if (tab.merge) {
      var sizes = 0; tab.sources.forEach(function (s) { sizes += s.size || 0; });
      parts.push(enc || 'UTF-8');
      parts.push(CMT.fmtBytes(sizes));
    } else if (tab.sources[0]) {
      parts.push(enc || 'UTF-8');
      parts.push(CMT.fmtBytes(tab.sources[0].size || 0));
      if (tab.truncated) parts.push('last 32 MB');
    }
    el.sbRight.innerHTML = parts.map(function (p) { return '<span>' + p + '</span>'; }).join('<span class="sb-key">·</span>');
  }

  function renderChips(tab) {
    if (!tab || !tab.loaded) { el.sevChips.innerHTML = ''; return; }
    var c = tab.totalCounts || { info: 0, warn: 0, error: 0, total: 0 };
    function chip(sev, icon, label, count, extraCls) {
      return '<button class="chip ' + extraCls + (tab.sev === sev ? ' on' : '') + '" data-sev="' + sev + '" aria-pressed="' + (tab.sev === sev ? 'true' : 'false') + '" title="' + (sev === 'all' ? 'Show all severities' : 'Show only ' + label.toLowerCase() + ' entries') + '">' +
        (icon ? '<span class="nf" aria-hidden="true">' + icon + '</span>' : '') + label + ' <span class="chip-count">' + CMT.fmtInt(count) + '</span></button>';
    }
    el.sevChips.innerHTML =
      chip('all', '', 'All', c.total, 'chip-all') +
      chip('info', ICON.info, 'Info', c.info, 'chip-info') +
      chip('warn', ICON.warn, 'Warn', c.warn, 'chip-warn') +
      chip('error', ICON.error, 'Error', c.error, 'chip-error');
  }

  function renderActionState(tab) {
    var has = !!tab;
    var live = has && store.hasLiveSources(tab);
    // pause
    if (el.btnPause) {
      el.btnPause.disabled = !live;
      el.btnPause.classList.toggle('active', !!(live && tab.paused));
      el.btnPause.innerHTML = '<span class="nf" aria-hidden="true">' + (live && tab.paused ? ICON.play : ICON.pause) + '</span><span class="tbtn-label">' + (live && tab.paused ? 'Resume' : 'Pause') + '</span>';
      el.btnPause.title = live ? (tab.paused ? 'Resume tailing (Ctrl+P)' : 'Pause tailing (Ctrl+P)') : 'Pause is available for live sources only';
    }
    if (el.btnFollow) {
      el.btnFollow.disabled = !has;
      el.btnFollow.classList.toggle('active', !!(has && tab.autoScroll));
      el.btnFollow.title = has && tab.autoScroll ? 'Following new lines (scroll up to stop)' : 'Follow new lines as they are written';
    }
    if (el.btnInfo) el.btnInfo.classList.toggle('active', !!state.prefs.showInfo);
    var rules = has ? store.activeRules(tab).length : 0;
    var filterActive = has && (rules > 0 || tab.sev !== 'all');
    if (el.btnFilter) {
      el.btnFilter.disabled = !has;
      el.btnFilter.classList.toggle('active', filterActive);
      el.btnFilter.innerHTML = '<span class="nf" aria-hidden="true">' + ICON.filter + '</span><span class="tbtn-label">Filter</span>' + (rules ? '<span class="tbtn-num">' + rules + '</span>' : '');
    }
    if (el.btnHighlight) {
      var hlOn = has && !!String(tab.highlight.text || '').trim();
      el.btnHighlight.disabled = !has;
      el.btnHighlight.classList.toggle('active', hlOn);
      el.btnHighlight.innerHTML = '<span class="nf" aria-hidden="true">' + ICON.brush + '</span><span class="tbtn-label">Highlight</span>' + (hlOn ? '<span class="tbtn-num">on</span>' : '');
    }
    var findBtn = document.querySelector('.tbtn[data-action="find"]');
    if (findBtn) {
      findBtn.disabled = !has;
      findBtn.classList.toggle('active', !!(has && tab.find.open));
    }
    // Timeline visibility is handled in renderAll; update it here for lightweight updates too.
    var showTl = !!state.prefs.showTimeline && has && tab.loaded && tab.filtered.length > 0;
    el.timelineWrap.classList.toggle('hidden', !showTl);
  }

  function renderFindBar(tab) {
    tab = tab || active();
    if (!tab || !tab.find.open || !tab.loaded) {
      el.findbar.classList.add('hidden');
      return;
    }
    el.findbar.classList.remove('hidden');
    var f = tab.find;
    if (el.findInput.value !== f.query) el.findInput.value = f.query;
    el.findCase.classList.toggle('on', !!f.caseSensitive);
    el.findCase.setAttribute('aria-pressed', f.caseSensitive ? 'true' : 'false');
    el.findRegex.classList.toggle('on', !!f.regex);
    el.findRegex.setAttribute('aria-pressed', f.regex ? 'true' : 'false');
    el.findInput.classList.toggle('invalid', !!f.error);
    var count = '—';
    if (f.query) {
      if (f.error) count = 'bad regex';
      else if (!f.matches.length) count = '0 / 0';
      else count = (f.idx >= 0 ? f.idx + 1 : '–') + ' / ' + CMT.fmtInt(f.matches.length);
    }
    el.findCount.textContent = count;
    el.findMsg.textContent = f.error ? ('Invalid regex: ' + f.error) : (f.query && !f.error && !f.matches.length ? 'No matches in the current view' : (f.matches.length >= 50000 ? 'Showing first 50,000 matches' : ''));
    var none = !f.matches.length;
    el.findPrev.disabled = none;
    el.findNext.disabled = none;
  }

  function updatePill(tab) {
    tab = tab || active();
    var show = !!(tab && tab.loaded && !tab.autoScroll && tab.newEntries > 0 && tab.filtered.length > 0);
    el.newLinesPill.classList.toggle('hidden', !show);
    if (show) {
      el.newLinesPill.innerHTML = '<span class="nf" aria-hidden="true">' + ICON.arrowDown + '</span>' + CMT.fmtInt(tab.newEntries) + (tab.newEntries === 1 ? ' new line' : ' new lines') + ' — jump to latest';
    }
  }

  function updateTailUi(tab) {
    renderActionState(tab || active());
    updatePill(tab || active());
    updateStatus();
  }
  CMT.view.updateTailUi = updateTailUi;

  /* ==========================================================================
     Timeline
     ========================================================================== */
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function computeBuckets(tab, count, width) {
    var list = tab.filtered;
    var n = list.length;
    var buckets = [];
    var maxCount = 1;
    for (var b = 0; b < count; b++) {
      var start = Math.floor(b * n / count);
      var end = Math.floor((b + 1) * n / count);
      if (end <= start) end = Math.min(n, start + 1);
      var info = 0, warn = 0, error = 0, minTs = null, maxTs = null;
      for (var i = start; i < end; i++) {
        var e = list[i];
        if (e.sev === 3) error++; else if (e.sev === 2) warn++; else info++;
        if (e.ts != null) { if (minTs == null || e.ts < minTs) minTs = e.ts; if (maxTs == null || e.ts > maxTs) maxTs = e.ts; }
      }
      if (end > start) {
        var c = end - start;
        if (c > maxCount) maxCount = c;
        buckets.push({ start: start, end: end, info: info, warn: warn, error: error, count: c, minTs: minTs, maxTs: maxTs, dom: error > 0 ? 3 : (warn > 0 ? 2 : 1) });
      }
    }
    return { buckets: buckets, maxCount: maxCount };
  }

  function drawTimeline(tab) {
    var wrap = el.timelineWrap, canvas = el.timeline;
    var visible = !!state.prefs.showTimeline && tab && tab.loaded && tab.filtered.length > 0;
    wrap.classList.toggle('hidden', !visible);
    if (!visible) { view.tlBuckets = null; return; }
    var rect = wrap.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 5) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(rect.width), h = Math.round(rect.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var bg = cssVar('--tl-bg') || '#010378';
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    // guide lines
    ctx.fillStyle = cssVar('--tl-guide') || 'rgba(255,255,255,.1)';
    for (var g = 1; g < 4; g++) ctx.fillRect(Math.round(w * g / 4), 0, 1, h);

    var n = tab.filtered.length;
    var count = Math.max(1, Math.min(280, Math.floor((w - 8) / 3), n));
    var res = computeBuckets(tab, count, w);
    view.tlBuckets = { tabId: tab.id, w: w, h: h, buckets: res.buckets, maxCount: res.maxCount };
    var colors = {
      1: cssVar('--tl-info') || '#263cb8',
      2: cssVar('--tl-warn') || '#f7ee0b',
      3: cssVar('--tl-error') || '#ff5555'
    };
    var slot = (w - 8) / res.buckets.length;
    var barW = Math.max(1, Math.min(9, slot - 1));
    var pad = (h - 5);
    for (var i = 0; i < res.buckets.length; i++) {
      var b = res.buckets[i];
      var bh = Math.max(2, Math.round((b.count / res.maxCount) * pad));
      var x = 4 + i * slot + (slot - barW) / 2;
      ctx.fillStyle = colors[b.dom];
      ctx.globalAlpha = b.dom === 1 ? 0.9 : 1;
      ctx.fillRect(Math.round(x), h - 1 - bh, Math.max(1, Math.round(barW)), bh);
    }
    ctx.globalAlpha = 1;
    drawTimelineViewport();
  }

  function drawTimelineViewport() {
    var tl = view.tlBuckets;
    if (!tl) return;
    var tab = active();
    if (!tab || tab.id !== tl.tabId) return;
    var canvas = el.timeline;
    if (!canvas.width) return;
    // Redraw handled by drawTimeline; overlay viewport indicator with a crisp underline.
    var dpr = window.devicePixelRatio || 1;
    var ctx = canvas.getContext('2d');
    var n = tab.filtered.length;
    if (!n) return;
    var rh = view.rowH;
    var first = Math.max(0, Math.floor(el.logScroll.scrollTop / rh));
    var last = Math.min(n - 1, Math.floor((el.logScroll.scrollTop + (el.logScroll.clientHeight || 400)) / rh));
    var b0 = Math.floor(first / n * tl.buckets.length);
    var b1 = Math.min(tl.buckets.length - 1, Math.floor(last / n * tl.buckets.length));
    var slot = (tl.w - 8) / tl.buckets.length;
    var x = 4 + b0 * slot;
    var ww = Math.max(2, (b1 - b0 + 1) * slot);
    // Clear the strip along the bottom and draw a viewport bar there.
    ctx.fillStyle = cssVar('--tl-bg') || '#010378';
    ctx.fillRect(0, tl.h - 3, tl.w, 3);
    ctx.fillStyle = cssVar('--tl-cursor') || '#fff';
    ctx.globalAlpha = 0.8;
    ctx.fillRect(Math.round(x), tl.h - 3, Math.round(ww), 2);
    ctx.globalAlpha = 1;
  }

  function timelineBucketAt(clientX) {
    var tl = view.tlBuckets;
    if (!tl || !tl.buckets.length) return null;
    var rect = el.timeline.getBoundingClientRect();
    var x = clientX - rect.left;
    var slot = (tl.w - 8) / tl.buckets.length;
    var idx = CMT.clamp(Math.floor((x - 4) / slot), 0, tl.buckets.length - 1);
    return { idx: idx, b: tl.buckets[idx] };
  }

  function showTimelineTip(hit, clientX) {
    var tip = el.timelineTip;
    if (!hit) { tip.classList.remove('show'); tip.classList.add('hidden'); return; }
    var tab = active();
    var b = hit.b;
    var range = 'Rows ' + CMT.fmtInt(b.start + 1) + '–' + CMT.fmtInt(b.end);
    var timePart = '';
    if (tab && b.minTs != null) {
      var p1 = CMT.localParts(b.minTs).time;
      var p2 = CMT.localParts(b.maxTs).time;
      timePart = ' · ' + p1 + (p2 !== p1 ? '–' + p2 : '');
    }
    var cnt = [];
    if (b.error) cnt.push(b.error + ' error' + (b.error > 1 ? 's' : ''));
    if (b.warn) cnt.push(b.warn + ' warning' + (b.warn > 1 ? 's' : ''));
    if (b.info) cnt.push(b.info + ' info');
    tip.textContent = range + timePart + ' · ' + cnt.join(', ');
    tip.classList.remove('hidden');
    tip.classList.add('show');
    var wrapRect = el.timelineWrap.getBoundingClientRect();
    var relX = clientX - wrapRect.left;
    var tw = tip.offsetWidth;
    var clamped = CMT.clamp(relX, tw / 2 + 4, wrapRect.width - tw / 2 - 4);
    tip.style.left = clamped + 'px';
  }

  function jumpToBucket(hit) {
    var tab = active();
    if (!tab || !hit) return;
    var idx = CMT.clamp(hit.b.start, 0, tab.filtered.length - 1);
    selectSingleIndex(tab, idx, { atTop: true });
  }

  /* ==========================================================================
     Selection & navigation
     ========================================================================== */
  function emitSelection(tab) {
    renderInfo(tab);
    updateStatus();
    updatePill(tab);
    CMT.bus.emit('selection', tab);
  }

  function clearSelection(tab) {
    tab.selected = {};
    tab.selectedCount = 0;
    tab.anchorIdx = -1;
  }

  function selectSingleIndex(tab, idx, opts) {
    opts = opts || {};
    var n = tab.filtered.length;
    if (!n) return;
    idx = CMT.clamp(idx, 0, n - 1);
    var e = tab.filtered[idx];
    tab.selected = {};
    tab.selected[e.id] = true;
    tab.selectedCount = 1;
    tab.anchorIdx = idx;
    tab.focusIdx = idx;
    if (opts.scroll !== false) {
      var rh = view.rowH;
      var top = opts.atTop ? Math.max(0, (idx - 2) * rh) : Math.max(0, idx * rh - Math.floor(el.logScroll.clientHeight / 2) + rh / 2);
      tab.autoScroll = false;
      el.logScroll.scrollTop = top;
      tab.scrollTop = top;
    }
    view.rowsSig = '';
    renderRows(true);
    renderActionState(tab);
    emitSelection(tab);
  }

  function applyRangeSelection(tab, from, to) {
    var a = Math.min(from, to), b = Math.max(from, to);
    tab.selected = {};
    var count = 0;
    for (var i = a; i <= b; i++) { tab.selected[tab.filtered[i].id] = true; count++; }
    tab.selectedCount = count;
    tab.focusIdx = to;
  }

  function ensureIndexVisible(tab, idx) {
    var rh = view.rowH;
    var top = el.logScroll.scrollTop;
    var vh = el.logScroll.clientHeight || 400;
    var target = top;
    if (idx * rh < top + rh * 1.5) target = Math.max(0, idx * rh - rh * 2);
    else if ((idx + 1) * rh > top + vh - rh) target = Math.max(0, (idx + 1) * rh - vh + rh * 2);
    if (target !== top) {
      tab.autoScroll = false;
      el.logScroll.scrollTop = target;
      tab.scrollTop = target;
      view.rowsSig = '';
      renderRows(true);
    }
  }

  function moveFocus(tab, newIdx, extend) {
    var n = tab.filtered.length;
    if (!n) return;
    newIdx = CMT.clamp(newIdx, 0, n - 1);
    if (extend) {
      if (tab.anchorIdx < 0) tab.anchorIdx = tab.focusIdx < 0 ? newIdx : tab.focusIdx;
      applyRangeSelection(tab, tab.anchorIdx, newIdx);
    } else {
      var e = tab.filtered[newIdx];
      tab.selected = {};
      tab.selected[e.id] = true;
      tab.selectedCount = 1;
      tab.anchorIdx = newIdx;
      tab.focusIdx = newIdx;
    }
    tab.autoScroll = false;
    ensureIndexVisible(tab, newIdx);
    view.rowsSig = '';
    renderRows(true);
    renderActionState(tab);
    emitSelection(tab);
  }

  function onRowClick(ev) {
    var tab = active();
    if (!tab || !tab.loaded) return;
    var rowEl = ev.target.closest ? ev.target.closest('.row') : null;
    if (!rowEl) return;
    var idx = parseInt(rowEl.dataset.idx, 10);
    if (isNaN(idx)) return;
    el.logScroll.focus({ preventScroll: true });
    var n = tab.filtered.length;
    if (idx < 0 || idx >= n) return;
    if (ev.shiftKey && tab.anchorIdx >= 0) {
      applyRangeSelection(tab, tab.anchorIdx, idx);
    } else if (ev.ctrlKey || ev.metaKey) {
      var e = tab.filtered[idx];
      if (tab.selected[e.id]) { delete tab.selected[e.id]; tab.selectedCount = Math.max(0, tab.selectedCount - 1); }
      else { tab.selected[e.id] = true; tab.selectedCount += 1; }
      tab.anchorIdx = idx;
      tab.focusIdx = idx;
    } else {
      var e2 = tab.filtered[idx];
      if (tab.selectedCount === 1 && tab.selected[e2.id]) {
        // Clicking the only selected row keeps it selected; just refresh focus.
        tab.anchorIdx = idx; tab.focusIdx = idx;
      } else {
        tab.selected = {};
        tab.selected[e2.id] = true;
        tab.selectedCount = 1;
        tab.anchorIdx = idx;
        tab.focusIdx = idx;
      }
    }
    view.rowsSig = '';
    renderRows(true);
    renderActionState(tab);
    emitSelection(tab);
  }

  function onLogKeydown(ev) {
    var tab = active();
    if (!tab || !tab.loaded) return;
    if (ev.altKey) return;
    var key = ev.key;
    var page = Math.max(1, Math.floor((el.logScroll.clientHeight || 400) / view.rowH) - 1);
    var cur = tab.focusIdx >= 0 ? tab.focusIdx : (tab.anchorIdx >= 0 ? tab.anchorIdx : -1);
    var handled = true;
    if (key === 'ArrowDown') moveFocus(tab, cur < 0 ? 0 : cur + 1, ev.shiftKey);
    else if (key === 'ArrowUp') moveFocus(tab, cur < 0 ? tab.filtered.length - 1 : cur - 1, ev.shiftKey);
    else if (key === 'PageDown') moveFocus(tab, cur < 0 ? 0 : cur + page, ev.shiftKey);
    else if (key === 'PageUp') moveFocus(tab, cur < 0 ? 0 : cur - page, ev.shiftKey);
    else if (key === 'Home' && ev.ctrlKey) moveFocus(tab, 0, ev.shiftKey);
    else if (key === 'Home') moveFocus(tab, 0, ev.shiftKey);
    else if (key === 'End' && ev.ctrlKey) { moveFocus(tab, tab.filtered.length - 1, ev.shiftKey); }
    else if (key === 'End') moveFocus(tab, tab.filtered.length - 1, ev.shiftKey);
    else if (key === ' ' && !ev.shiftKey) {
      // Page down like a pager.
      ev.preventDefault();
      var delta = el.logScroll.clientHeight * 0.85;
      if (tab.autoScroll) { tab.autoScroll = false; renderActionState(tab); }
      el.logScroll.scrollTop += delta; tab.scrollTop = el.logScroll.scrollTop;
      return;
    }
    else handled = false;
    if (handled) ev.preventDefault();
  }

  /* ==========================================================================
     Find navigation (called by app.js when the find query changes)
     ========================================================================== */
  function jumpToMatch(tab, delta, fromTop) {
    tab = tab || active();
    if (!tab || !tab.loaded) return;
    store.ensureComputed(tab);
    var f = tab.find;
    var matches = f.matches;
    if (!matches.length) { renderFindBar(tab); return; }
    if (fromTop) {
      var rh = view.rowH;
      var topRow = Math.floor(el.logScroll.scrollTop / rh);
      var lo = 0, hi = matches.length - 1, found = 0;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (matches[mid] >= topRow) { found = mid; hi = mid - 1; } else lo = mid + 1;
      }
      if (matches[found] < topRow) found = 0;
      f.idx = found;
    } else {
      f.idx = ((f.idx < 0 ? 0 : f.idx) + delta + matches.length) % matches.length;
    }
    var rowIdx = matches[f.idx];
    selectSingleIndex(tab, rowIdx, { scroll: true });
    renderFindBar(tab);
  }

  /* ==========================================================================
     Scrolling
     ========================================================================== */
  function onScroll() {
    var tab = active();
    if (!tab) return;
    var top = el.logScroll.scrollTop;
    tab.scrollTop = top;
    var rh = view.rowH;
    var atBottom = top + el.logScroll.clientHeight >= el.logScroll.scrollHeight - rh * 1.25;
    var changed = false;
    if (atBottom) {
      if (!tab.autoScroll) { tab.autoScroll = true; changed = true; }
      if (tab.newEntries) { tab.newEntries = 0; changed = true; }
    } else if (tab.autoScroll) {
      tab.autoScroll = false; changed = true;
    }
    if (changed) updateTailUi(tab);
    if (!view.scrollRaf) {
      view.scrollRaf = requestAnimationFrame(function () {
        view.scrollRaf = 0;
        view.rowsStart = -1; // force re-evaluation but allow cache hit by start/end
        renderRows(false);
        drawTimelineViewport();
      });
    }
  }

  function scrollToBottom(tab) {
    tab = tab || active();
    if (!tab) return;
    tab.autoScroll = true;
    tab.newEntries = 0;
    el.logScroll.scrollTop = el.logScroll.scrollHeight;
    tab.scrollTop = el.logScroll.scrollTop;
    view.rowsStart = -1;
    renderRows(true);
    updateTailUi(tab);
  }
  CMT.view.scrollToBottom = scrollToBottom;

  /* ==========================================================================
     Master render
     ========================================================================== */
  function renderAll(force) {
    var tab = active();
    if (tab) store.ensureComputed(tab);
    view.lastFilteredLen = tab ? tab.filtered.length : 0;

    // Active tab changed?
    if (tab && view.lastActiveId !== tab.id) {
      view.lastActiveId = tab.id;
      view.rowsStart = -1; view.rowsEnd = -1; view.rowsTabId = null; view.rowsSig = '';
      renderFindBar(tab);
      view.pendingScroll = 'restore';
      el.logScroll.scrollTop = tab.scrollTop || 0;
    } else if (!tab) {
      view.lastActiveId = null;
    }
    // Follow mode: snap to the newest row before painting, so appended entries are always visible.
    if (tab && tab.loaded && tab.autoScroll) {
      view.pendingScroll = 'bottom';
      tab.newEntries = 0;
    }

    renderTabs();
    el.logpane.style.setProperty('--grid-cols', store.gridTemplate());
    renderHeader();
    renderOverlay(tab);
    renderChips(tab);
    renderActionState(tab);
    renderFindBar(tab);
    renderTabs(); // keep active/live classes in sync after ensureComputed (counts may have changed)
    renderRows(true);

    // Apply pending scroll after spacer height is final.
    if (tab && view.pendingScroll === 'bottom') {
      view.pendingScroll = null;
      el.logScroll.scrollTop = el.logScroll.scrollHeight;
      tab.scrollTop = el.logScroll.scrollTop;
      view.rowsStart = -1;
      renderRows(true);
    } else if (tab && view.pendingScroll === 'restore') {
      view.pendingScroll = null;
      var want = Math.min(tab.scrollTop || 0, Math.max(0, el.logScroll.scrollHeight - el.logScroll.clientHeight));
      el.logScroll.scrollTop = want;
      view.rowsStart = -1;
      renderRows(true);
    }

    renderInfo(tab);
    updateStatus();
    updatePill(tab);
    drawTimeline(tab);
    CMT.bus.emit('rendered', tab);
  }

  /* ==========================================================================
     Store event wiring
     ========================================================================== */
  function onTabsEvent() { scheduleRender(); }
  function onDataEvent(tab) {
    var cur = active();
    if (cur && tab && cur.id === tab.id && tab._appended) {
      if (tab.autoScroll) { view.pendingScroll = 'bottom'; tab.newEntries = 0; }
      tab._appended = false;
    }
    scheduleRender();
  }
  function onPrefsEvent() { applyPrefs(); }

  /* ==========================================================================
     Init
     ========================================================================== */
  view.init = function () {
    if (view.initDone) return;
    view.initDone = true;
    cacheEls();

    el.logScroll.addEventListener('scroll', onScroll, { passive: true });
    el.logScroll.addEventListener('keydown', onLogKeydown);
    el.logRows.addEventListener('click', onRowClick);

    el.tabbar.addEventListener('click', function (ev) {
      var closeBtn = ev.target.closest && ev.target.closest('[data-tab-close]');
      if (closeBtn) {
        ev.stopPropagation();
        store.closeTab(parseInt(closeBtn.dataset.tabClose, 10));
        return;
      }
      if (ev.target.closest && ev.target.closest('[data-action]')) return;
      var tabEl = ev.target.closest && ev.target.closest('.tab');
      if (tabEl) store.setActiveTab(parseInt(tabEl.dataset.tabId, 10));
    });
    el.tabbar.addEventListener('auxclick', function (ev) {
      if (ev.button !== 1) return;
      var tabEl = ev.target.closest && ev.target.closest('.tab');
      if (tabEl) { ev.preventDefault(); store.closeTab(parseInt(tabEl.dataset.tabId, 10)); }
    });

    el.sevChips.addEventListener('click', function (ev) {
      var chip = ev.target.closest && ev.target.closest('[data-sev]');
      if (!chip) return;
      var tab = active();
      if (!tab) return;
      store.setSevFilter(tab, chip.dataset.sev);
    });

    el.newLinesPill.addEventListener('click', function () { scrollToBottom(active()); });

    // Timeline pointer handling
    var tlCanvas = el.timeline;
    tlCanvas.addEventListener('pointerdown', function (ev) {
      var hit = timelineBucketAt(ev.clientX);
      if (!hit) return;
      view.tlDrag = true;
      try { tlCanvas.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      showTimelineTip(hit, ev.clientX);
      jumpToBucket(hit);
      ev.preventDefault();
    });
    tlCanvas.addEventListener('pointermove', function (ev) {
      var hit = timelineBucketAt(ev.clientX);
      showTimelineTip(hit, ev.clientX);
      if (view.tlDrag && hit && hit.idx !== view.tlLastIdx) {
        view.tlLastIdx = hit.idx;
        jumpToBucket(hit);
      }
    });
    function endDrag(ev) {
      if (!view.tlDrag) return;
      view.tlDrag = false;
      view.tlLastIdx = -1;
      try { tlCanvas.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
    }
    tlCanvas.addEventListener('pointerup', endDrag);
    tlCanvas.addEventListener('pointercancel', endDrag);
    tlCanvas.addEventListener('pointerleave', function () { if (!view.tlDrag) showTimelineTip(null); });

    // Recompute layout on resize (canvas + rows viewport)
    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(function () {
        view.rowsStart = -1; view.rowsEnd = -1;
        scheduleRender(true);
      });
      ro.observe(el.logpane);
    } else {
      window.addEventListener('resize', function () { view.rowsStart = -1; view.rowsEnd = -1; scheduleRender(true); });
    }

    store.on('tabs', onTabsEvent);
    store.on('data', onDataEvent);
    store.on('progress', onProgress);
    store.on('prefs', onPrefsEvent);

    applyPrefs();
  };

  CMT.view.scheduleRender = scheduleRender;
  CMT.view.renderAll = renderAll;
  CMT.view.jumpToMatch = jumpToMatch;
  CMT.view.selectSingleIndex = selectSingleIndex;
  CMT.view.emitSelection = emitSelection;
  CMT.view.updateStatus = updateStatus;
  CMT.view.renderFindBar = renderFindBar;
  CMT.view.drawTimeline = drawTimeline;

})(window.CMT);
