/* CMTrace Turbo — byte readers: local server paths, File System Access handles, in-memory snapshots */
(function (CMT) {
  'use strict';

  function makeError(message, code) {
    var err = new Error(message);
    if (code) err.code = code;
    return err;
  }

  /* ----- Local server (serve.py) ------------------------------------------------- */
  function ServerReader(path, name) {
    this.kind = 'server';
    this.path = path;
    this.name = name || CMT.baseName(path);
    this.live = true;
  }

  ServerReader.prototype.stat = function () {
    return fetch('/api/stat?path=' + encodeURIComponent(this.path), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw makeError(j.error || ('HTTP ' + r.status), r.status === 404 ? 'ENOENT' : (r.status === 403 ? 'EACCES' : 'EIO'));
        });
      }
      return r.json();
    }).then(function (j) {
      if (!j.ok) throw makeError(j.error || 'Cannot read file information', 'EIO');
      if (!j.exists) throw makeError('File not found: ' + (j.path || this.path), 'ENOENT');
      if (!j.isFile) throw makeError('Not a file: ' + (j.path || this.path), 'EINVAL');
      return { size: j.size, mtime: j.mtime, ino: j.ino || 0, name: j.name, path: j.path };
    }.bind(this));
  };

  ServerReader.prototype.read = function (offset, length) {
    var url = '/api/read?path=' + encodeURIComponent(this.path) + '&offset=' + offset + '&len=' + length;
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          throw makeError(j.error || ('HTTP ' + r.status), r.status === 404 ? 'ENOENT' : (r.status === 403 ? 'EACCES' : 'EIO'));
        });
      }
      return r.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    });
  };

  /* ----- File System Access API handle ------------------------------------------- */
  function HandleReader(handle) {
    this.kind = 'fs';
    this.handle = handle;
    this.name = handle.name;
    this.path = null;
    this.live = true;
  }

  HandleReader.prototype.stat = function () {
    return this.handle.getFile().then(function (f) {
      return { size: f.size, mtime: f.lastModified, ino: 0, name: f.name };
    }, function (err) {
      throw makeError('Cannot read "' + this.name + '": ' + (err && err.message ? err.message : 'permission denied'), err && err.name === 'NotFoundError' ? 'ENOENT' : 'EACCES');
    }.bind(this));
  };

  HandleReader.prototype.read = function (offset, length) {
    return this.handle.getFile().then(function (f) {
      var end = Math.min(f.size, offset + length);
      if (end <= offset) return new Uint8Array(0);
      return f.slice(offset, end).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    });
  };

  /* ----- In-memory snapshot (demo bundle, input[type=file], drag & drop) ---------- */
  function SnapshotReader(bytes, name, path, displayPath) {
    this.kind = 'snapshot';
    this.bytes = bytes;
    this.name = name;
    this.path = displayPath || path || name;
    this.live = false;
  }

  SnapshotReader.prototype.stat = function () {
    return Promise.resolve({ size: this.bytes.length, mtime: 0, ino: 0, name: this.name });
  };

  SnapshotReader.prototype.read = function (offset, length) {
    var end = Math.min(this.bytes.length, offset + length);
    return Promise.resolve(end > offset ? this.bytes.subarray(offset, end) : new Uint8Array(0));
  };

  /* ----- helpers ------------------------------------------------------------------ */
  CMT.ServerReader = ServerReader;
  CMT.HandleReader = HandleReader;
  CMT.SnapshotReader = SnapshotReader;

  CMT.bytesFromText = function (text) {
    return new TextEncoder().encode(text);
  };

  CMT.readFileAsBytes = function (file) {
    if (file.arrayBuffer) return file.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error('Could not read ' + file.name)); };
      fr.readAsArrayBuffer(file);
    });
  };

  CMT.canPickHandles = function () {
    return typeof window.showOpenFilePicker === 'function' && window.isSecureContext;
  };

  /**
   * Show the native File System Access picker.
   * Resolves to an array of handles, [] when the user cancels, or null when unsupported/blocked
   * (callers then fall back to <input type=file>).
   */
  CMT.pickFileHandles = function () {
    if (!CMT.canPickHandles()) return Promise.resolve(null);
    var opts = { multiple: true, excludeAcceptAllOption: false };
    try {
      opts.types = [{ description: 'Log files', accept: { 'text/plain': ['.log', '.txt'] } }];
    } catch (e) { /* ignore */ }
    return window.showOpenFilePicker(opts).then(function (handles) {
      return handles || [];
    }, function (err) {
      if (err && err.name === 'AbortError') return [];
      // SecurityError on file:// or browser restrictions: let the caller fall back.
      return null;
    });
  };

})(window.CMT);
