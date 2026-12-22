// `pm`, the legacy `postman` globals and `insomnia`, which follows `pm`.
(function (al, sdk, tool) {
  var host = sdk.host;
  var internals = sdk.internals;
  var request = sdk.request;
  var insomnia = tool === 'insomnia';
  var root = insomnia ? 'insomnia' : 'pm';

  var scope = function (api, name) {
    var out = {};
    ['get', 'set', 'has', 'unset', 'clear', 'toObject'].forEach(function (method) {
      if (api[method]) out[method] = function () { return api[method].apply(api, arguments); };
    });
    out.replaceIn = function (text) {
      if (text !== null && typeof text === 'object') return JSON.parse(al.variables.replaceIn(JSON.stringify(text)));
      return al.variables.replaceIn(text);
    };
    out.toJSON = out.toObject;
    out.name = name;
    return out;
  };

  var body = {
    get mode() { return 'raw'; },
    get raw() { return request.body; },
    set raw(value) { al.request.body = value; },
    toString: function () { return request.body; },
    isEmpty: function () { return request.body === ''; },
    update: function (value) {
      var next = sdk.bodyText(value);
      al.request.body = next.text;
      if (next.type && !sdk.requestHeaders.has('Content-Type')) sdk.requestHeaders.add({ key: 'Content-Type', value: next.type });
    }
  };
  ['urlencoded', 'formdata', 'file', 'graphql'].forEach(function (mode) {
    Object.defineProperty(body, mode, { get: function () { return sdk.unsupported(root + '.request.body.' + mode); } });
  });
  var requestApi = {
    headers: sdk.requestHeaders,
    addHeader: function (header, value) { sdk.requestHeaders.add(header, value); },
    upsertHeader: function (header) { sdk.requestHeaders.upsert(header); },
    removeHeader: function (header) { sdk.requestHeaders.remove(header); },
    getHeaders: function () { return sdk.requestHeaders.toObject(); },
    addQueryParams: function (params) { sdk.requestUrl.addQueryParams(params); },
    removeQueryParams: function (params) { sdk.requestUrl.removeQueryParams(params); },
    get id() { return host.info.requestId; },
    get name() { return host.info.requestName; },
    toJSON: function () { return { url: request.url, method: request.method.toUpperCase(), header: sdk.requestHeaders.toJSON(), body: { mode: 'raw', raw: request.body } }; }
  };
  Object.defineProperty(requestApi, 'method', sdk.upperMethod);
  Object.defineProperty(requestApi, 'url', { enumerable: true, get: function () { return sdk.requestUrl; }, set: function (v) { sdk.requestUrl.update(v); } });
  Object.defineProperty(requestApi, 'body', { enumerable: true, get: function () { return body; }, set: function (v) { body.update(v); } });
  ['auth', 'proxy', 'certificate'].forEach(function (field) {
    var refuse = function () { return sdk.unsupported(root + '.request.' + field); };
    Object.defineProperty(requestApi, field, { get: refuse, set: refuse });
  });

  var makeResponse = function (res) {
    var base = internals.makeResponse(res);
    var response = {
      code: base.status, status: base.statusText, responseTime: base.time, responseSize: base.size,
      headers: sdk.responseHeaders(res),
      cookies: sdk.cookieList(function () { return res.cookies || []; }),
      text: function () { return base.text(); },
      json: function (reviver) { return JSON.parse(base.text(), reviver); },
      reason: function () { return base.statusText; },
      size: function () { return { body: base.size, header: 0, total: base.size }; },
      mime: function () { return { type: base.headers.get('content-type') }; },
      get body() { return base.body; },
      get stream() { return sdk.unsupported('response.stream'); },
      toJSON: function () { return { code: base.status, status: base.statusText, header: response.headers.toJSON(), body: base.body, responseTime: base.time }; }
    };
    response.to = internals.assertions(base, false);
    return response;
  };

  var rawResponse = function (response) {
    var headers = response.headers.toObject();
    return {
      status: response.status, statusText: response.statusText, time: response.time, size: response.size, url: response.url, body: response.body,
      headers: Object.keys(headers).map(function (name) { return { name: name, value: headers[name] }; })
    };
  };
  var applyAuth = function (auth, headers) {
    var values = {};
    var list = auth[auth.type] || [];
    if (Array.isArray(list)) list.forEach(function (entry) { values[entry.key] = entry.value; }); else values = list;
    if (auth.type === 'bearer') headers.upsert({ key: 'Authorization', value: 'Bearer ' + values.token });
    else if (auth.type === 'basic') headers.upsert({ key: 'Authorization', value: 'Basic ' + btoa(al.variables.replaceIn(values.username + ':' + values.password)) });
    else if (auth.type === 'apikey' && values.in !== 'query') headers.upsert({ key: values.key, value: values.value });
    else if (auth.type !== 'noauth') sdk.unsupported("sendRequest com autenticação '" + auth.type + "'");
  };
  var sendRequest = function (input, callback) {
    var options = typeof input === 'string' || typeof input.getHost === 'function' ? { url: input } : input;
    var content = sdk.bodyText(options.body);
    var source = options.header === undefined ? options.headers : options.header;
    if (Array.isArray(source)) source = source.filter(function (header) { return !header.disabled; });
    var pairs = [];
    var headers = sdk.makeList({ ignoreCase: true, separator: ': ', itemSeparator: '\n', read: function () { return pairs; }, write: function (next) { pairs = next; } });
    headers.populate(source);
    if (options.auth) applyAuth(options.auth, headers);
    if (content.type && !headers.has('Content-Type')) headers.add({ key: 'Content-Type', value: content.type });
    var promise = al.sendRequest({ url: sdk.urlText(options.url), method: options.method, headers: headers.toJSON(), body: content.text })
      .then(function (response) { return makeResponse(rawResponse(response)); });
    if (typeof callback !== 'function') return promise;
    promise.then(function (response) { __loop.guard(callback, [null, response]); }, function (error) { __loop.guard(callback, [error, undefined]); });
    return undefined;
  };

  var cookies = sdk.cookieList(function () { return host.cookies; });
  cookies.jar = function () {
    var jar = sdk.cookieJar;
    return {
      set: function (url, cookie, value, callback) {
        var isObject = cookie !== null && typeof cookie === 'object';
        if (isObject || typeof value === 'function') callback = value;
        return sdk.answer(function () {
          if (isObject) return jar.set(url, cookie.name === undefined ? cookie.key : cookie.name, cookie.value);
          if (typeof value === 'function' || value === undefined) {
            var at = cookie.indexOf('=');
            return jar.set(url, cookie.slice(0, at), cookie.slice(at + 1).split(';')[0]);
          }
          return jar.set(url, cookie, value);
        }, callback);
      },
      get: function (url, name, callback) {
        return sdk.answer(function () { var hit = jar.list(url).find(function (c) { return c.name === name; }); return hit ? hit.value : undefined; }, callback);
      },
      getAll: function (url, options, callback) { return sdk.answer(function () { return jar.list(url); }, typeof options === 'function' ? options : callback); },
      unset: function (url, name, callback) { return sdk.answer(function () { jar.remove(url, name); }, callback); },
      clear: function (url, callback) { return sdk.answer(function () { jar.remove(url); }, callback); }
    };
  };

  var data = internals.iteration.data;
  var globals = scope(sdk.globals, 'Globals');
  var location = al.execution.location.slice();
  location.current = location[location.length - 1];
  var test = function (name, fn) { al.test(name, fn); return api; };
  test.skip = function () { return api; };
  test.index = function () { return 0; };
  var api = {
    info: {
      eventName: host.phase === 'postResponse' ? 'test' : 'prerequest',
      iteration: internals.iteration.index, iterationCount: internals.iteration.count,
      requestName: host.info.requestName, requestId: host.info.requestId
    },
    environment: scope(al.environment, host.info.environmentName),
    collectionVariables: scope(insomnia ? al.environment : al.collection, ''),
    globals: globals,
    variables: scope(al.variables, ''),
    iterationData: {
      get: function (name) { return data[String(name)]; },
      has: function (name) { return Object.prototype.hasOwnProperty.call(data, String(name)); },
      set: function (name, value) { data[String(name)] = String(value); },
      unset: function (name) { delete data[String(name)]; },
      toObject: function () { return Object.assign({}, data); },
      toJSON: function () { return Object.assign({}, data); }
    },
    request: requestApi,
    // Only response scripts have it, as `if (pm.response)` expects.
    response: host.response ? makeResponse(Object.assign({ cookies: host.cookies }, host.response)) : undefined,
    cookies: cookies,
    test: test,
    expect: al.expect,
    sendRequest: sendRequest,
    require: require,
    execution: {
      setNextRequest: al.execution.setNextRequest,
      skipRequest: al.execution.skipRequest,
      runRequest: function () { return sdk.unsupported(root + '.execution.runRequest'); },
      location: location
    },
    setNextRequest: al.execution.setNextRequest,
    vault: sdk.blocked(root + '.vault', ['get', 'set', 'unset']),
    // Only changes what the source tool shows, so the script goes on.
    visualizer: {
      set: function () { al.console.log(root + '.visualizer não é exibido no Alcy'); },
      clear: function () {}
    }
  };
  if (insomnia) {
    api.baseEnvironment = api.environment;
    api.baseGlobals = globals;
    var parent = function () { return host.folder ? { environment: scope(al.folder, '') } : undefined; };
    api.parentFolders = { get: parent, getById: parent, getByName: parent, getEnvironments: function () { return host.folder ? [parent().environment] : []; } };
  }
  if (tool !== 'postman-legacy') return sdk.strict(root, api);

  // The names the old sandbox gave scripts without `pm`.
  var tests = {};
  internals.onEnd(function () { Object.keys(tests).forEach(function (name) { internals.addTest(name, tests[name]); }); });
  var res = host.response;
  var headerObject = function (list) { var out = {}; list.forEach(function (h) { out[h.name] = h.value; }); return out; };

  // Elements become objects, repeated ones arrays, attributes `$`, text `_`.
  var parseXml = function (text) {
    var token = /<!\[CDATA\[(?<cdata>[\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<(?<end>\/?)(?<name>[^\s\/>]+)(?<attrs>(?:"[^"]*"|'[^']*'|[^>"'\/]|\/(?!>))*)(?<empty>\/?)>|(?<text>[^<]+)/g;
    var entity = function (s) {
      return s.replace(/&(?:#x([\da-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, function (_, hex, dec, name) {
        return name ? { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name.toLowerCase()] : String.fromCodePoint(parseInt(hex || dec, hex ? 16 : 10));
      });
    };
    var top = { children: {}, text: '' };
    var stack = [top];
    var close = function () {
      var node = stack.pop();
      var value = node.children;
      var content = node.text.trim();
      if (node.attributes) value.$ = node.attributes;
      if (!Object.keys(value).length) value = content; else if (content) value._ = content;
      var into = stack[stack.length - 1].children;
      if (Object.prototype.hasOwnProperty.call(into, node.name)) into[node.name] = [].concat(into[node.name], [value]);
      else into[node.name] = value;
    };
    var match;
    while ((match = token.exec(text))) {
      var part = match.groups;
      var current = stack[stack.length - 1];
      if (part.cdata !== undefined) current.text += part.cdata;
      else if (part.text !== undefined) current.text += entity(part.text);
      else if (part.name !== undefined) {
        if (part.end) { if (stack.length > 1) close(); continue; }
        var node = { name: part.name, children: {}, text: '' };
        part.attrs.replace(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, function (_, name, double, single) {
          node.attributes = node.attributes || {};
          node.attributes[name] = entity(double === undefined ? single : double);
        });
        stack.push(node);
        if (part.empty) close();
      }
    }
    while (stack.length > 1) close();
    return top.children;
  };

  return {
    tests: tests,
    responseBody: res ? res.body : undefined,
    responseCode: res ? { code: res.status, name: res.statusText, detail: res.statusText } : undefined,
    responseHeaders: res ? headerObject(res.headers) : undefined,
    responseTime: res ? res.time : undefined,
    responseCookies: host.cookies,
    environment: al.environment.toObject(),
    globals: sdk.globals.toObject(),
    data: Object.assign({}, data),
    iteration: internals.iteration.index,
    request: { url: request.url, method: request.method.toUpperCase(), headers: headerObject(request.headers), data: request.body, name: host.info.requestName, id: host.info.requestId },
    xml2Json: parseXml,
    postman: sdk.strict('postman', {
      setEnvironmentVariable: function (name, value) { al.environment.set(name, value); },
      getEnvironmentVariable: function (name) { return al.environment.get(name); },
      clearEnvironmentVariable: function (name) { al.environment.unset(name); },
      clearEnvironmentVariables: function () { al.environment.clear(); },
      setGlobalVariable: function (name, value) { sdk.globals.set(name, value); },
      getGlobalVariable: function (name) { return sdk.globals.get(name); },
      clearGlobalVariable: function (name) { sdk.globals.unset(name); },
      clearGlobalVariables: function () { sdk.globals.clear(); },
      getResponseHeader: function (name) { return al.response.headers.get(name); },
      getResponseCookie: function (name) { var hit = cookies.one(name); return hit ? { name: hit.key, value: hit.value } : undefined; },
      setNextRequest: al.execution.setNextRequest
    })
  };
})
