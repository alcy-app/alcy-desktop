// Bruno's `bru`, `req` and `res`.
(function (al, sdk) {
  var host = sdk.host;
  var internals = sdk.internals;
  var request = sdk.request;
  var globals = sdk.globals;

  var getRequestBody = function (options) {
    if (options && options.raw) return request.body;
    try { return JSON.parse(request.body); } catch (error) { return request.body; }
  };
  var req = {
    getUrl: function () { return request.url; },
    setUrl: function (url) { al.request.url = url; },
    getHost: function () { return sdk.requestUrl.getHost(); },
    getPath: function () { return sdk.requestUrl.getPath(); },
    getQueryString: function () { return sdk.requestUrl.getQueryString(); },
    getMethod: function () { return request.method.toUpperCase(); },
    setMethod: function (method) { al.request.method = method; },
    getName: function () { return host.info.requestName; },
    getTags: function () { return []; },
    getHeader: function (name) { return al.request.headers.get(name); },
    getHeaders: function () { return al.request.headers.toObject(); },
    setHeader: function (name, value) { al.request.headers.set(name, value); },
    setHeaders: function (values) { al.request.headers.setAll(values); },
    deleteHeader: function (name) { al.request.headers.remove(name); },
    deleteHeaders: function (names) { names.forEach(function (name) { al.request.headers.remove(name); }); },
    headerList: sdk.requestHeaders,
    getBody: getRequestBody,
    setBody: function (value) { al.request.setBody(value); },
    getExecutionMode: function () { return host.info.runner ? 'runner' : 'standalone'; }
  };
  ['getPathParams', 'getAuthMode', 'setMaxRedirects', 'getTimeout', 'setTimeout', 'onFail', 'disableParsingResponseJson'].forEach(function (name) {
    req[name] = function () { return sdk.unsupported('req.' + name); };
  });
  Object.defineProperties(req, {
    url: { enumerable: true, get: req.getUrl, set: req.setUrl },
    method: sdk.upperMethod,
    headers: { enumerable: true, get: req.getHeaders, set: function (values) { al.request.headers.removeAll(); al.request.headers.setAll(values); } },
    body: { enumerable: true, get: function () { return getRequestBody(); }, set: req.setBody },
    name: { enumerable: true, get: req.getName }
  });

  var res;
  if (host.response) {
    var raw = host.response;
    var data = sdk.parseBody(raw);
    var headers = {};
    raw.headers.forEach(function (h) { headers[h.name.toLowerCase()] = h.value; });
    // `res('items[0].id')` reads a path of the body.
    res = function (path) {
      return String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce(function (node, part) {
        return node === undefined || node === null ? undefined : node[part];
      }, data);
    };
    var values = {
      status: raw.status, statusText: raw.statusText || '', headers: headers, responseTime: raw.time,
      url: raw.url || request.url, headerList: sdk.responseHeaders(raw)
    };
    Object.keys(values).forEach(function (name) { Object.defineProperty(res, name, { enumerable: true, value: values[name] }); });
    Object.defineProperty(res, 'body', { enumerable: true, get: function () { return data; }, set: function (v) { data = v; } });
    res.getStatus = function () { return res.status; };
    res.getStatusText = function () { return res.statusText; };
    res.getHeader = function (name) { return headers[String(name).toLowerCase()]; };
    res.getHeaders = function () { return headers; };
    res.getBody = function () { return data; };
    // Seen by the rest of the script; the response shown in the app is untouched.
    res.setBody = function (value) { data = value; };
    res.getUrl = function () { return res.url; };
    res.getResponseTime = function () { return res.responseTime; };
    res.getSize = function () {
      var size = raw.headers.reduce(function (sum, h) { return sum + h.name.length + h.value.length + 4; }, 0);
      return { body: raw.size, headers: size, total: raw.size + size };
    };
  }

  var sendRequest = function (options, callback) {
    if (typeof options === 'string') options = { url: options };
    var promise = al.sendRequest({ url: options.url, method: options.method, headers: options.headers, body: options.data }).then(function (response) {
      var received = {};
      var all = response.headers.toObject();
      Object.keys(all).forEach(function (name) { received[name.toLowerCase()] = all[name]; });
      var result = { status: response.status, statusText: response.statusText, headers: received, data: response.data, body: response.data, responseTime: response.time };
      if (response.status >= 400) {
        var error = new Error('Request failed with status code ' + response.status);
        error.response = result;
        error.status = response.status;
        throw error;
      }
      return result;
    });
    if (typeof callback !== 'function') return promise;
    return promise.then(function (response) { __loop.guard(callback, [null, response]); }, function (error) { __loop.guard(callback, [error, error.response]); });
  };

  var nameOf = function (cookie) { return cookie.key === undefined ? cookie.name : cookie.key; };
  var jar = function () {
    var store = sdk.cookieJar;
    var full = function (cookie) { return { key: cookie.name, name: cookie.name, value: cookie.value }; };
    return {
      setCookie: function (url, name, value, callback) {
        var isObject = name !== null && typeof name === 'object';
        return sdk.answer(function () { if (isObject) store.set(url, nameOf(name), name.value); else store.set(url, name, value); }, isObject ? value : callback);
      },
      setCookies: function (url, list, callback) { return sdk.answer(function () { list.forEach(function (c) { store.set(url, nameOf(c), c.value); }); }, callback); },
      getCookie: function (url, name, callback) { return sdk.answer(function () { var hit = store.list(url).find(function (c) { return c.name === name; }); return hit ? full(hit) : null; }, callback); },
      hasCookie: function (url, name, callback) { return sdk.answer(function () { return store.list(url).some(function (c) { return c.name === name; }); }, callback); },
      getCookies: function (url, callback) { return sdk.answer(function () { return store.list(url).map(full); }, callback); },
      deleteCookie: function (url, name, callback) { return sdk.answer(function () { store.remove(url, name); }, callback); },
      deleteCookies: function (url, callback) { return sdk.answer(function () { store.remove(url); }, callback); },
      clear: function () { return sdk.unsupported('bru.cookies.jar().clear'); }
    };
  };
  var cookies = sdk.cookieList(function () { return host.cookies; });
  cookies.jar = jar;
  ['add', 'upsert'].forEach(function (name) {
    cookies[name] = function (item) { return sdk.answer(function () { sdk.cookieJar.set(request.url, nameOf(item), item.value); }); };
  });
  cookies.remove = cookies.delete = function (name) { return sdk.answer(function () { sdk.cookieJar.remove(request.url, name); }); };
  cookies.clear = function () { return sdk.answer(function () { sdk.cookieJar.remove(request.url); }); };

  var iteration = internals.iteration;
  var bru = {
    getEnvName: function () { return host.info.environmentName; },
    getCollectionName: function () { return host.info.path[0]; },
    getRequestVar: function (name) { return al.variables.get(name); },
    interpolate: function (value) {
      return value !== null && typeof value === 'object' ? JSON.parse(al.variables.replaceIn(JSON.stringify(value))) : al.variables.replaceIn(value);
    },
    setNextRequest: al.execution.setNextRequest,
    sendRequest: sendRequest,
    sleep: function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); },
    isSafeMode: function () { return true; },
    cookies: cookies,
    runner: {
      setNextRequest: al.execution.setNextRequest,
      skipRequest: al.execution.skipRequest,
      stopExecution: al.execution.stopRun,
      iterationIndex: iteration.index,
      totalIterations: iteration.count,
      iterationData: {
        has: function (name) { return Object.prototype.hasOwnProperty.call(iteration.data, String(name)); },
        get: function (name) { return name === undefined ? Object.assign({}, iteration.data) : iteration.data[String(name)]; },
        stringify: function () { return JSON.stringify(iteration.data); },
        unset: function (name) { delete iteration.data[String(name)]; }
      }
    }
  };
  var addScope = function (label, scope) {
    bru['has' + label + 'Var'] = function (name) { return scope.has(name); };
    bru['get' + label + 'Var'] = function (name) { return scope.get(name); };
    bru['set' + label + 'Var'] = function (name, value) { scope.set(name, value); };
    bru['delete' + label + 'Var'] = function (name) { scope.unset(name); };
    bru['getAll' + label + 'Vars'] = function () { return scope.toObject(); };
    bru['deleteAll' + label + 'Vars'] = function () { scope.clear(); };
  };
  addScope('Env', al.environment);
  addScope('GlobalEnv', globals);
  addScope('Collection', al.collection);
  addScope('Folder', al.folder);
  addScope('', al.runtime);
  ['getProcessEnv', 'getOauth2CredentialVar', 'resetOauth2Credential', 'getSecretVar', 'cwd', 'runRequest', 'getTestResults', 'getAssertionResults', 'visualize'].forEach(function (name) {
    bru[name] = function () { return sdk.unsupported('bru.' + name); };
  });
  return { bru: sdk.strict('bru', bru), req: sdk.strict('req', req), res: res };
})
