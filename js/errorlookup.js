/* CMTrace Turbo — offline error lookup (Windows / HRESULT / WinHTTP / WMI / ConfigMgr / certificates) */
(function (CMT) {
  'use strict';

  var DB = window.CMT_ERROR_DB || { win32: {}, winhttp: {}, wmi: {} };

  // Curated codes that the Windows message tables do not name. ConfigMgr messages follow
  // the Microsoft Learn "Application installation error codes reference".
  var MANUAL = {
    '0x00000000': ['HRESULT', 'S_OK — The operation completed successfully.'],
    '0x80004001': ['HRESULT', 'E_NOTIMPL — Not implemented.'],
    '0x80004002': ['HRESULT', 'E_NOINTERFACE — No such interface supported.'],
    '0x80004003': ['HRESULT', 'E_POINTER — Invalid pointer.'],
    '0x80004004': ['HRESULT', 'E_ABORT — Operation aborted.'],
    '0x80004005': ['HRESULT', 'E_FAIL — Unspecified error.'],
    '0x8000FFFF': ['HRESULT', 'E_UNEXPECTED — Catastrophic failure.'],
    '0x8007000E': ['HRESULT', 'E_OUTOFMEMORY — Not enough memory resources are available to complete this operation.'],
    '0x80070057': ['HRESULT', 'E_INVALIDARG — The parameter is incorrect.'],
    '0x80040154': ['HRESULT', 'REGDB_E_CLASSNOTREG — Class not registered.'],
    '0x800401F3': ['HRESULT', 'CO_E_CLASSSTRING — Invalid class string.'],

    '0x800B0100': ['Certificates', 'TRUST_E_NOSIGNATURE — No signature was present in the subject.'],
    '0x800B0101': ['Certificates', 'CERT_E_EXPIRED — A required certificate is not within its validity period when verifying against the current system clock or the timestamp in the signed file.'],
    '0x800B0109': ['Certificates', 'CERT_E_UNTRUSTEDROOT — A certificate chain processed, but terminated in a root certificate which is not trusted by the trust provider.'],
    '0x800B010A': ['Certificates', 'CERT_E_CHAINING — A certificate chain could not be built to a trusted root authority.'],
    '0x80096004': ['Certificates', 'TRUST_E_CERT_SIGNATURE — The signature of the certificate cannot be verified.'],
    '0x80096010': ['Certificates', 'TRUST_E_BAD_DIGEST — The digital signature of the object did not verify.'],

    '0x87D00202': ['ConfigMgr', 'Service is shutting down'],
    '0x87D00207': ['ConfigMgr', 'Parsing error'],
    '0x87D00213': ['ConfigMgr', 'Timeout occurred'],
    '0x87D00215': ['ConfigMgr', 'Item not found'],
    '0x87D00235': ['ConfigMgr', 'Syntax error occurred while parsing'],
    '0x87D00244': ['ConfigMgr', 'The object or subsystem has not been initialized'],
    '0x87D0027C': ['ConfigMgr', 'CI documents download timed out'],
    '0x87D00289': ['ConfigMgr', 'Failed to decompress CI documents'],
    '0x87D00314': ['ConfigMgr', 'CI Version Info timed out'],
    '0x87D00321': ['ConfigMgr', 'The script execution has timed out'],
    '0x87D00324': ['ConfigMgr', 'The application was not detected after installation completed', 'The installer may have succeeded but the detection rule did not match. Check AppDiscovery.log and test the rule as SYSTEM.'],
    '0x87D00325': ['ConfigMgr', 'Application was still detected after uninstall completed'],
    '0x87D00327': ['ConfigMgr', 'Script is not signed'],
    '0x87D00329': ['ConfigMgr', 'Application requirement evaluation or detection failed'],
    '0x87D00607': ['ConfigMgr', 'Content not found', 'No reachable distribution point has the content. Check content status, boundary groups and LocationServices.log.'],
    '0x87D00667': ['ConfigMgr', 'No current or future service window exists to install software updates'],
    '0x87D01106': ['ConfigMgr', 'Failed to verify the executable file is valid or to construct the associated command line', 'Check the install command, quoting and working directory. Call scripts through their host (for example powershell.exe -File).'],
    '0x87D01107': ['ConfigMgr', 'Failed to access all the provided program locations. This program may retry if the maximum retry count has not been reached'],
    '0x87D01201': ['ConfigMgr', 'The content download cannot be performed because there is not enough available space in cache or the disk is full'],
    '0x87D01202': ['ConfigMgr', 'The content download cannot be performed because the total size of the client cache is smaller than the size of the requested content'],
    '0x87D01281': ['ConfigMgr', 'A supported App-V client is not installed'],
    '0x87D0128F': ['ConfigMgr', 'The App-V sftmime command returned failure'],
    '0x87D01290': ['ConfigMgr', 'An error occurred when querying the App-V WMI provider'],
    '0x87D103E8': ['ConfigMgr', 'Error Unknown'],
    '0x87D1076C': ['ConfigMgr', 'Application was successfully installed']
  };

  function hex8(u) {
    var s = (u >>> 0).toString(16).toUpperCase();
    while (s.length < 8) s = '0' + s;
    return '0x' + s;
  }

  function lookupUnsigned(u) {
    u = u >>> 0;
    var hex = hex8(u);
    var signed = u >= 0x80000000 ? u - 0x100000000 : u;
    var out = {
      unsigned: u, hex: hex, decimal: u, signed: signed,
      category: '', message: '', detail: '', related: []
    };
    function win32(w) {
      var m = DB.win32[String(w)];
      return m || null;
    }
    function winhttp(w) {
      return DB.winhttp ? (DB.winhttp[String(w)] || null) : null;
    }
    function wmi(w) {
      if (!DB.wmi) return null;
      return DB.wmi[String(w)] || DB.wmi[String(w - 0x100000000)] || null;
    }

    // 1. Curated symbolic codes first so the HRESULT name is shown.
    var man = MANUAL[hex];
    if (man) {
      out.category = man[0];
      out.message = man[1];
      if (man[2]) out.detail = man[2];
    }

    // 2. HRESULT_FROM_WIN32 (0x8007xxxx) -> decode the low word.
    if (!out.message && (u & 0xFFFF0000) === 0x80070000) {
      var low = u & 0xFFFF;
      var m = win32(low);
      if (m) {
        out.category = 'Windows HRESULT';
        out.message = m;
        out.detail = 'HRESULT_FROM_WIN32(' + low + ')';
      } else if ((m = winhttp(low))) {
        out.category = 'WinHTTP (as HRESULT)';
        out.message = m;
        out.detail = 'HRESULT_FROM_WIN32(' + low + ') from winhttp.dll';
      }
    }

    // 3. Plain Win32 error code / MSI return code.
    if (!out.message && u <= 0xFFFF) {
      var w = win32(u);
      if (w) { out.category = 'Windows (Win32)'; out.message = w; }
    }

    // 4. WinHTTP (12001-12186).
    if (!out.message) {
      var wh = winhttp(u);
      if (wh) { out.category = 'WinHTTP'; out.message = wh; }
    }

    // 5. WMI (0x800410xx).
    if (!out.message) {
      var wm = wmi(u);
      if (wm) { out.category = 'WMI'; out.message = wm; }
    }

    // 6. Friendly hint for common MSI return codes even if the message table lacks them.
    if (!out.message && u === 1603) {
      out.category = 'Windows Installer';
      out.message = 'Fatal error during installation.';
    }

    return out;
  }

  /** Parse user input (hex, decimal, signed decimal, or a snippet containing one). Returns unsigned 32-bit or null. */
  function parseInput(input) {
    if (typeof input === 'number' && isFinite(input)) {
      var n = Math.trunc(input);
      if (n < 0 && n >= -2147483648) return (n + 4294967296) >>> 0;
      if (n >= 0 && n <= 0xFFFFFFFF) return n >>> 0;
      return null;
    }
    var s = String(input == null ? '' : input).trim();
    if (!s) return null;
    // Prefer an explicit hex token anywhere in the text (e.g. pasted "0x87D00324(-2016410844)").
    var hm = /0x([0-9a-fA-F]{1,16})/.exec(s);
    if (hm) {
      var hx = hm[1];
      if (hx.length > 8) hx = hx.slice(-8);
      return parseInt(hx, 16) >>> 0;
    }
    // Signed decimal (typically the parenthesised form CMTrace logs print).
    var nm = /(^|[\s(,])(-\d{7,10})(?=$|[\s),.])/.exec(s);
    if (nm) {
      var neg = parseInt(nm[2], 10);
      if (neg >= -2147483648 && neg <= -1) return (neg + 4294967296) >>> 0;
    }
    // Bare hex with A-F (e.g. 87D00324).
    if (/^[0-9a-fA-F]{8}$/.test(s) && /[a-fA-F]/.test(s)) return parseInt(s, 16) >>> 0;
    // Plain unsigned decimal.
    if (/^\d{1,10}$/.test(s)) {
      var dec = parseInt(s, 10);
      if (dec >= 0 && dec <= 0xFFFFFFFF) return dec >>> 0;
    }
    return null;
  }

  function lookup(input) {
    var u = parseInput(input);
    if (u === null) return null;
    return lookupUnsigned(u);
  }

  /** Extract candidate error codes from free text: 0x-prefixed hex and negative 32-bit decimals. */
  function extractCodes(text) {
    var out = [];
    var seen = {};
    if (!text) return out;
    function add(raw, unsigned) {
      if (seen[unsigned] || out.length >= 8) return;
      seen[unsigned] = true;
      out.push({ raw: raw, unsigned: unsigned });
    }
    var re = /0[xX]([0-9a-fA-F]{4,16})/g;
    var m;
    while ((m = re.exec(text))) {
      var hx = m[1];
      if (hx.length > 8) hx = hx.slice(-8);
      add('0x' + hx.toUpperCase(), parseInt(hx, 16) >>> 0);
    }
    var re2 = /(^|[^\w.])(-\d{7,10})(?![\w.])/g;
    while ((m = re2.exec(text))) {
      var neg = parseInt(m[2], 10);
      if (neg >= -2147483648 && neg <= -1) add(m[2], (neg + 4294967296) >>> 0);
    }
    // Plain decimal codes are only picked up when a keyword introduces them ("error 1603", "exit code 5")
    // and the number actually resolves to a known message, so ordinary numbers are not mistaken for codes.
    var re3 = /\b(?:error(?:\s+code)?|err|exit\s+code|return\s+code|code|status|hresult|hr)\s*[:=#]?\s*(\d{1,10})(?!\w)(?!\.\d)/gi;
    while ((m = re3.exec(text))) {
      var dec = parseInt(m[1], 10);
      if (dec > 0 && dec <= 0xFFFFFFFF && lookupUnsigned(dec >>> 0).message) add(m[1], dec >>> 0);
    }
    return out;
  }

  CMT.lookupUnsigned = lookupUnsigned;
  CMT.lookupError = lookup;
  CMT.parseErrorCode = parseInput;
  CMT.extractErrorCodes = extractCodes;
  CMT.errorCodeHex = hex8;

})(window.CMT);
