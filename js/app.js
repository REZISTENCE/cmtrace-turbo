/* CMTrace Turbo — application shell: menus, actions, dialogs, shortcuts, drag & drop */
(function (CMT) {
  'use strict';

  var $ = CMT.$, $$ = CMT.$$, esc = CMT.esc, ICON = CMT.ICON;
  var store = CMT.store, state = CMT.state, view = CMT.view;

  var dialog, modalRoot, elMenus, findInput, findBar, filePicker, dropOverlay, toastStack;
  var modal = { open: false, kind: null, cleanup: null };

  /* ==========================================================================
     Small helpers
     ========================================================================== */
  function isTyping(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
  }

  function requireTab(tab, msg) {
    if (!tab || !tab.loaded) { CMT.toast(msg || 'Open a log first — try Open files, Browse or the demo logs.', 'info', 2400); return false; }
    return true;
  }

  function ensureServer(what) {
    if (state.serverAvailable) return true;
    CMT.toast((what || 'This feature') + ' needs the built-in local file server. Use the installed CMTrace Turbo desktop app for path opening, folder browsing and live tailing.', 'error', 6500);
    return false;
  }

  function focusLog() {
    var sc = $('#logScroll');
    if (sc) { try { sc.focus({ preventScroll: true }); } catch (e) { sc.focus(); } }
  }

  function setTheme(id) {
    state.prefs.theme = id === 'pascal-modern' ? 'pascal-modern' : 'pascal';
    store.savePrefsAndNotify();
    CMT.toast('Palette: ' + (state.prefs.theme === 'pascal-modern' ? 'Turbo Pascal Modern' : 'Turbo Pascal') + (state.prefs.theme === 'pascal-modern' ? '' : ' (classic blue & yellow)'), 'info', 1600);
  }

  function isServerMode() {
    return state.serverAvailable && /^https?:$/.test(location.protocol);
  }

  /* ==========================================================================
     Opening logs
     ========================================================================== */
  function openDemo() {
    var logs = window.CMT_DEMO_LOGS || [];
    if (!logs.length) { CMT.toast('The demo logs are not bundled in this build.', 'error'); return; }
    var specs = logs.map(function (l) {
      return { reader: new CMT.SnapshotReader(CMT.bytesFromText(l.text), l.name, l.path, 'demo/' + l.path) };
    });
    state.viewingDemo = true;
    store.openSources(specs, { merge: true, title: 'Demo logs (merged)' });
  }

  function openReaderSpecs(specs, opts) {
    opts = opts || {};
    if (!specs.length) return;
    var merge = specs.length > 1 && opts.merge !== false;
    if (specs.length > 1 && !merge) {
      specs.forEach(function (s) { store.openSources([s], { merge: false }); });
      return;
    }
    store.openSources(specs, { merge: merge, title: opts.title });
  }

  function openHandles(handles, opts) {
    opts = opts || {};
    var specs = handles.map(function (h) { return { reader: new CMT.HandleReader(h) }; });
    openReaderSpecs(specs, { merge: opts.merge });
  }

  function openFiles(fileList, opts) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    opts = opts || {};
    Promise.all(files.map(function (f) {
      return CMT.readFileAsBytes(f).then(function (b) { return { f: f, bytes: b }; }, function (err) { return { f: f, err: err }; });
    })).then(function (list) {
      var ok = list.filter(function (x) { return !x.err; });
      list.forEach(function (x) {
        if (x.err) CMT.toast('Could not read ' + x.f.name + ': ' + ((x.err && x.err.message) || x.err), 'error');
      });
      if (!ok.length) return;
      var specs = ok.map(function (x) { return { reader: new CMT.SnapshotReader(x.bytes, x.f.name, x.f.name, x.f.name) }; });
      openReaderSpecs(specs, { merge: opts.merge });
    });
  }

  /** Open one or more paths through the local server. Returns the tabs that were created. */
  function openServerPaths(paths, opts) {
    opts = opts || {};
    if (!ensureServer('Opening files by path')) return [];
    paths = (paths || []).map(function (p) { return String(p == null ? '' : p).trim(); }).filter(Boolean);
    if (!paths.length) return [];
    var merge = paths.length > 1 && opts.merge !== false;
    if (paths.length > 1 && !merge) {
      var tabs = [];
      paths.forEach(function (p) {
        tabs = tabs.concat(openServerPaths([p], { ignoreExisting: opts.ignoreExisting }));
      });
      return tabs;
    }
    var specs = paths.map(function (p) {
      return {
        reader: new CMT.ServerReader(p),
        ignoreExisting: !!opts.ignoreExisting,
        noTail: false
      };
    });
    state.viewingDemo = false;
    var tab = store.openSources(specs, { merge: merge, title: opts.title, liveDemo: !!opts.liveDemo });
    paths.forEach(function (p) { store.addRecent(p); });
    return [tab];
  }

  function openRecent(path) {
    if (!path) return;
    if (!ensureServer('Re-opening recent files')) return;
    openServerPaths([path], { merge: false });
  }

  function startLiveDemo() {
    if (!ensureServer('The live tail demo')) return;
    fetch('/api/live-demo/start', { method: 'POST' }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || 'Could not start the live demo');
      var path = j.path, tries = 0;
      (function wait() {
        tries += 1;
        fetch('/api/stat?path=' + encodeURIComponent(path), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (st) {
          if (st && st.ok && st.exists && st.size > 0) {
            openServerPaths([path], { liveDemo: true, title: 'LIVE · ' + j.name });
            CMT.toast('Live demo started — a new AppEnforce line is appended every second or so', 'ok', 3600);
          } else if (tries < 40) {
            setTimeout(wait, 150);
          } else {
            CMT.toast('The live demo file did not appear in time', 'error');
          }
        }).catch(function () { if (tries < 40) setTimeout(wait, 200); });
      })();
    }).catch(function (err) {
      CMT.toast((err && err.message) || 'Could not start the live demo', 'error');
    });
  }

  /* ==========================================================================
     Modal plumbing
     ========================================================================== */
  function openModal(kind, html, opts) {
    opts = opts || {};
    closeMenus();
    modal.open = true;
    modal.kind = kind;
    modal.cleanup = opts.cleanup || null;
    modalRoot.classList.toggle('cmd-mode', !!opts.cmd);
    modalRoot.classList.remove('hidden');
    modalRoot.setAttribute('aria-hidden', 'false');
    dialog.className = 'dialog' + (opts.wide ? ' wide' : '') + (opts.cmd ? ' cmd-dialog' : '');
    dialog.innerHTML = html;
    dialog.setAttribute('aria-label', kind === 'palette' ? 'Command palette' : kind === 'lookup' ? 'Error lookup' : kind === 'settings' ? 'Settings' : kind === 'filter' ? 'Advanced filter' : kind === 'highlight' ? 'Highlight' : kind === 'browse' ? 'Browse log folders' : kind === 'open-path' ? 'Open log by path' : kind === 'help' ? 'Help' : kind === 'about' ? 'About' : 'Dialog');
    var f = opts.focus ? dialog.querySelector(opts.focus) : null;
    if (f) {
      setTimeout(function () {
        try { f.focus(); if (opts.select !== false && f.select && f.tagName === 'INPUT' && f.type === 'text') f.select(); } catch (e) { /* ignore */ }
      }, 20);
    }
  }

  function closeModal() {
    if (!modal.open) return;
    var cleanup = modal.cleanup;
    modal.open = false; modal.kind = null; modal.cleanup = null;
    if (cleanup) { try { cleanup(); } catch (e) { /* ignore */ } }
    modalRoot.classList.add('hidden');
    modalRoot.classList.remove('cmd-mode');
    modalRoot.setAttribute('aria-hidden', 'true');
    dialog.innerHTML = '';
    dialog.className = 'dialog';
    focusLog();
  }

  function frame(title, icon, body, foot) {
    return '<div class="dlg-titlebar"><span class="nf" aria-hidden="true">' + icon + '</span><div class="dlg-title">' + esc(title) + '</div>' +
      '<button class="dlg-x" type="button" data-dlg-close title="Close (Esc)" aria-label="Close"><span class="nf" aria-hidden="true">' + ICON.close + '</span></button></div>' +
      '<div class="dlg-body">' + body + '</div>' +
      (foot != null ? '<div class="dlg-foot">' + foot + '</div>' : '');
  }

  function checkHtml(id, checked, label, cls) {
    return '<label class="check' + (cls ? ' ' + cls : '') + '"><input type="checkbox" id="' + id + '"' + (checked ? ' checked' : '') + '>' +
      '<span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>' + label + '</span></label>';
  }

  /* ==========================================================================
     Dialog: open by path
     ========================================================================== */
  function dialogOpenPath(prefill) {
    if (!ensureServer('Opening a path')) return;
    var body = '<div><label class="field-label" for="pathInput">File path or UNC path</label>' +
      '<input id="pathInput" class="input" type="text" spellcheck="false" autocomplete="off" placeholder="C:\\Windows\\CCM\\Logs\\AppEnforce.log" value="' + esc(prefill || '') + '"></div>' +
      '<label class="check"><input type="checkbox" id="pathIgnore"' + (state.prefs.ignoreExisting ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Ignore existing lines — only show lines written after opening (tail mode)</span></label>' +
      '<p class="dlg-sub">Environment variables such as <code>%WINDIR%</code> or <code>%LOCALAPPDATA%</code> are expanded by the local server. Paste a folder path (for example <code>C:\\Windows\\CCM\\Logs</code>) to open it in the folder browser instead.</p>';
    var foot = '<span class="foot-note">Tip: Ctrl+Shift+O opens this dialog from anywhere</span>' +
      '<button class="btn ghost" type="button" data-dlg-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="pathOpen"><span class="nf" aria-hidden="true">' + ICON.folderOpen + '</span>Open</button>';
    openModal('open-path', frame('Open log by path', ICON.link, body, foot), { focus: '#pathInput' });
    var input = $('#pathInput', dialog);
    function submit() {
      var p = input.value.trim();
      if (!p) { input.focus(); return; }
      submitPath(p, $('#pathIgnore', dialog).checked);
    }
    $('#pathOpen', dialog).addEventListener('click', submit);
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
  }

  function submitPath(p, ignore) {
    fetch('/api/stat?path=' + encodeURIComponent(p), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.ok && j.exists && j.isFile === false) {
        closeModal();
        openBrowse(j.path);
        return;
      }
      closeModal();
      openServerPaths([p], { merge: false, ignoreExisting: !!ignore });
    }).catch(function () {
      closeModal();
      openServerPaths([p], { merge: false, ignoreExisting: !!ignore });
    });
  }

  /* ==========================================================================
     Dialog: browse folders
     ========================================================================== */
  function openBrowse(startDir) {
    if (!ensureServer('Browsing folders')) return;
    var b = {
      dir: startDir || '', inputVal: startDir || '', parent: '', entries: [],
      selected: {}, showAll: false, quick: (state.server && state.server.quickDirs) || [],
      total: 0, truncated: false, error: '', loading: true, reqSeq: 0, filesOnly: false
    };
    var body = '<div class="browse-quick" id="browseQuick"></div>' +
      '<div class="row-inline">' +
      '<button class="btn" type="button" id="browseUp" title="Parent folder" aria-label="Parent folder"><span class="nf" aria-hidden="true">&#xf062;</span></button>' +
      '<input class="input grow" id="browseDirInput" type="text" spellcheck="false" placeholder="Folder path — press Enter to go" aria-label="Folder path">' +
      '<button class="btn" type="button" id="browseGo">Go</button>' +
      checkHtml('browseAll', false, 'Show all files', 'small') +
      '</div>' +
      '<div class="browse-table" id="browseTable"><div class="browse-head"><span></span><span>Name</span><span>Modified</span><span>Size</span></div><div id="browseRows"></div></div>';
    var foot = '<span class="foot-note" id="browseInfo"></span>' +
      '<label class="check small" title="Merge multiple selected files into one timeline sorted by timestamp"><input type="checkbox" id="browseMerge"' + (state.prefs.merge ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Merge selected</span></label>' +
      '<button class="btn ghost" type="button" data-dlg-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="browseOpen" disabled><span class="nf" aria-hidden="true">' + ICON.folderOpen + '</span>Open</button>';
    openModal('browse', frame('Browse log folders', ICON.sitemap, body, foot), { wide: true, focus: '#browseDirInput' });

    var $q = $('#browseQuick', dialog), $rows = $('#browseRows', dialog), $inp = $('#browseDirInput', dialog),
      $info = $('#browseInfo', dialog), $open = $('#browseOpen', dialog), $up = $('#browseUp', dialog),
      $all = $('#browseAll', dialog), $merge = $('#browseMerge', dialog);

    function quickHtml() {
      return b.quick.map(function (d) {
        return '<button class="pick-chip" type="button" data-quick="' + esc(d.path) + '"' + (d.exists ? '' : ' disabled style="opacity:.45"') + ' title="' + esc(d.path) + '"><span class="nf" aria-hidden="true">' + ICON.folder + '</span>' + esc(d.label) + '</button>';
      }).join('');
    }

    function renderList() {
      if (b.loading) {
        $rows.innerHTML = '<div class="browse-empty">Reading folder…</div>';
      } else if (b.error) {
        $rows.innerHTML = '<div class="browse-empty">' + esc(b.error) +
          '<div style="margin-top:10px"><button class="btn" type="button" data-browse-retry><span class="nf" aria-hidden="true">\uf021</span>Retry</button></div></div>';
      } else if (!b.entries.length) {
        $rows.innerHTML = '<div class="browse-empty">No folders or log files here.<br>Tick “Show all files” to list every file in this folder.</div>';
      } else {
        var html = '';
        b.entries.forEach(function (e, i) {
          var sel = !e.isDir && !!b.selected[e.path];
          html += '<div class="browse-row' + (e.isDir ? ' dir' : '') + (sel ? ' sel' : '') + '" data-idx="' + i + '" title="' + esc(e.path) + '">' +
            '<span class="browse-check">' + (e.isDir
              ? '<span class="nf" style="font-size:11px" aria-hidden="true">' + ICON.folder + '</span>'
              : '<span class="check"><span class="box' + (sel ? '' : ' blank') + '"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span></span>') + '</span>' +
            '<span class="browse-name"><span class="nf" aria-hidden="true">' + (e.isDir ? ICON.folderOpen : ICON.file) + '</span><span class="browse-name-text">' + esc(e.name) + '</span></span>' +
            '<span class="browse-date">' + (e.isDir ? '' : CMT.fmtClock(e.mtime)) + '</span>' +
            '<span class="browse-size">' + (e.isDir ? '' : CMT.fmtBytes(e.size)) + '</span></div>';
        });
        $rows.innerHTML = html;
      }
      $q.innerHTML = quickHtml();
      $inp.value = b.inputVal;
      $up.disabled = !b.parent || b.loading;
      var n = Object.keys(b.selected).length;
      $open.disabled = n === 0 || b.loading;
      $open.innerHTML = '<span class="nf" aria-hidden="true">' + ICON.folderOpen + '</span>Open' + (n ? ' (' + n + ')' : '');
      $info.textContent = b.loading ? 'Reading folder…'
        : (b.error ? '' : (b.total ? CMT.fmtInt(b.total) + ' item' + (b.total === 1 ? '' : 's') + (b.truncated ? ' (first 3,000 shown)' : '') + ' · click a file to select it, double-click to open' : ''));
      $all.checked = b.showAll;
    }

    function load(dir) {
      b.loading = true; b.error = ''; b.inputVal = dir != null ? dir : b.inputVal; b.selected = {};
      $inp.value = b.inputVal;
      renderList();
      var seq = ++b.reqSeq;
      var url = '/api/list?dir=' + encodeURIComponent(dir || '') + '&all=' + (b.showAll ? '1' : '0');
      fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
        if (seq !== b.reqSeq) return;
        b.loading = false;
        if (j && j.quickDirs) b.quick = j.quickDirs;
        if (!j || !j.ok) {
          b.error = (j && j.error) || 'Cannot list this folder';
          renderList();
          return;
        }
        b.dir = j.dir; b.inputVal = j.dir; b.parent = j.parent || '';
        b.entries = j.entries || []; b.total = j.total || 0; b.truncated = !!j.truncated;
        renderList();
      }).catch(function (err) {
        if (seq !== b.reqSeq) return;
        b.loading = false;
        // A network failure here almost always means the local server stopped (or was never started).
        b.error = 'Cannot reach the local server at 127.0.0.1 (' + ((err && err.message) || err) + '). ' +
          'Restart CMTrace Turbo, then click Retry.';
        renderList();
      });
    }

    function openSelected(paths) {
      if (!paths.length) return;
      var merge = paths.length > 1 && $merge.checked;
      closeModal();
      openServerPaths(paths, { merge: merge });
    }

    $q.addEventListener('click', function (ev) {
      var chip = ev.target.closest('[data-quick]');
      if (chip && !chip.disabled) load(chip.dataset.quick);
    });
    $rows.addEventListener('click', function (ev) {
      if (ev.target.closest('[data-browse-retry]')) load(b.dir || b.inputVal || '');
    });
    $up.addEventListener('click', function () { if (b.parent) load(b.parent); });
    $inp.addEventListener('input', function () { b.inputVal = $inp.value; });
    $inp.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); load($inp.value.trim()); }
    });
    $('#browseGo', dialog).addEventListener('click', function () { load($inp.value.trim()); });
    $all.addEventListener('change', function () { b.showAll = $all.checked; load(b.dir); });
    $rows.addEventListener('click', function (ev) {
      var row = ev.target.closest('.browse-row');
      if (!row) return;
      var e = b.entries[parseInt(row.dataset.idx, 10)];
      if (!e) return;
      if (e.isDir) { load(e.path); return; }
      if (b.selected[e.path]) delete b.selected[e.path]; else b.selected[e.path] = true;
      renderList();
    });
    $rows.addEventListener('dblclick', function (ev) {
      var row = ev.target.closest('.browse-row');
      if (!row) return;
      var e = b.entries[parseInt(row.dataset.idx, 10)];
      if (!e) return;
      if (e.isDir) { load(e.path); return; }
      openSelected([e.path]);
    });
    $open.addEventListener('click', function () { openSelected(Object.keys(b.selected)); });

    load(b.dir);
  }

  /* ==========================================================================
     Dialog: advanced filter
     ========================================================================== */
  var FILTER_FIELDS = [
    ['text', 'Log text'], ['any', 'Any field'], ['component', 'Component'], ['thread', 'Thread'],
    ['severity', 'Severity'], ['source', 'Source'], ['file', 'File'], ['datetime', 'Date/Time']
  ];
  var FILTER_OPS = [
    ['contains', 'contains'], ['ncontains', 'does not contain'], ['equals', 'equals'], ['nequals', 'not equals'],
    ['startswith', 'starts with'], ['regex', 'matches regex'], ['gt', 'greater than'], ['lt', 'less than']
  ];

  function optionsHtml(list, val) {
    return list.map(function (o) {
      return '<option value="' + esc(o[0]) + '"' + (o[0] === val ? ' selected' : '') + '>' + esc(o[1]) + '</option>';
    }).join('');
  }

  function dialogFilter() {
    var tab0 = store.activeTab();
    if (!requireTab(tab0)) return;
    var tabId = tab0.id;
    var model = {
      join: tab0.filter.join === 'or' ? 'or' : 'and',
      rules: (tab0.filter.rules || []).map(function (r) {
        return { field: r.field || 'text', op: r.op || 'contains', value: r.value == null ? '' : String(r.value), caseSensitive: !!r.caseSensitive };
      })
    };
    if (!model.rules.length) model.rules.push({ field: 'text', op: 'contains', value: '', caseSensitive: false });

    var body = '<p class="dlg-sub">Show only entries that match the rules below. Rules without a value are ignored. Severity values are <code>info</code>, <code>warn</code> or <code>error</code>. For Date/Time use a value like <code>2026-12-19 14:30</code> with <b>greater than</b> / <b>less than</b>. Severity chips in the toolbar combine with these rules.</p>' +
      '<div class="rule-head"><span>Field</span><span>Condition</span><span>Value</span><span></span></div>' +
      '<div id="ruleRows"></div>' +
      '<div class="row-inline"><button class="btn" type="button" id="ruleAdd"><span class="nf" aria-hidden="true">&#xf067;</span>Add rule</button><span class="grow"></span>' +
      '<div class="rules-join"><span>Match</span><select class="select" id="ruleJoin" aria-label="Combine rules"><option value="and">all rules (AND)</option><option value="or">any rule (OR)</option></select></div></div>';
    var foot = '<span class="foot-note" id="ruleStatus"></span>' +
      '<button class="btn ghost" type="button" id="ruleClear"><span class="nf" aria-hidden="true">&#xf0e2;</span>Clear all filters</button>' +
      '<button class="btn ghost" type="button" data-dlg-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="ruleApply"><span class="nf" aria-hidden="true">' + ICON.check + '</span>Apply filter</button>';
    openModal('filter', frame('Advanced filter', ICON.filter, body, foot), { focus: '#ruleRows .rule-val' });

    var $rows = $('#ruleRows', dialog), $join = $('#ruleJoin', dialog), $status = $('#ruleStatus', dialog);
    $join.value = model.join;

    function updateStatus() {
      var n = model.rules.filter(function (r) { return String(r.value).trim() !== ''; }).length;
      $status.textContent = n ? n + ' rule' + (n > 1 ? 's' : '') + ' with a value · ' + (model.join === 'or' ? 'any may match' : 'all must match') : 'No rules with values yet';
    }

    function renderRules(focusIdx) {
      var html = '';
      model.rules.forEach(function (r, i) {
        html += '<div class="rule-row" data-idx="' + i + '">' +
          '<select class="select rule-field" data-k="field" aria-label="Field">' + optionsHtml(FILTER_FIELDS, r.field) + '</select>' +
          '<select class="select rule-op" data-k="op" aria-label="Condition">' + optionsHtml(FILTER_OPS, r.op) + '</select>' +
          '<input class="input rule-val" data-k="value" type="text" spellcheck="false" placeholder="Value…" aria-label="Value" value="' + esc(r.value) + '">' +
          '<button class="rule-remove" type="button" data-remove="' + i + '" title="Remove rule" aria-label="Remove rule"><span class="nf" aria-hidden="true">' + ICON.close + '</span></button>' +
          '</div>';
      });
      $rows.innerHTML = html || '<div class="rules-empty">No rules — the dialog still lets you clear the severity chips.</div>';
      updateStatus();
      if (focusIdx != null) {
        var inp = $rows.querySelector('.rule-row[data-idx="' + focusIdx + '"] .rule-val');
        if (inp) inp.focus();
      }
    }

    function onEdit(ev) {
      var row = ev.target.closest('.rule-row');
      if (!row) return;
      var r = model.rules[parseInt(row.dataset.idx, 10)];
      var k = ev.target.dataset ? ev.target.dataset.k : '';
      if (!r || !k) return;
      r[k] = ev.target.value;
      updateStatus();
    }

    function apply() {
      var tab = store.getTab(tabId);
      if (!tab) { closeModal(); return; }
      var rules = model.rules.filter(function (r) { return String(r.value).trim() !== ''; }).map(function (r) {
        return { field: r.field, op: r.op, value: r.value, caseSensitive: !!r.caseSensitive, enabled: true };
      });
      closeModal();
      store.setFilter(tab, { join: model.join, rules: rules });
      CMT.toast(rules.length ? 'Filter applied — ' + rules.length + ' rule' + (rules.length > 1 ? 's' : '') + ' active' : 'Filter rules cleared', 'info', 1700);
    }

    $rows.addEventListener('input', onEdit);
    $rows.addEventListener('change', onEdit);
    $rows.addEventListener('click', function (ev) {
      var rm = ev.target.closest('[data-remove]');
      if (!rm) return;
      model.rules.splice(parseInt(rm.dataset.remove, 10), 1);
      if (!model.rules.length) model.rules.push({ field: 'text', op: 'contains', value: '', caseSensitive: false });
      renderRules();
    });
    $rows.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.classList.contains('rule-val')) { ev.preventDefault(); apply(); }
    });
    $join.addEventListener('change', function () { model.join = $join.value === 'or' ? 'or' : 'and'; updateStatus(); });
    $('#ruleAdd', dialog).addEventListener('click', function () {
      model.rules.push({ field: 'text', op: 'contains', value: '', caseSensitive: false });
      renderRules(model.rules.length - 1);
    });
    $('#ruleApply', dialog).addEventListener('click', apply);
    $('#ruleClear', dialog).addEventListener('click', function () {
      var tab = store.getTab(tabId);
      closeModal();
      if (tab) { store.clearFilters(tab); CMT.toast('All filters and severity chips cleared', 'info', 1600); }
    });

    renderRules();
  }

  /* ==========================================================================
     Dialog: highlight
     ========================================================================== */
  function dialogHighlight() {
    var tab = store.activeTab();
    if (!requireTab(tab)) return;
    var tabId = tab.id;
    var body = '<div><label class="field-label" for="hlInput">Highlight terms</label>' +
      '<input id="hlInput" class="input" type="text" spellcheck="false" autocomplete="off" placeholder="e.g. 0x87D00324, detection, msiexec, 7420" value="' + esc(tab.highlight.text || '') + '"></div>' +
      '<p class="dlg-sub">Separate several terms with commas. Plain terms are highlighted inside messages. A number (<code>7420</code>) or hex value (<code>0x1CFC</code>) highlights every row whose thread ID matches — just like CMTrace\'s Highlight box, which turns numeric entries into a thread highlight.</p>' +
      checkHtml('hlCase', tab.highlight.caseSensitive, 'Match case') +
      '<p class="dlg-sub">Find matches are shown with the “find” colour; highlight terms use the highlight colour. Both can be active at once.</p>';
    var foot = '<span class="foot-note">Highlights apply to this tab only</span>' +
      '<button class="btn ghost" type="button" id="hlClear">Clear</button>' +
      '<button class="btn ghost" type="button" data-dlg-close>Cancel</button>' +
      '<button class="btn primary" type="button" id="hlApply"><span class="nf" aria-hidden="true">' + ICON.brush + '</span>Apply highlight</button>';
    openModal('highlight', frame('Highlight', ICON.brush, body, foot), { focus: '#hlInput' });
    var input = $('#hlInput', dialog), cs = $('#hlCase', dialog);
    function apply() {
      var t = store.getTab(tabId);
      var text = input.value.replace(/\s+/g, ' ').trim();
      closeModal();
      if (t) {
        store.setHighlight(t, text, cs.checked);
        CMT.toast(text ? 'Highlight updated: ' + text : 'Highlight cleared', 'info', 1700);
      }
    }
    $('#hlApply', dialog).addEventListener('click', apply);
    $('#hlClear', dialog).addEventListener('click', function () {
      var t = store.getTab(tabId);
      closeModal();
      if (t) store.setHighlight(t, '', false);
    });
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } });
  }

  /* ==========================================================================
     Dialog: error lookup
     ========================================================================== */
  function lookupCard(r) {
    var alt = '<div class="lookup-alt"><div>Hex <b>' + esc(r.hex) + '</b> · Unsigned <b>' + CMT.fmtInt(r.unsigned) + '</b> · Signed <b>' + CMT.fmtInt(r.signed) + '</b></div></div>';
    if (!r.message) {
      return '<div class="lookup-result"><div class="lookup-cat"><span class="nf" aria-hidden="true">' + ICON.info + '</span>Unknown code</div>' +
        '<div class="lookup-msg">No description found for ' + esc(r.hex) + '.</div>' + alt +
        '<div class="lookup-extra"><b>Tips:</b> try the decimal, hex or signed form. The built-in database covers Win32 / MSI codes, common HRESULTs, WinHTTP (12001–12186), WMI (0x800410xx) and Configuration Manager application errors (0x87D0xxxx / 0x87D1xxxx). HRESULTs such as 0x8007xxxx are decoded to their Win32 code automatically.</div></div>';
    }
    return '<div class="lookup-result"><div class="lookup-cat"><span class="nf" aria-hidden="true">' + ICON.bug + '</span>' + esc(r.category) + '</div>' +
      '<div class="lookup-msg">' + esc(r.message) + '</div>' + alt +
      (r.detail ? '<div class="lookup-extra">' + esc(r.detail) + '</div>' : '') + '</div>';
  }

  function dialogLookup(prefill) {
    var tab = store.activeTab();
    var sel = tab ? store.selectedEntries(tab) : [];
    var codes = CMT.extractErrorCodes(sel.map(function (x) { return x.msg; }).join('\n'));
    var examples = ['0x80070005', '0x87D00324', '0x87D00607', '0x80070002', '1603', '0x80041002', '12002', '0x800B0109'];
    var body = '<div class="lookup-row"><input id="lookupInput" class="input" type="text" spellcheck="false" autocomplete="off" aria-label="Error code" placeholder="0x87D00324 · 0x80070005 · 1603 · 12002 · -2016410844" value="' + esc(prefill || '') + '">' +
      '<button class="btn primary" type="button" id="lookupBtn"><span class="nf" aria-hidden="true">' + ICON.search + '</span>Look up</button></div>' +
      '<div id="lookupResult"></div>' +
      (codes.length ? '<div><div class="field-label">Error codes in the selected ' + (sel.length > 1 ? sel.length + ' rows' : 'row') + '</div><div class="pick-chips" id="lookupSelCodes">' +
        codes.map(function (c) { return '<button class="pick-chip" type="button" data-code="' + esc(c.raw) + '"><span class="nf" aria-hidden="true">' + ICON.bug + '</span>' + esc(c.raw) + '</button>'; }).join('') + '</div></div>' : '') +
      '<div><div class="field-label">Try one of these</div><div class="pick-chips" id="lookupExamples">' +
      examples.map(function (c) { return '<button class="pick-chip" type="button" data-code="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>' +
      '<p class="dlg-sub">Runs entirely offline against a built-in database: Win32 / MSI codes, HRESULTs, WinHTTP, WMI and Microsoft Configuration Manager (0x87D0xxxx) application errors. Accepts hex, decimal or signed 32-bit decimal input.</p>';
    var foot = '<span class="foot-note">Results update as you type</span><button class="btn primary" type="button" data-dlg-close>Done</button>';
    openModal('lookup', frame('Error lookup', ICON.bug, body, foot), { focus: '#lookupInput' });
    var input = $('#lookupInput', dialog), res = $('#lookupResult', dialog);

    function run() {
      var raw = input.value.trim();
      if (!raw) {
        res.innerHTML = '<div class="lookup-hint">Type an error code above — the decoded message appears here.</div>';
        return;
      }
      var u = CMT.parseErrorCode(raw);
      if (u === null) {
        res.innerHTML = '<div class="lookup-result"><div class="lookup-cat"><span class="nf" aria-hidden="true">' + ICON.warn + '</span>Not a code</div>' +
          '<div class="lookup-miss">“' + esc(raw) + '” doesn’t look like an error code. Enter a decimal number such as <b>1603</b>, a hex value such as <b>0x87D00324</b>, or a negative signed value such as <b>-2016410844</b>.</div></div>';
        return;
      }
      res.innerHTML = lookupCard(CMT.lookupUnsigned(u));
    }

    input.addEventListener('input', run);
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); run(); } });
    $('#lookupBtn', dialog).addEventListener('click', function () { run(); input.focus(); });
    $$('.pick-chip[data-code]', dialog).forEach(function (chip) {
      chip.addEventListener('click', function () { input.value = chip.dataset.code; run(); input.focus(); input.select(); });
    });
    run();
  }

  /* ==========================================================================
     Dialog: settings
     ========================================================================== */
  function dialogSettings() {
    function themeCard(id, name, desc) {
      var sw = id === 'pascal'
        ? '<div class="theme-swatch" style="background:#0000aa;color:#ffff55;border-color:#00aaaa">' +
          '<div><span style="background:#aaaaaa;color:#000;padding:0 6px">File&nbsp; Edit&nbsp; View&nbsp; Tools&nbsp; Help</span></div>' +
          '<div><span style="color:#00aaaa">┌─</span> <span style="color:#ffffff">[AppEnforce]</span> <span style="color:#ff5555">error 0x87D00324</span></div>' +
          '<div style="color:#00aaaa">status: 68 rows · UTF-8 · LIVE</div></div>'
        : '<div class="theme-swatch" style="background:#252b36;color:#e6e9f0;border-color:#3a4353">' +
          '<div><span style="background:#161a21;color:#ffd75f;padding:0 6px">File&nbsp; Edit&nbsp; View&nbsp; Tools&nbsp; Help</span></div>' +
          '<div><span style="color:#ffd75f">┌─</span> <span style="color:#7fd3ff">[AppEnforce]</span> <span style="color:#ff7b72">error 0x87D00324</span></div>' +
          '<div style="color:#8a94a6">status: 68 rows · UTF-8 · LIVE</div></div>';
      return '<button class="theme-card' + (state.prefs.theme === id ? ' on' : '') + '" type="button" data-theme-pick="' + id + '">' + sw +
        '<span class="theme-card-name">' + esc(name) + '</span><span class="theme-card-desc">' + esc(desc) + '</span></button>';
    }

    var p = state.prefs;
    var fontOpts = [['jetbrains', 'JetBrainsMono Nerd Font (bundled)'], ['symbols', 'Symbols Nerd Font only'], ['cascadia', 'CaskaydiaCove Nerd Font (if installed)'], ['consolas', 'Consolas (system font)'], ['custom', 'Custom font family…']];
    var sizeOpts = [];
    for (var s = 10; s <= 24; s++) sizeOpts.push([String(s), s + ' px']);
    var intOpts = [[250, '250 ms (snappy)'], [500, '500 ms (CMTrace default)'], [1000, '1 second'], [2000, '2 seconds'], [5000, '5 seconds']];
    var colHtml = CMT.COLUMN_DEFS.map(function (c) {
      return '<label class="check small"><input type="checkbox" data-col="' + c.key + '"' + (p.columns[c.key] ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>' + esc(c.label) + '</span></label>';
    }).join('');

    var body = '<div class="settings-wrap">' +
      '<div class="settings-group"><h3>Appearance</h3>' +
      '<div class="theme-cards">' +
      themeCard('pascal', 'Turbo Pascal', 'Classic DOS IDE palette: deep blue field, yellow text, grey menu bar, cyan frames and bright error colours.') +
      themeCard('pascal-modern', 'Turbo Pascal Modern', 'The same DNA in a late-night palette: navy slate, warm gold accents and softer borders.') +
      '</div>' +
      '<div class="setting-row" style="margin-top:12px"><span class="setting-label">Log font</span><span class="setting-ctl">' +
      '<select class="select" id="setFont" aria-label="Log font">' + optionsHtml(fontOpts, p.font) + '</select>' +
      '<input class="input' + (p.font === 'custom' ? '' : ' hidden') + '" id="setFontCustom" type="text" spellcheck="false" placeholder="Installed family, e.g. Fira Code" value="' + esc(p.fontCustom || '') + '" aria-label="Custom font family" style="width:190px"></span></div>' +
      '<div class="setting-row"><span class="setting-label">Log font size</span><span class="setting-ctl"><select class="select" id="setFontSize" aria-label="Log font size">' + optionsHtml(sizeOpts, String(CMT.clamp(Number(p.fontSize) || 14, 10, 24))) + '</select></span></div>' +
      '<div class="font-sample"><span style="color:var(--ts-color)">12-19-2026 14:32:07.123</span> <span style="color:var(--comp-color)">AppEnforce</span> <span style="color:var(--thread-color)">7420</span> <span class="fs-warn">&#xf071; warning</span> <span class="fs-err">&#xf057; error 0x87D00324</span> <span class="fs-ok">&#xf00c; success</span> <span class="nf" style="color:var(--accent)" aria-hidden="true">&#xf120; &#xf188; &#xf0b0; &#xf1fc; &#xf013;</span></div>' +
      '</div>' +
      '<div class="settings-group"><h3>Log view</h3>' +
      '<div class="setting-row"><span class="setting-label">Visible columns</span><span class="setting-ctl"><div class="col-toggles">' + colHtml + '</div></span></div>' +
      '<div class="setting-row"><span class="setting-label">Multiple files</span><span class="setting-ctl">' +
      '<label class="check small"><input type="checkbox" id="setMerge"' + (p.merge ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Merge into one timeline sorted by time</span></label></span></div>' +
      '<div class="setting-row"><span class="setting-label">Live files</span><span class="setting-ctl">' +
      '<label class="check small"><input type="checkbox" id="setIgnore"' + (p.ignoreExisting ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>“Ignore existing lines” ticked by default when opening a path</span></label></span></div>' +
      '<div class="setting-row"><span class="setting-label">Live update interval</span><span class="setting-ctl"><select class="select" id="setInterval" aria-label="Update interval">' + optionsHtml(intOpts, String(Number(p.updateInterval) || 500)) + '</select></span></div>' +
      '<div class="setting-row"><span class="setting-label">Panels &amp; time</span><span class="setting-ctl">' +
      '<label class="check small"><input type="checkbox" id="setInfo"' + (p.showInfo ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Details pane</span></label>' +
      '<label class="check small"><input type="checkbox" id="setTimeline"' + (p.showTimeline ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Severity timeline</span></label>' +
      '<label class="check small"><input type="checkbox" id="setLocal"' + (p.localTime ? ' checked' : '') + '><span class="box"><span class="nf" aria-hidden="true">' + ICON.check + '</span></span><span>Convert timestamps to local time</span></label></span></div>' +
      '</div></div>';
    var foot = '<span class="foot-note">Saved automatically in this browser</span>' +
      '<button class="btn ghost" type="button" id="setReset"><span class="nf" aria-hidden="true">&#xf0e2;</span>Restore defaults</button>' +
      '<button class="btn primary" type="button" data-dlg-close><span class="nf" aria-hidden="true">' + ICON.check + '</span>Done</button>';
    openModal('settings', frame('Settings', '\uf013', body, foot), { wide: true, focus: '#setFont', select: false });

    var $f = $('#setFont', dialog), $fc = $('#setFontCustom', dialog);
    function apply() { store.savePrefsAndNotify(); }
    function refreshThemeCards() {
      $$('.theme-card', dialog).forEach(function (c) { c.classList.toggle('on', c.dataset.themePick === state.prefs.theme); });
      $fc.classList.toggle('hidden', state.prefs.font !== 'custom');
    }
    $$('.theme-card', dialog).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.prefs.theme = btn.dataset.themePick === 'pascal-modern' ? 'pascal-modern' : 'pascal';
        apply();
        refreshThemeCards();
        var nameEl = $('.theme-card.on .theme-card-name', dialog);
        if (nameEl) nameEl.scrollIntoView({ block: 'nearest' });
      });
    });
    $f.addEventListener('change', function () {
      state.prefs.font = $f.value;
      if ($f.value === 'custom') { $fc.classList.remove('hidden'); setTimeout(function () { $fc.focus(); }, 0); }
      else $fc.classList.add('hidden');
      apply();
    });
    $fc.addEventListener('input', function () {
      state.prefs.fontCustom = $fc.value;
      if (state.prefs.font === 'custom') apply();
    });
    $('#setFontSize', dialog).addEventListener('change', function () {
      state.prefs.fontSize = parseInt(this.value, 10) || 14;
      apply();
    });
    $$('.col-toggles input[data-col]', dialog).forEach(function (cb) {
      cb.addEventListener('change', function () {
        state.prefs.columns[cb.dataset.col] = cb.checked;
        apply();
      });
    });
    $('#setMerge', dialog).addEventListener('change', function () { state.prefs.merge = this.checked; apply(); });
    $('#setIgnore', dialog).addEventListener('change', function () { state.prefs.ignoreExisting = this.checked; apply(); });
    $('#setInterval', dialog).addEventListener('change', function () {
      state.prefs.updateInterval = parseInt(this.value, 10) || 500;
      apply();
      store.restartPollTimer();
    });
    $('#setInfo', dialog).addEventListener('change', function () { state.prefs.showInfo = this.checked; apply(); });
    $('#setTimeline', dialog).addEventListener('change', function () { state.prefs.showTimeline = this.checked; apply(); });
    $('#setLocal', dialog).addEventListener('change', function () { state.prefs.localTime = this.checked; apply(); });
    $('#setReset', dialog).addEventListener('click', function () {
      state.prefs = JSON.parse(JSON.stringify(CMT.DEFAULT_PREFS));
      store.savePrefsAndNotify();
      store.restartPollTimer();
      closeModal();
      CMT.toast('Settings restored to defaults', 'ok', 1800);
      dialogSettings();
    });
  }

  /* ==========================================================================
     Dialog: help & about
     ========================================================================== */
  var HELP_ROWS = [
    ['Open files', '<kbd>Ctrl</kbd>+<kbd>O</kbd>'],
    ['Open path / UNC', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd>'],
    ['Find', '<kbd>Ctrl</kbd>+<kbd>F</kbd>'],
    ['Find next / previous', '<kbd>F3</kbd> / <kbd>Shift</kbd>+<kbd>F3</kbd>'],
    ['Advanced filter', '<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>'],
    ['Highlight terms / threads', '<kbd>Ctrl</kbd>+<kbd>H</kbd>'],
    ['Error lookup', '<kbd>Ctrl</kbd>+<kbd>L</kbd>'],
    ['Command palette', '<kbd>Ctrl</kbd>+<kbd>K</kbd>'],
    ['Pause / resume tailing', '<kbd>Ctrl</kbd>+<kbd>P</kbd>'],
    ['Show / hide details pane', '<kbd>Ctrl</kbd>+<kbd>I</kbd>'],
    ['Copy selected rows (TSV)', '<kbd>Ctrl</kbd>+<kbd>C</kbd>'],
    ['Select all visible rows', '<kbd>Ctrl</kbd>+<kbd>A</kbd>'],
    ['Close tab', '<kbd>Ctrl</kbd>+<kbd>W</kbd>'],
    ['Cycle colour palette', '<kbd>Alt</kbd>+<kbd>P</kbd>'],
    ['Move focus', '<kbd>↑</kbd> <kbd>↓</kbd> <kbd>PgUp</kbd> <kbd>PgDn</kbd> <kbd>Home</kbd> <kbd>End</kbd>'],
    ['Extend selection', '<kbd>Shift</kbd> + arrows'],
    ['Deselect / close', '<kbd>Esc</kbd>'],
    ['This help', '<kbd>F1</kbd> or <kbd>?</kbd>']
  ];

  function dialogHelp() {
    var rows = HELP_ROWS.map(function (r) { return '<div class="help-row"><span>' + esc(r[0]) + '</span><span>' + r[1] + '</span></div>'; }).join('');
    var tips = [
      ['&#xf245;', 'Click a row to select it, <kbd>Ctrl</kbd>+click to toggle, <kbd>Shift</kbd>+click to select a range. The details pane shows the full message and decoded error codes.'],
      ['&#xf080;', 'The severity timeline under the toolbar mirrors the current view. Click or drag on it to jump; warnings are yellow, errors red.'],
      ['&#xf103;', 'Live tabs follow new lines while you are at the bottom. Scroll up to stop following — a pill appears when new lines arrive, click it to jump back.'],
      ['&#xf0c5;', 'Drag and drop log files onto the window to open them. Multiple files are merged into one time-sorted timeline (toggle in Settings).'],
      ['&#xf188;', 'Click an error-code chip in the details pane to decode it, or press <kbd>Ctrl</kbd>+<kbd>L</kbd> and paste any Win32, HRESULT, WinHTTP, WMI or ConfigMgr code.'],
      ['&#xf0c1;', 'Served by the bundled local server you can open logs by path (including UNC paths), browse CCM / Intune log folders and tail files that are still being written.']
    ].map(function (t) { return '<div class="help-row" style="justify-content:flex-start;align-items:flex-start"><span class="nf" style="color:var(--frame-bright);font-size:13px;margin-top:2px" aria-hidden="true">' + t[0] + '</span><span style="flex:1">' + t[1] + '</span></div>'; }).join('');
    var body = '<div class="help-grid">' + rows + '</div>' +
      '<div><div class="field-label" style="margin-bottom:4px">Mouse &amp; workflow tips</div>' + tips + '</div>';
    openModal('help', frame('Keyboard shortcuts & tips', '\uf11c', body, '<span class="foot-note">Shortcuts work whenever no dialog is open</span><button class="btn primary" type="button" data-dlg-close>Done</button>'), { wide: true });
  }

  function dialogAbout() {
    var body = '<div class="about">' +
      '<p><b>CMTrace Turbo</b> 1.0.0 — a clean-room, browser-based log viewer for Microsoft Configuration Manager (CCM), Intune and plain text logs. It is a loving tribute to the classic CMTrace workflow: open, tail, merge, filter, find, highlight and decode errors.</p>' +
      '<p class="about-credit">Created by <b>JustJ</b>.</p>' +
      '<h4>Clean-room notice</h4>' +
      '<p>CMTrace is a proprietary tool distributed with the Microsoft Configuration Manager toolkit. CMTrace Turbo shares no code with it, is not a redistribution of it, and is not affiliated with or endorsed by Microsoft. “CMTrace” is referenced only to describe the format and workflow being emulated.</p>' +
      '<h4>Log formats</h4>' +
      '<p>CCM format (<code>&lt;![LOG[…]<span></span>LOG]!&gt;</code> with time/date/component/type/thread/file attributes and multi-line messages), the legacy <code>$$&lt;Component&gt;&lt;date time&gt;&lt;thread=…&gt;</code> format, and plain text logs with keyword-based warning/error detection.</p>' +
      '<h4>Fonts</h4>' +
      '<p>Bundled: <b>JetBrainsMono Nerd Font</b> (Regular &amp; Bold) and <b>Symbols Nerd Font</b>, both under the SIL Open Font License 1.1. Nerd Fonts patched fonts are created by the Nerd Fonts project; JetBrains Mono is by JetBrains.</p>' +
      '<h4>Error lookup database</h4>' +
      '<p>Built at packaging time from the local Windows message tables (Win32, <code>winhttp.dll</code>, WMI) plus a curated list of HRESULT and Configuration Manager application error codes from Microsoft Learn documentation. The lookup works entirely offline.</p>' +
      '<h4>Palette</h4>' +
      '<p>“Turbo Pascal” borrows the unmistakable look of Borland’s classic DOS IDE: blue field, yellow text, grey menu strips and cyan window frames. “Turbo Pascal Modern” reinterprets it as a late-night navy slate with gold accents.</p>' +
      '<h4>Tech</h4>' +
      '<p>Plain HTML, CSS and JavaScript - no frameworks, no build step. The desktop build embeds a tiny zero-dependency Rust server that adds path/UNC opening, folder browsing and live tailing. Preferences, filters and recents stay on your machine, and the window remembers its position and size.</p>' +
      '</div>';
    openModal('about', frame('About CMTrace Turbo', ICON.terminal, body, '<button class="btn primary" type="button" data-dlg-close>Done</button>'), { wide: true });
  }

  /* ==========================================================================
     Command palette
     ========================================================================== */
  function paletteCommands() {
    var cmds = [];
    Object.keys(ACTIONS).forEach(function (id) {
      var a = ACTIONS[id];
      if (a.palette === false) return;
      cmds.push({ group: a.group, label: a.label, icon: a.icon, key: a.key || '', run: function () { runAction(id); } });
    });
    state.tabs.forEach(function (t) {
      if (t.id === state.activeId) return;
      cmds.push({ group: 'Switch to tab', label: t.title, icon: '\uf15b', key: t.loaded ? CMT.fmtInt(t.entries.length) + ' rows' : '', run: function () { store.setActiveTab(t.id); } });
    });
    cmds.push({ group: 'Palette', label: 'Turbo Pascal (classic blue & yellow)', icon: '\uf043', key: '', run: function () { setTheme('pascal'); } });
    cmds.push({ group: 'Palette', label: 'Turbo Pascal Modern (navy & gold)', icon: '\uf043', key: '', run: function () { setTheme('pascal-modern'); } });
    (state.recents || []).slice(0, 6).forEach(function (r) {
      cmds.push({ group: 'Recent files', label: r.path, icon: '\uf1da', key: '', run: function () { openRecent(r.path); } });
    });
    return cmds;
  }

  function dialogPalette() {
    var all = paletteCommands();
    var filtered = all, sel = 0;
    var html = '<div class="cmd-input-wrap"><span class="nf" aria-hidden="true">' + ICON.search + '</span>' +
      '<input class="input cmd-input" id="cmdInput" type="text" placeholder="Type a command to run…" autocomplete="off" spellcheck="false" aria-label="Command palette" role="combobox" aria-expanded="true" aria-controls="cmdList">' +
      '<kbd>Esc</kbd></div>' +
      '<div class="cmd-list" id="cmdList" role="listbox" aria-label="Commands"></div>' +
      '<div class="cmd-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span><span>Commands · tabs · palettes · recent files</span></div>';
    openModal('palette', html, { cmd: true, focus: '#cmdInput', select: false });
    var input = $('#cmdInput', dialog), list = $('#cmdList', dialog);

    function renderList() {
      var q = input.value.trim();
      var scored = all.map(function (c, i) {
        if (!q) return { c: c, score: 0, i: i };
        var s1 = CMT.fuzzyScore(q, c.label);
        var s2 = CMT.fuzzyScore(q, c.group + ' ' + c.label);
        return { c: c, score: Math.max(s1, s2 - 4), i: i };
      }).filter(function (x) { return x.score >= 0; });
      if (q) scored.sort(function (a, b) { return (b.score - a.score) || (a.i - b.i); });
      filtered = scored.map(function (x) { return x.c; });
      if (sel >= filtered.length) sel = Math.max(0, filtered.length - 1);
      if (!filtered.length) {
        list.innerHTML = '<div class="cmd-empty">No matching commands.<br>Try “filter”, “theme”, “lookup”, “demo”, “export” or a file name.</div>';
        return;
      }
      var out = '', lastGroup = null;
      filtered.forEach(function (c, i) {
        if (c.group !== lastGroup) { out += '<div class="cmd-group">' + esc(c.group) + '</div>'; lastGroup = c.group; }
        out += '<button class="cmd-item' + (i === sel ? ' sel' : '') + '" type="button" role="option" aria-selected="' + (i === sel ? 'true' : 'false') + '" data-idx="' + i + '">' +
          '<span class="nf" aria-hidden="true">' + c.icon + '</span><span class="cmd-label">' + esc(c.label) + '</span>' +
          (c.key ? '<span class="cmd-key">' + esc(c.key) + '</span>' : '') + '</button>';
      });
      list.innerHTML = out;
      var selEl = list.querySelector('.cmd-item.sel');
      if (selEl && selEl.scrollIntoView) { try { selEl.scrollIntoView({ block: 'nearest' }); } catch (e) { /* ignore */ } }
    }

    function execute(i) {
      var c = filtered[i];
      if (!c) return;
      closeModal();
      setTimeout(function () {
        try { c.run(); } catch (e) { console.error('palette command failed', e); CMT.toast('Command failed: ' + ((e && e.message) || e), 'error'); }
      }, 0);
    }

    input.addEventListener('input', function () { sel = 0; renderList(); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); if (filtered.length) { sel = (sel + 1) % filtered.length; renderList(); } }
      else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (filtered.length) { sel = (sel - 1 + filtered.length) % filtered.length; renderList(); } }
      else if (ev.key === 'Enter') { ev.preventDefault(); execute(sel); }
      else if (ev.key === 'Escape') { ev.preventDefault(); closeModal(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); }
    });
    list.addEventListener('mousemove', function (ev) {
      var item = ev.target.closest('.cmd-item');
      if (!item) return;
      var idx = parseInt(item.dataset.idx, 10);
      if (idx === sel) return;
      sel = idx;
      $$('.cmd-item', list).forEach(function (x) { x.classList.toggle('sel', parseInt(x.dataset.idx, 10) === sel); });
    });
    list.addEventListener('click', function (ev) {
      var item = ev.target.closest('.cmd-item');
      if (item) execute(parseInt(item.dataset.idx, 10));
    });
    renderList();
  }

  /* ==========================================================================
     Actions (drive toolbar, menus, shortcuts and the command palette)
     ========================================================================== */
  var ACTIONS = {
    /* ----- File ----- */
    'open-files': {
      label: 'Open files…', group: 'File', icon: ICON.folderOpen, key: 'Ctrl+O',
      run: function () {
        CMT.pickFileHandles().then(function (handles) {
          if (handles === null) {
            filePicker.value = '';
            filePicker.click();
            return;
          }
          if (!handles.length) return;
          openHandles(handles, { merge: !!state.prefs.merge });
        });
      }
    },
    'open-path': { label: 'Open path or UNC path…', group: 'File', icon: ICON.link, key: 'Ctrl+Shift+O', run: function () { dialogOpenPath(''); } },
    'browse': { label: 'Browse log folders…', group: 'File', icon: ICON.sitemap, key: '', run: function () { openBrowse(''); } },
    'open-demo': { label: 'Open bundled demo logs (merged)', group: 'File', icon: '\uf0e7', key: '', run: openDemo },
    'live-demo': { label: 'Start live tail demo (AppEnforce)', group: 'File', icon: ICON.terminal, key: '', run: startLiveDemo },
    'open-recent': { label: 'Open recent file', group: 'File', icon: '\uf1da', key: '', palette: false, run: function (d) { openRecent(d.path); } },
    'close-tab': {
      label: 'Close current tab', group: 'File', icon: ICON.close, key: 'Ctrl+W',
      run: function () {
        if (state.activeId == null) { CMT.toast('No tab is open', 'info', 1400); return; }
        store.closeTab(state.activeId);
      }
    },
    'export-visible': {
      label: 'Export visible rows to TSV…', group: 'File', icon: '\uf019', key: '',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        if (!tab.filtered.length) { CMT.toast('Nothing to export — the current view is empty', 'info'); return; }
        var base = String(tab.title || 'log').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, ' ').trim() || 'log';
        var name = base + (tab.filtered.length !== tab.entries.length ? '.filtered' : '') + '.tsv';
        CMT.download(name, store.exportTextForEntries(tab.filtered), 'text/tab-separated-values;charset=utf-8');
        CMT.toast('Exported ' + CMT.fmtInt(tab.filtered.length) + ' rows to ' + name, 'ok');
      }
    },
    'copy-selected': {
      label: 'Copy selected rows', group: 'Edit', icon: '\uf0c5', key: 'Ctrl+C',
      run: function () {
        var tab = store.activeTab();
        if (!tab) return;
        var sel = store.selectedEntries(tab);
        if (!sel.length) { CMT.toast('Select one or more rows first', 'info', 1600); return; }
        CMT.copyText(store.copyTextForEntries(sel)).then(function (ok) {
          CMT.toast(ok ? 'Copied ' + CMT.fmtInt(sel.length) + ' row' + (sel.length > 1 ? 's' : '') + ' to the clipboard (tab-separated)' : 'The browser blocked clipboard access', ok ? 'ok' : 'error');
        });
      }
    },

    /* ----- Edit ----- */
    'find': {
      label: 'Find in log…', group: 'Edit', icon: ICON.search, key: 'Ctrl+F',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab, 'Open a log to search it')) return;
        tab.find.open = true;
        view.scheduleRender(true);
        setTimeout(function () {
          var inp = $('#findInput');
          if (inp) { inp.focus(); inp.select(); }
        }, 40);
      }
    },
    'find-next': {
      label: 'Find next match', group: 'Edit', icon: '\uf078', key: 'F3',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        if (!tab.find.open) { ACTIONS.find.run(); return; }
        view.jumpToMatch(tab, 1);
      }
    },
    'find-prev': {
      label: 'Find previous match', group: 'Edit', icon: '\uf077', key: 'Shift+F3',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        if (!tab.find.open) { ACTIONS.find.run(); return; }
        view.jumpToMatch(tab, -1);
      }
    },
    'filter': { label: 'Advanced filter…', group: 'Edit', icon: ICON.filter, key: 'Ctrl+Shift+F', run: dialogFilter },
    'highlight': { label: 'Highlight terms…', group: 'Edit', icon: ICON.brush, key: 'Ctrl+H', run: dialogHighlight },
    'clear-filters': {
      label: 'Clear all filters', group: 'Edit', icon: '\uf0e2', key: '',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        store.clearFilters(tab);
        CMT.toast('All filters and severity chips cleared', 'info', 1600);
      }
    },
    'select-all': {
      label: 'Select all visible rows', group: 'Edit', icon: '\uf0cb', key: 'Ctrl+A',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        var n = tab.filtered.length;
        if (!n) return;
        tab.selected = {};
        for (var i = 0; i < n; i++) tab.selected[tab.filtered[i].id] = true;
        tab.selectedCount = n;
        tab.anchorIdx = 0;
        if (tab.focusIdx < 0) tab.focusIdx = 0;
        view.scheduleRender(true);
        CMT.toast('Selected all ' + CMT.fmtInt(n) + ' visible rows', 'info', 1500);
      }
    },
    'deselect': {
      label: 'Deselect', group: 'Edit', icon: '\uf05c', key: 'Esc', palette: false,
      run: function () {
        var tab = store.activeTab();
        if (!tab) return;
        tab.selected = {}; tab.selectedCount = 0; tab.anchorIdx = -1; tab.focusIdx = -1;
        view.scheduleRender(true);
      }
    },

    /* ----- View ----- */
    'toggle-info': {
      label: 'Toggle details pane', group: 'View', icon: ICON.info, key: 'Ctrl+I',
      run: function () { state.prefs.showInfo = !state.prefs.showInfo; store.savePrefsAndNotify(); }
    },
    'toggle-timeline': {
      label: 'Toggle severity timeline', group: 'View', icon: '\uf080', key: '',
      run: function () { state.prefs.showTimeline = !state.prefs.showTimeline; store.savePrefsAndNotify(); }
    },
    'cycle-theme': {
      label: 'Cycle colour palette', group: 'View', icon: ICON.brush, key: 'Alt+P',
      run: function () { setTheme(state.prefs.theme === 'pascal' ? 'pascal-modern' : 'pascal'); }
    },
    'font-bigger': {
      label: 'Increase log font size', group: 'View', icon: '\uf067', key: '',
      run: function () {
        state.prefs.fontSize = CMT.clamp((Number(state.prefs.fontSize) || 14) + 1, 10, 26);
        store.savePrefsAndNotify();
        CMT.toast('Log font size: ' + state.prefs.fontSize + ' px', 'info', 1300);
      }
    },
    'font-smaller': {
      label: 'Decrease log font size', group: 'View', icon: '\uf068', key: '',
      run: function () {
        state.prefs.fontSize = CMT.clamp((Number(state.prefs.fontSize) || 14) - 1, 10, 26);
        store.savePrefsAndNotify();
        CMT.toast('Log font size: ' + state.prefs.fontSize + ' px', 'info', 1300);
      }
    },
    'reset-font': {
      label: 'Reset font to JetBrainsMono 14 px', group: 'View', icon: '\uf0e2', key: '',
      run: function () {
        state.prefs.font = 'jetbrains'; state.prefs.fontSize = 14; state.prefs.fontCustom = '';
        store.savePrefsAndNotify();
        CMT.toast('Font reset to JetBrainsMono Nerd Font 14 px', 'info', 1500);
      }
    },
    'toggle-pause': {
      label: 'Pause / resume tailing', group: 'View', icon: ICON.pause, key: 'Ctrl+P',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        if (!store.hasLiveSources(tab)) { CMT.toast('Pause applies to live files only — this tab is a static snapshot', 'info', 2300); return; }
        store.setPaused(tab, !tab.paused);
        CMT.toast(tab.paused ? 'Tailing paused — new lines are read when you resume' : 'Tailing resumed — catching up…', 'info', 1600);
      }
    },
    'toggle-follow': {
      label: 'Follow new lines (jump to latest)', group: 'View', icon: ICON.follow, key: '',
      run: function () {
        var tab = store.activeTab();
        if (!requireTab(tab)) return;
        if (tab.autoScroll) {
          tab.autoScroll = false;
          tab.focusIdx = -1;
          view.updateTailUi(tab);
          CMT.toast('Stopped following — click Follow (or scroll to the bottom) to resume', 'info', 2200);
        } else {
          view.scrollToBottom(tab);
        }
      }
    },

    /* ----- Tools ----- */
    'lookup': {
      label: 'Error lookup…', group: 'Tools', icon: ICON.bug, key: 'Ctrl+L',
      run: function () {
        var tab = store.activeTab();
        var prefill = '';
        if (tab) {
          var sel = store.selectedEntries(tab);
          if (sel.length) {
            var codes = CMT.extractErrorCodes(sel.map(function (x) { return x.msg; }).join('\n'));
            if (codes.length) prefill = codes[0].raw;
          }
        }
        dialogLookup(prefill);
      }
    },
    'palette': { label: 'Command palette…', group: 'Tools', icon: '\uf11c', key: 'Ctrl+K', run: dialogPalette },
    'settings': { label: 'Settings…', group: 'Tools', icon: '\uf013', key: '', run: dialogSettings },
    'lookup-code': { label: 'Look up error code', group: 'Tools', icon: ICON.bug, key: '', palette: false, run: function (d) { dialogLookup(d.code || ''); } },

    /* ----- Help ----- */
    'help': { label: 'Keyboard shortcuts & tips', group: 'Help', icon: '\uf128', key: 'F1', run: dialogHelp },
    'about': { label: 'About CMTrace Turbo', group: 'Help', icon: ICON.terminal, key: '', run: dialogAbout },
    'retry-tab': {
      label: 'Retry loading tab', group: 'File', icon: '\uf021', key: '', palette: false,
      run: function () {
        var tab = store.activeTab();
        if (!tab) return;
        tab.sources.forEach(function (s) {
          var reader = s.reader;
          s.reader = reader;
          s.loaded = false; s.error = null; s.entryCount = 0; s.errorCount = 0; s.warnCount = 0;
          s.parser = null; s.decoder = null; s.offset = 0; s.size = 0; s.startOffset = 0; s.truncated = false; s.rolledOver = 0;
        });
        tab.entries = []; tab.selected = {}; tab.selectedCount = 0; tab.anchorIdx = -1; tab.focusIdx = -1;
        tab.totalCounts = { info: 0, warn: 0, error: 0, total: 0 };
        tab.filterDirty = true; tab.findDirty = true; tab.hlDirty = true;
        store.loadTab(tab);
      }
    }
  };

  function runAction(id, data) {
    var a = ACTIONS[id];
    if (!a) { console.warn('Unknown action:', id); return; }
    try { a.run(data || {}); }
    catch (e) { console.error('Action failed [' + id + ']', e); CMT.toast('Something went wrong: ' + ((e && e.message) || e), 'error'); }
  }

  /* ==========================================================================
     Menus
     ========================================================================== */
  var MENU_DEFS = [
    { id: 'file', label: 'File', hot: 'F', items: ['open-files', 'open-path', 'browse', '-', 'open-demo', 'live-demo', '-', 'export-visible', 'copy-selected', '-', 'close-tab', '-', 'settings'] },
    { id: 'edit', label: 'Edit', hot: 'E', items: ['find', 'find-next', 'find-prev', '-', 'filter', 'highlight', 'clear-filters', '-', 'select-all', 'deselect'] },
    { id: 'view', label: 'View', hot: 'V', items: ['toggle-info', 'toggle-timeline', '-', 'cycle-theme', '-', 'font-bigger', 'font-smaller', 'reset-font', '-', 'toggle-pause', 'toggle-follow'] },
    { id: 'tools', label: 'Tools', hot: 'T', items: ['lookup', 'palette', '-', 'live-demo', '-', 'settings'] },
    { id: 'help', label: 'Help', hot: 'H', items: ['help', 'about'] }
  ];

  function renderMenus() {
    var html = '';
    MENU_DEFS.forEach(function (m) {
      html += '<div class="menu" data-menu="' + m.id + '">' +
        '<button class="menu-title" type="button" aria-haspopup="true" aria-expanded="false"><span class="hot">' + esc(m.hot) + '</span>' + esc(m.label.slice(1)) + '</button>' +
        '<div class="menu-drop" role="menu">';
      m.items.forEach(function (id) {
        if (id === '-') { html += '<div class="mi-sep" role="separator"></div>'; return; }
        var a = ACTIONS[id];
        if (!a) return;
        html += '<button class="mi" type="button" role="menuitem" data-action="' + id + '">' +
          '<span class="mi-icon nf" aria-hidden="true">' + a.icon + '</span><span class="mi-label">' + esc(a.label) + '</span>' +
          (a.key ? '<span class="mi-key">' + esc(a.key) + '</span>' : '') + '</button>';
      });
      html += '</div></div>';
    });
    elMenus.innerHTML = html;
  }

  function closeMenus() {
    $$('.menu.open', elMenus).forEach(function (m) {
      m.classList.remove('open');
      var t = m.querySelector('.menu-title');
      if (t) t.setAttribute('aria-expanded', 'false');
    });
  }

  function toggleMenu(menuEl, forceOpen) {
    var wasOpen = menuEl.classList.contains('open');
    closeMenus();
    if (!wasOpen || forceOpen) {
      menuEl.classList.add('open');
      var t = menuEl.querySelector('.menu-title');
      if (t) t.setAttribute('aria-expanded', 'true');
    }
  }

  /* ==========================================================================
     Find bar wiring
     ========================================================================== */
  function findChanged(tab) {
    if (!tab) return;
    tab.findDirty = true;
    store.ensureComputed(tab);
    if (tab.find.query && !tab.find.error && tab.find.matches.length) {
      tab.find.idx = -1;
      tab.autoScroll = false;
      view.jumpToMatch(tab, 0, true);
    } else {
      view.renderFindBar(tab);
    }
    view.scheduleRender(true);
  }

  function closeFind() {
    var tab = store.activeTab();
    if (!tab) return;
    tab.find.open = false;
    view.scheduleRender(true);
    focusLog();
  }

  function wireFindBar() {
    findInput.addEventListener('input', function () {
      var tab = store.activeTab();
      if (!tab) return;
      tab.find.query = findInput.value;
      findChanged(tab);
    });
    findInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        var tab = store.activeTab();
        if (!tab) return;
        if (!tab.find.query) return;
        store.ensureComputed(tab);
        view.jumpToMatch(tab, ev.shiftKey ? -1 : 1);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        closeFind();
      }
    });
    $('#findCase').addEventListener('click', function () {
      var tab = store.activeTab();
      if (!tab) return;
      tab.find.caseSensitive = !tab.find.caseSensitive;
      findChanged(tab);
      findInput.focus();
    });
    $('#findRegex').addEventListener('click', function () {
      var tab = store.activeTab();
      if (!tab) return;
      tab.find.regex = !tab.find.regex;
      findChanged(tab);
      findInput.focus();
    });
    $('#findNext').addEventListener('click', function () { var t = store.activeTab(); if (t) view.jumpToMatch(t, 1); });
    $('#findPrev').addEventListener('click', function () { var t = store.activeTab(); if (t) view.jumpToMatch(t, -1); });
    $('#findClose').addEventListener('click', closeFind);
  }

  /* ==========================================================================
     Global events
     ========================================================================== */
  function wireGlobal() {
    /* Clicks: menus, menu items and anything with data-action */
    document.addEventListener('click', function (ev) {
      var title = ev.target.closest ? ev.target.closest('.menu-title') : null;
      if (title) { toggleMenu(title.parentNode); return; }
      var mi = ev.target.closest ? ev.target.closest('.mi') : null;
      if (mi) {
        closeMenus();
        if (mi.classList.contains('disabled')) return;
        runAction(mi.dataset.action, mi.dataset);
        return;
      }
      if (!ev.target.closest || !ev.target.closest('.menu')) closeMenus();
      var actEl = ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (actEl) {
        if (actEl.disabled) return;
        runAction(actEl.dataset.action, actEl.dataset);
      }
    });

    /* Hovering another top-level menu while one is open switches to it */
    elMenus.addEventListener('mouseover', function (ev) {
      var m = ev.target.closest ? ev.target.closest('.menu') : null;
      if (!m) return;
      if (elMenus.querySelector('.menu.open') && !m.classList.contains('open')) {
        closeMenus();
        m.classList.add('open');
        var t = m.querySelector('.menu-title');
        if (t) t.setAttribute('aria-expanded', 'true');
      }
    });

    /* Modal backdrop & close buttons */
    modalRoot.addEventListener('mousedown', function (ev) {
      if (ev.target === modalRoot) closeModal();
    });
    modalRoot.addEventListener('click', function (ev) {
      var x = ev.target.closest ? ev.target.closest('[data-dlg-close]') : null;
      if (x) { ev.preventDefault(); closeModal(); }
    });

    /* File picker fallback */
    filePicker.addEventListener('change', function () {
      var files = Array.prototype.slice.call(filePicker.files || []);
      filePicker.value = '';
      openFiles(files, { merge: !!state.prefs.merge });
    });

    /* Find bar */
    wireFindBar();

    /* Drag and drop */
    var dragDepth = 0;
    function hasFiles(ev) {
      var dt = ev.dataTransfer;
      if (!dt) return false;
      var types = dt.types || [];
      for (var i = 0; i < types.length; i++) if (types[i] === 'Files') return true;
      return false;
    }
    window.addEventListener('dragenter', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth += 1;
      dropOverlay.classList.remove('hidden');
    });
    window.addEventListener('dragover', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      try { ev.dataTransfer.dropEffect = 'copy'; } catch (e) { /* ignore */ }
    });
    window.addEventListener('dragleave', function (ev) {
      if (!hasFiles(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.add('hidden');
    });
    window.addEventListener('drop', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      var files = Array.prototype.slice.call((ev.dataTransfer && ev.dataTransfer.files) || []);
      if (!files.length) return;
      openFiles(files, { merge: !!ev.shiftKey || !!state.prefs.merge });
    });

    /* Keyboard shortcuts */
    document.addEventListener('keydown', onGlobalKeydown);

    /* Keep the page from navigating away when files are dropped outside the window */
    window.addEventListener('dragover', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });
    window.addEventListener('drop', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });
  }

  function onGlobalKeydown(ev) {
    var key = ev.key;
    var mod = ev.ctrlKey || ev.metaKey;

    /* Modal open: Esc closes (palette handles its own keys) */
    if (modal.open) {
      if (modal.kind === 'palette') return;
      if (key === 'Escape') { ev.preventDefault(); closeModal(); }
      return;
    }

    /* Menus: Esc closes */
    if (key === 'Escape' && elMenus.querySelector('.menu.open')) { closeMenus(); ev.preventDefault(); return; }

    /* Find bar keys */
    if (ev.target === findInput) {
      if (key === 'Escape') { ev.preventDefault(); closeFind(); }
      else if (key === 'F3') {
        ev.preventDefault();
        var tf3 = store.activeTab();
        if (tf3 && tf3.find.query) { store.ensureComputed(tf3); view.jumpToMatch(tf3, ev.shiftKey ? -1 : 1); }
      }
      return;
    }

    if (key === 'Escape') {
      closeMenus();
      var tab = store.activeTab();
      if (tab && tab.selectedCount && !isTyping(ev.target)) { runAction('deselect'); ev.preventDefault(); }
      return;
    }
    if (key === 'F3') {
      ev.preventDefault();
      var t3 = store.activeTab();
      if (!requireTab(t3)) return;
      if (!t3.find.query) { ACTIONS.find.run(); return; }
      view.jumpToMatch(t3, ev.shiftKey ? -1 : 1);
      return;
    }
    if (key === 'F1') { ev.preventDefault(); runAction('help'); return; }
    if (key === '?' && !mod && !ev.altKey && !isTyping(ev.target)) { ev.preventDefault(); runAction('help'); return; }

    if (mod && !ev.altKey) {
      var k = key.length === 1 ? key.toLowerCase() : key;
      switch (k) {
        case 'o': ev.preventDefault(); runAction(ev.shiftKey ? 'open-path' : 'open-files'); return;
        case 'f': ev.preventDefault(); runAction(ev.shiftKey ? 'filter' : 'find'); return;
        case 'h': if (!ev.shiftKey) { ev.preventDefault(); runAction('highlight'); return; } break;
        case 'l': ev.preventDefault(); runAction('lookup'); return;
        case 'k': ev.preventDefault(); runAction('palette'); return;
        case 'p': ev.preventDefault(); runAction('toggle-pause'); return;
        case 'i': ev.preventDefault(); runAction('toggle-info'); return;
        case 'w': ev.preventDefault(); runAction('close-tab'); return;
        case 'r': if (ev.shiftKey) { ev.preventDefault(); return; } break;
        case 'c':
          if (!ev.shiftKey && !isTyping(ev.target)) {
            var tc = store.activeTab();
            if (tc && tc.selectedCount) { ev.preventDefault(); runAction('copy-selected'); }
          }
          return;
        case 'a':
          if (!ev.shiftKey && !isTyping(ev.target)) { ev.preventDefault(); runAction('select-all'); }
          return;
        default: break;
      }
    }

    if (ev.altKey && !mod) {
      var letter = key.length === 1 ? key.toLowerCase() : '';
      if (!letter) return;
      if (letter === 'p') { ev.preventDefault(); runAction('cycle-theme'); return; }
      for (var i = 0; i < MENU_DEFS.length; i++) {
        if (MENU_DEFS[i].hot.toLowerCase() === letter) {
          ev.preventDefault();
          var m = elMenus.querySelector('.menu[data-menu="' + MENU_DEFS[i].id + '"]');
          if (m) toggleMenu(m, true);
          return;
        }
      }
    }
    if (ev.altKey && ev.key === 'ArrowLeft') { /* reserved for tab cycling below */ }
  }

  /* ==========================================================================
     Server probe & startup
     ========================================================================== */
  function checkServer() {
    if (!/^https?:$/.test(location.protocol)) {
      state.serverChecked = true;
      state.serverAvailable = false;
      return Promise.resolve(false);
    }
    return fetch('/api/ping', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      state.serverChecked = true;
      if (j && j.ok) { state.server = j; state.serverAvailable = true; }
      return state.serverAvailable;
    }).catch(function () {
      state.serverChecked = true;
      state.serverAvailable = false;
      return false;
    });
  }

  function autoOpenFromQuery() {
    var params;
    try { params = new URLSearchParams(location.search); } catch (e) { return; }
    var path = params.get('path');
    var demo = params.get('demo');
    if (path && state.serverAvailable) {
      openServerPaths([path], { merge: false, ignoreExisting: params.get('tail') === '1' });
    } else if (demo === 'embedded') {
      openDemo();
    } else if (demo === 'live') {
      startLiveDemo();
    }
  }

  function init() {
    dialog = $('#dialog');
    modalRoot = $('#modalRoot');
    elMenus = $('#menus');
    findInput = $('#findInput');
    findBar = $('#findbar');
    filePicker = $('#filePicker');
    dropOverlay = $('#dropOverlay');
    toastStack = $('#toastStack');

    renderMenus();
    wireGlobal();
    view.init();
    store.restartPollTimer();
    store.on('tick', function () {
      if (state.activeId != null) view.updateTailUi(store.activeTab());
    });

    view.scheduleRender(true);

    checkServer().then(function (ok) {
      state.ready = true;
      if (ok) {
        // Refresh welcome overlay so server-only buttons become enabled; keep the open tab state.
        view.scheduleRender(true);
      }
      autoOpenFromQuery();
    });
  }

  CMT.app = {
    runAction: runAction,
    openServerPaths: openServerPaths,
    openFiles: openFiles,
    openDemo: openDemo,
    startLiveDemo: startLiveDemo,
    dialogOpenPath: dialogOpenPath,
    dialogLookup: dialogLookup,
    dialogFilter: dialogFilter,
    dialogHighlight: dialogHighlight,
    dialogSettings: dialogSettings,
    dialogPalette: dialogPalette,
    dialogHelp: dialogHelp,
    dialogAbout: dialogAbout,
    openBrowse: openBrowse,
    closeModal: closeModal,
    ACTIONS: ACTIONS
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})(window.CMT);
