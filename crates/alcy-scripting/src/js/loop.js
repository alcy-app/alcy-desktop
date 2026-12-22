// Timers, network replies and the browser globals scripts expect. The host
// drives it: `next` says when to wake up, `fire` and `reply` do the work.
var __loop = (function () {
  var timers = [];
  var nextTimer = 1;
  var waiting = {};
  var nextCall = 1;
  var failure = null;
  var fail = function (error) { if (failure === null) failure = { error: error }; };
  // Runs a callback the script gave us; what it throws fails the script.
  var guard = function (fn, args) { try { fn.apply(undefined, args); } catch (error) { fail(error); } };
  var schedule = function (fn, delay, args, repeat) {
    if (timers.length >= 10000) throw new Error('limite de timers do script excedido');
    var wait = Math.max(Number(delay) || 0, repeat ? 1 : 0);
    timers.push({ id: nextTimer, at: __now() + wait, wait: wait, repeat: repeat, fn: fn, args: args });
    return nextTimer++;
  };
  return {
    guard: guard,
    fail: fail,
    failure: function () { return failure; },
    setTimer: schedule,
    clearTimer: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
    send: function (request) {
      var id = nextCall++;
      return new Promise(function (resolve, reject) {
        __sendRequest(id, JSON.stringify(request));
        waiting[id] = { resolve: resolve, reject: reject };
      });
    },
    reply: function (id, ok, text) {
      var call = waiting[id];
      delete waiting[id];
      if (!call) return;
      if (ok) call.resolve(JSON.parse(text)); else call.reject(new Error(text));
    },
    /** Milliseconds to the next timer, or -1 without one. */
    next: function () {
      if (!timers.length) return -1;
      return Math.max(0, Math.min.apply(null, timers.map(function (t) { return t.at; })) - __now());
    },
    calls: function () { return Object.keys(waiting).length; },
    fire: function () {
      var now = __now();
      var due = timers.filter(function (t) { return t.at <= now; }).sort(function (a, b) { return a.at - b.at || a.id - b.id; });
      due.forEach(function (timer) {
        if (timers.indexOf(timer) < 0) return;
        if (timer.repeat) timer.at = now + timer.wait;
        else timers.splice(timers.indexOf(timer), 1);
        guard(timer.fn, timer.args);
      });
    }
  };
})();
var setTimeout = function (fn, delay) { return __loop.setTimer(fn, delay, Array.prototype.slice.call(arguments, 2), false); };
var setInterval = function (fn, delay) { return __loop.setTimer(fn, delay, Array.prototype.slice.call(arguments, 2), true); };
var setImmediate = function (fn) { return __loop.setTimer(fn, 0, Array.prototype.slice.call(arguments, 1), false); };
var clearTimeout = __loop.clearTimer, clearInterval = __loop.clearTimer, clearImmediate = __loop.clearTimer;
var queueMicrotask = function (fn) { Promise.resolve().then(function () { __loop.guard(fn, []); }); };
var structuredClone = function (value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); };
var btoa = function (text) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '';
  text = String(text);
  for (var i = 0; i < text.length; i += 3) {
    var a = text.charCodeAt(i), b = text.charCodeAt(i + 1), c = text.charCodeAt(i + 2);
    if (a > 255 || b > 255 || c > 255) throw new Error('btoa: o texto tem caracteres fora de Latin-1');
    var bits = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += chars[bits >> 18] + chars[(bits >> 12) & 63] + (i + 1 < text.length ? chars[(bits >> 6) & 63] : '=') + (i + 2 < text.length ? chars[bits & 63] : '=');
  }
  return out;
};
var atob = function (text) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var out = '', bits = 0, count = 0;
  text = String(text).replace(/[\s=]/g, '');
  for (var i = 0; i < text.length; i++) {
    var value = chars.indexOf(text[i]);
    if (value < 0) throw new Error('atob: texto base64 inválido');
    bits = (bits << 6) | value;
    count += 6;
    if (count >= 8) { count -= 8; out += String.fromCharCode((bits >> count) & 255); }
  }
  return out;
};
var TextEncoder = function () {};
TextEncoder.prototype.encode = function (text) {
  var binary = unescape(encodeURIComponent(text === undefined ? '' : String(text)));
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
var TextDecoder = function () {};
TextDecoder.prototype.decode = function (bytes) {
  var view = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  var binary = '';
  for (var i = 0; i < (view ? view.length : 0); i++) binary += String.fromCharCode(view[i]);
  return decodeURIComponent(escape(binary));
};
var URLSearchParams = (function () {
  var decode = function (text) { return decodeURIComponent(text.replace(/\+/g, ' ')); };
  var encode = function (text) { return encodeURIComponent(text).replace(/%20/g, '+'); };
  var Params = function (init) {
    var pairs = [];
    if (typeof init === 'string') {
      init.replace(/^\?/, '').split('&').forEach(function (part) {
        if (!part) return;
        var at = part.indexOf('=');
        pairs.push(at < 0 ? [decode(part), ''] : [decode(part.slice(0, at)), decode(part.slice(at + 1))]);
      });
    } else if (init && typeof init[Symbol.iterator] === 'function') {
      for (var pair of init) pairs.push([String(pair[0]), String(pair[1])]);
    } else for (var key in init || {}) pairs.push([key, String(init[key])]);
    this._pairs = pairs;
    this._changed = null;
  };
  var change = function (params) { if (params._changed) params._changed(params.toString()); };
  Params.prototype = {
    get: function (name) { var hit = this._pairs.find(function (p) { return p[0] === String(name); }); return hit ? hit[1] : null; },
    getAll: function (name) { return this._pairs.filter(function (p) { return p[0] === String(name); }).map(function (p) { return p[1]; }); },
    has: function (name) { return this.get(name) !== null; },
    append: function (name, value) { this._pairs.push([String(name), String(value)]); change(this); },
    set: function (name, value) {
      var at = this._pairs.findIndex(function (p) { return p[0] === String(name); });
      if (at < 0) this._pairs.push([String(name), String(value)]);
      else {
        this._pairs[at][1] = String(value);
        this._pairs = this._pairs.filter(function (p, i) { return i <= at || p[0] !== String(name); });
      }
      change(this);
    },
    delete: function (name) { this._pairs = this._pairs.filter(function (p) { return p[0] !== String(name); }); change(this); },
    sort: function () { this._pairs.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }); change(this); },
    forEach: function (fn) { this._pairs.forEach(function (p) { fn(p[1], p[0], this); }, this); },
    keys: function () { return this._pairs.map(function (p) { return p[0]; })[Symbol.iterator](); },
    values: function () { return this._pairs.map(function (p) { return p[1]; })[Symbol.iterator](); },
    entries: function () { return this._pairs.map(function (p) { return p.slice(); })[Symbol.iterator](); },
    toString: function () { return this._pairs.map(function (p) { return encode(p[0]) + '=' + encode(p[1]); }).join('&'); }
  };
  Params.prototype[Symbol.iterator] = Params.prototype.entries;
  return Params;
})();
var URL = (function () {
  var pattern = /^([a-z][a-z0-9+.-]*:)(?:\/\/(?:([^:@/?#]*)(?::([^@/?#]*))?@)?([^:/?#]*)(?::(\d+))?)?([^?#]*)(\?[^#]*)?(#.*)?$/i;
  var ports = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
  var URL = function (url, base) {
    var parts = pattern.exec(String(url).trim());
    if (!parts && base !== undefined) {
      var from = new URL(base);
      var text = String(url).trim();
      if (text.slice(0, 2) === '//') text = from.protocol + text;
      else if (text.charAt(0) === '/') text = from.origin + text;
      else if (text.charAt(0) === '?' || text.charAt(0) === '#' || text === '') text = from.origin + from.pathname + (text.charAt(0) === '?' ? '' : from.search) + text;
      else text = from.origin + from.pathname.replace(/[^/]*$/, '') + text;
      parts = pattern.exec(text);
    }
    if (!parts) throw new TypeError('URL inválida: ' + url);
    this.protocol = parts[1].toLowerCase();
    this.username = parts[2] || '';
    this.password = parts[3] || '';
    this.hostname = (parts[4] || '').toLowerCase();
    this.port = parts[5] && parts[5] !== ports[this.protocol] ? parts[5] : '';
    var segments = [];
    (parts[6] || (parts[4] ? '/' : '')).split('/').forEach(function (s, i, all) {
      if (s === '..') { if (segments.length > 1) segments.pop(); if (i === all.length - 1) segments.push(''); }
      else if (s === '.') { if (i === all.length - 1) segments.push(''); }
      else segments.push(s);
    });
    this.pathname = segments.join('/');
    this.hash = parts[8] && parts[8] !== '#' ? parts[8] : '';
    this._search = parts[7] && parts[7] !== '?' ? parts[7] : '';
    this._params = null;
  };
  Object.defineProperties(URL.prototype, {
    host: { get: function () { return this.hostname + (this.port ? ':' + this.port : ''); }, set: function (v) { var p = String(v).split(':'); this.hostname = p[0]; this.port = p[1] || ''; } },
    origin: { get: function () { return this.protocol + '//' + this.host; } },
    search: { get: function () { return this._search; }, set: function (v) { v = String(v); this._search = v && v !== '?' ? (v.charAt(0) === '?' ? v : '?' + v) : ''; this._params = null; } },
    searchParams: { get: function () {
      if (!this._params) {
        var self = this;
        this._params = new URLSearchParams(this._search);
        this._params._changed = function (text) { self._search = text ? '?' + text : ''; };
      }
      return this._params;
    } },
    href: { get: function () {
      var auth = this.username ? this.username + (this.password ? ':' + this.password : '') + '@' : '';
      return this.protocol + (this.hostname ? '//' + auth + this.host : '') + this.pathname + this._search + this.hash;
    } }
  });
  URL.prototype.toString = URL.prototype.toJSON = function () { return this.href; };
  return URL;
})();
// npm packages name these when they load, even if they never use them.
var Blob = function Blob() { throw new Error('Blob não está disponível em scripts'); };
var File = function File() { throw new Error('File não está disponível em scripts'); };
