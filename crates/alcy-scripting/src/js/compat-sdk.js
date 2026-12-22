// Objects shared by the compatibility APIs: lists, URL, request, response and
// cookies in the shape other tools give them, over the script's own data.
(function (al, internals) {
  var request = internals.request;
  var unsupported = function (name) { throw new Error('API incompatível no sandbox: ' + name); };
  // Reading an API that does not exist says so instead of yielding undefined.
  var strict = function (name, target) {
    return new Proxy(target, {
      get: function (object, key) {
        if (key in object || typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === 'inspect') return object[key];
        return unsupported(name + '.' + String(key));
      }
    });
  };
  var blocked = function (name, keys) {
    var object = {};
    keys.forEach(function (key) { object[key] = function () { return unsupported(name + '.' + key); }; });
    return object;
  };

  // A list of { key, value } over `read` and `write`; items stay live, so
  // changing `item.value` changes the request.
  var makeList = function (options) {
    var same = options.ignoreCase
      ? function (a, b) { return String(a).toLowerCase() === String(b).toLowerCase(); }
      : function (a, b) { return String(a) === String(b); };
    var save = function (all) {
      if (!options.write) throw new Error('a lista é somente leitura');
      options.write(all.map(function (item) { return { key: item.key, value: item.value }; }));
    };
    var items = function () {
      var all = options.read().map(function (pair) {
        var item = {};
        ['key', 'value'].forEach(function (field) {
          Object.defineProperty(item, field, { enumerable: true, get: function () { return pair[field]; }, set: function (v) { pair[field] = String(v); save(all); } });
        });
        Object.defineProperty(item, 'name', { get: function () { return pair.key; } });
        Object.defineProperty(item, 'toString', { value: function () { return pair.key + options.separator + pair.value; } });
        return item;
      });
      return all;
    };
    var toPair = function (item, value) {
      if (typeof item === 'string') {
        if (value !== undefined) return { key: item, value: String(value) };
        var at = item.indexOf(options.separator.trim());
        return at < 0 ? { key: item, value: '' } : { key: item.slice(0, at).trim(), value: item.slice(at + 1).trim() };
      }
      var key = item.key === undefined ? item.name : item.key;
      return { key: String(key), value: item.value === undefined || item.value === null ? '' : String(item.value) };
    };
    var toPairs = function (source) {
      if (source === undefined || source === null) return [];
      if (typeof source === 'string') return source.split(options.itemSeparator).filter(function (s) { return s.trim(); }).map(function (s) { return toPair(s); });
      if (Array.isArray(source)) return source.map(function (s) { return toPair(s); });
      if (typeof source.all === 'function') return source.all().map(function (s) { return toPair(s); });
      if (source.key !== undefined) return [toPair(source)];
      return Object.keys(source).map(function (key) { return { key: key, value: String(source[key]) }; });
    };
    var list = {
      all: items,
      each: function (fn, context) { items().forEach(fn, context); },
      forEach: function (fn, context) { items().forEach(fn, context); },
      map: function (fn, context) { return items().map(fn, context); },
      filter: function (fn, context) { return items().filter(fn, context); },
      reduce: function (fn, initial, context) { return items().reduce(fn.bind(context), initial); },
      find: function (rule, context) {
        return items().find(typeof rule === 'function' ? rule : function (item) { return Object.keys(rule).every(function (k) { return item[k] === rule[k]; }); }, context);
      },
      count: function () { return options.read().length; },
      idx: function (index) { return items()[index]; },
      indexOf: function (item) {
        var key = typeof item === 'string' ? item : item.key;
        return items().findIndex(function (entry) { return same(entry.key, key); });
      },
      one: function (key) { return items().filter(function (item) { return same(item.key, key); }).pop(); },
      get: function (key) { var item = list.one(key); return item ? item.value : undefined; },
      has: function (key, value) {
        if (key !== null && typeof key === 'object') { value = key.value; key = key.key; }
        return items().some(function (item) { return same(item.key, key) && (value === undefined || item.value === String(value)); });
      },
      toObject: function () { var out = {}; items().forEach(function (item) { out[item.key] = item.value; }); return out; },
      toJSON: function () { return items().map(function (item) { return { key: item.key, value: item.value }; }); },
      toString: function () { return items().map(String).join(options.itemSeparator); },
      add: function (item, value) { save(items().concat([toPair(item, value)])); },
      upsert: function (item, value) {
        if (item === null || item === undefined) return null;
        var pair = toPair(item, value);
        var all = items();
        var at = all.findIndex(function (entry) { return same(entry.key, pair.key); });
        if (at < 0) all.push(pair); else all[at] = pair;
        save(all);
        return at < 0;
      },
      remove: function (rule, context) {
        var key = rule !== null && typeof rule === 'object' ? rule.key : rule;
        save(items().filter(typeof rule === 'function'
          ? function (item) { return !rule.call(context, item); }
          : function (item) { return !same(item.key, key); }));
      },
      clear: function () { save([]); },
      populate: function (source) { toPairs(source).forEach(function (pair) { list.add(pair); }); },
      repopulate: function (source) { save(toPairs(source)); },
      assimilate: function (source, prune) {
        var pairs = toPairs(source);
        if (prune) save([]);
        pairs.forEach(function (pair) { list.upsert(pair); });
      }
    };
    list.append = list.add;
    list.insert = list.add;
    list[Symbol.iterator] = function () { return items()[Symbol.iterator](); };
    return list;
  };

  var toPairs = function (entries) { return entries.map(function (entry) { return { key: entry.name, value: entry.value }; }); };
  var requestHeaders = makeList({
    ignoreCase: true, separator: ': ', itemSeparator: '\n',
    read: function () { return toPairs(request.headers); },
    write: function (pairs) {
      internals.guard();
      var next = pairs.map(function (pair) { return { name: pair.key, value: pair.value }; });
      request.headers.splice.apply(request.headers, [0, request.headers.length].concat(next));
    }
  });
  var responseHeaders = function (res) {
    return makeList({ ignoreCase: true, separator: ': ', itemSeparator: '\n', read: function () { return toPairs(res.headers); } });
  };

  // URLs may hold `{{variables}}`, so this splits text instead of parsing.
  var urlPattern = /^(?:([^:/?#{}]+):\/\/)?(?:([^@/?#]*)@)?((?:\{\{[^}]*\}\}|[^/?#])*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/;
  var makeUrl = function (read, write) {
    var split = function () {
      var m = urlPattern.exec(read()) || [];
      var port = /:(\d+|\{\{[^}]*\}\})$/.exec(m[3] || '');
      return { protocol: m[1], auth: m[2], host: port ? m[3].slice(0, port.index) : m[3] || '', port: port ? port[1] : undefined, path: m[4] || '', query: m[5], hash: m[6] };
    };
    var set = function (field, value) {
      var p = split();
      p[field] = value;
      write((p.protocol ? p.protocol + '://' : '') + (p.auth ? p.auth + '@' : '') + p.host + (p.port ? ':' + p.port : '') + p.path + (p.query ? '?' + p.query : '') + (p.hash ? '#' + p.hash : ''));
    };
    var query = makeList({
      separator: '=', itemSeparator: '&',
      read: function () {
        return (split().query || '').split('&').filter(Boolean).map(function (part) {
          var at = part.indexOf('=');
          return at < 0 ? { key: part, value: '' } : { key: part.slice(0, at), value: part.slice(at + 1) };
        });
      },
      write: function (pairs) { set('query', pairs.map(function (pair) { return pair.key + '=' + pair.value; }).join('&')); }
    });
    var url = {
      query: query,
      toString: read, toJSON: read, getRaw: read,
      getHost: function () { return split().host; },
      getPath: function () { return split().path || '/'; },
      getQueryString: function () { return split().query || ''; },
      getPathWithQuery: function () { var p = split(); return (p.path || '/') + (p.query ? '?' + p.query : ''); },
      getRemote: function () { var p = split(); return p.host + (p.port ? ':' + p.port : ''); },
      getOAuth1BaseUrl: function () { return unsupported('url.getOAuth1BaseUrl'); },
      update: function (value) { write(urlText(value)); },
      addQueryParams: function (params) { query.populate(params); },
      removeQueryParams: function (params) {
        [].concat(params).forEach(function (param) { query.remove(typeof param === 'string' ? param.split('=')[0] : param); });
      }
    };
    ['protocol', 'auth', 'port', 'hash'].forEach(function (field) {
      Object.defineProperty(url, field, { enumerable: true, get: function () { return split()[field]; }, set: function (v) { set(field, v); } });
    });
    Object.defineProperty(url, 'host', { enumerable: true, get: function () { return split().host.split('.'); }, set: function (v) { set('host', [].concat(v).join('.')); } });
    Object.defineProperty(url, 'path', { enumerable: true, get: function () { return split().path.split('/').slice(1); }, set: function (v) { set('path', '/' + [].concat(v).join('/').replace(/^\//, '')); } });
    return url;
  };
  // A URL given as text, as our own object or as its exported parts.
  var urlText = function (value) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value;
    if (typeof value.raw === 'string') return value.raw;
    if (value.host === undefined || typeof value.getHost === 'function') return String(value);
    var query = enabled(Array.isArray(value.query) ? value.query : []).map(function (entry) { return entry.key + '=' + (entry.value || ''); }).join('&');
    return (value.protocol ? value.protocol + '://' : '') + [].concat(value.host).join('.') + (value.port ? ':' + value.port : '') +
      (value.path ? '/' + [].concat(value.path).join('/').replace(/^\//, '') : '') + (query ? '?' + query : '');
  };
  var enabled = function (list) { return (list || []).filter(function (item) { return !item.disabled; }); };
  var requestUrl = makeUrl(function () { return request.url; }, function (value) { internals.guard(); request.url = value; });

  var upperMethod = {
    enumerable: true,
    get: function () { return request.method.toUpperCase(); },
    set: function (v) { al.request.method = v; }
  };

  var parseBody = function (res) {
    if (res.body === null) return null;
    try { return JSON.parse(res.body); } catch (error) { return res.body; }
  };

  var cookiesOf = function (url) { return JSON.parse(__cookies(JSON.stringify({ op: 'list', url: al.variables.replaceIn(urlText(url)) }))); };
  var cookieList = function (read) {
    return makeList({ separator: '=', itemSeparator: '; ', read: function () { return toPairs(read()); } });
  };
  // Runs `work` and answers through a callback, a promise or both.
  var answer = function (work, callback) {
    var promise = new Promise(function (resolve) { resolve(work()); });
    if (typeof callback !== 'function') return promise;
    promise.then(function (value) { __loop.guard(callback, [null, value]); }, function (error) { __loop.guard(callback, [error]); });
    return undefined;
  };
  var cookieJar = {
    list: cookiesOf,
    set: function (url, name, value) {
      __cookies(JSON.stringify({ op: 'set', url: al.variables.replaceIn(urlText(url)), name: String(name), value: String(value) }));
      return { name: String(name), key: String(name), value: String(value) };
    },
    remove: function (url, name) {
      __cookies(JSON.stringify({ op: 'remove', url: al.variables.replaceIn(urlText(url)), name: name === undefined ? null : String(name) }));
    }
  };

  var multipart = function (fields) {
    var boundary = '----alcy' + Math.random().toString(16).slice(2) + Date.now().toString(16);
    var text = fields.map(function (field) {
      if (field.type === 'file' || field.src) unsupported('sendRequest com arquivo');
      return '--' + boundary + '\r\nContent-Disposition: form-data; name="' + String(field.key).replace(/"/g, '%22') + '"\r\n\r\n' + field.value + '\r\n';
    }).join('');
    return { type: 'multipart/form-data; boundary=' + boundary, text: text + '--' + boundary + '--\r\n' };
  };
  var formText = function (fields) {
    return fields.map(function (field) {
      return encodeURIComponent(field.key) + '=' + encodeURIComponent(field.value === undefined || field.value === null ? '' : al.variables.replaceIn(field.value));
    }).join('&');
  };
  // The body of a request object, as text and content type.
  var bodyText = function (body) {
    if (body === undefined || body === null) return { text: '' };
    if (typeof body === 'string') return { text: body };
    switch (body.mode) {
      case undefined: return { text: JSON.stringify(body), type: 'application/json' };
      case 'none': return { text: '' };
      case 'raw': {
        var raw = typeof body.raw === 'string' ? body.raw : JSON.stringify(body.raw === undefined ? '' : body.raw);
        var language = body.options && body.options.raw && body.options.raw.language;
        return { text: raw, type: language === 'json' || typeof body.raw === 'object' ? 'application/json' : undefined };
      }
      case 'urlencoded': {
        var form = body.urlencoded;
        if (typeof form === 'string') return { text: form, type: 'application/x-www-form-urlencoded' };
        if (!Array.isArray(form)) form = Object.keys(form || {}).map(function (name) { return { key: name, value: form[name] }; });
        return { text: formText(enabled(form)), type: 'application/x-www-form-urlencoded' };
      }
      case 'formdata': return multipart(enabled(body.formdata));
      case 'graphql': {
        var graphql = body.graphql || {};
        var variables = graphql.variables;
        if (typeof variables === 'string') variables = variables.trim() ? JSON.parse(variables) : undefined;
        return { text: JSON.stringify({ query: graphql.query, operationName: graphql.operationName, variables: variables }), type: 'application/json' };
      }
      default: return unsupported("corpo no modo '" + body.mode + "'");
    }
  };

  return {
    host: internals.host, internals: internals, request: request, strict: strict, blocked: blocked, unsupported: unsupported,
    makeList: makeList, requestHeaders: requestHeaders, responseHeaders: responseHeaders, requestUrl: requestUrl, urlText: urlText, upperMethod: upperMethod,
    parseBody: parseBody, cookieList: cookieList, cookieJar: cookieJar, answer: answer, bodyText: bodyText,
    // Scope shared by the collection and kept between sends: what other tools call globals.
    globals: internals.host.collection ? al.collection : al.runtime
  };
})
