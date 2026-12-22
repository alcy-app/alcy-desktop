var al = (function (host) {
  var logs = [];
  var loadAsset = function (name) { return (0, eval)(__scriptAsset(name)); };
  var changed = [];
  var changedCollection = [];
  var changedFolder = [];
  var tests = [];
  var request = host.request;
  var headerIndex = function (name) {
    var lower = String(name).toLowerCase();
    for (var i = 0; i < request.headers.length; i++) {
      if (request.headers[i].name.toLowerCase() === lower) return i;
    }
    return -1;
  };
  // Postman passes headers and query params as one { key, value } object.
  var keyed = function (name, value) {
    return name !== null && typeof name === 'object' ? [name.key, name.value] : [name, value];
  };
  var readOnly = host.phase === 'postResponse';
  var guard = function () {
    if (readOnly) throw new Error('al.request é somente leitura no script de pós-resposta');
  };
  var requestApi = {
    get url() { return request.url; },
    set url(v) { guard(); request.url = String(v); },
    get method() { return request.method; },
    set method(v) { guard(); request.method = String(v).toLowerCase(); },
    get body() { return request.body; },
    set body(v) { guard(); request.body = String(v); },
    /** The body parsed as JSON when it is JSON, its text otherwise. */
    get data() { try { return JSON.parse(request.body); } catch (e) { return request.body; } },
    query: {
      get: function (name) { var query=request.url.split('?')[1]||''; query=query.split('#')[0]; var parts=query.split('&'); for(var i=0;i<parts.length;i++){var pair=parts[i].split('=');if(decodeURIComponent(pair[0])===String(name))return decodeURIComponent(pair.slice(1).join('='));} return undefined; },
      has: function (name) { return this.get(name) !== undefined; },
      set: function (name, value) { guard(); var pair=keyed(name, value); name=pair[0]; value=pair[1]; this.remove(name); var hash=''; var hashAt=request.url.indexOf('#'); if(hashAt>=0){hash=request.url.slice(hashAt);request.url=request.url.slice(0,hashAt);} request.url += (request.url.indexOf('?')>=0?'&':'?')+encodeURIComponent(String(name))+'='+encodeURIComponent(String(value)); request.url+=hash; },
      add: function (name, value) { guard(); var o=name; if(typeof o==='object'){for(var k in o)this.set(k,o[k]);}else this.set(name,value); },
      remove: function (name) { guard(); var hash=''; var hashAt=request.url.indexOf('#'); if(hashAt>=0){hash=request.url.slice(hashAt);request.url=request.url.slice(0,hashAt);} var pieces=request.url.split('?'); if(pieces.length<2)return; var kept=pieces[1].split('&').filter(function(p){return decodeURIComponent(p.split('=')[0])!==String(name);}); request.url=pieces[0]+(kept.length?'?'+kept.join('&'):'')+hash; },
      toObject: function () { var o={}; var query=request.url.split('?')[1]||''; query.split('#')[0].split('&').forEach(function(p){if(!p)return;var pair=p.split('=');o[decodeURIComponent(pair[0])]=decodeURIComponent(pair.slice(1).join('='));}); return o; }
    },
    headers: {
      get: function (name) {
        var i = headerIndex(name);
        return i < 0 ? undefined : request.headers[i].value;
      },
      set: function (name, value) {
        guard();
        var pair = keyed(name, value);
        var i = headerIndex(pair[0]);
        if (i < 0) request.headers.push({ name: String(pair[0]), value: String(pair[1]) });
        else request.headers[i].value = String(pair[1]);
      },
      add: function (name, value) {
        guard(); var pair = keyed(name, value);
        request.headers.push({ name: String(pair[0]), value: String(pair[1]) });
      },
      remove: function (name) {
        guard(); var i; while ((i = headerIndex(name)) >= 0) request.headers.splice(i, 1);
      },
      has: function (name) { return headerIndex(name) >= 0; },
      toObject: function () { var o = {}; for (var i=0;i<request.headers.length;i++) o[request.headers[i].name]=request.headers[i].value; return o; },
      setAll: function (values) { guard(); for (var k in values) this.set(k, values[k]); },
      removeAll: function () { guard(); request.headers.splice(0, request.headers.length); }
    },
    getUrl: function () { return request.url; }, setUrl: function (v) { requestApi.url = v; },
    getMethod: function () { return request.method; }, setMethod: function (v) { requestApi.method = v; },
    getBody: function () { return request.body; }, setBody: function (v) { requestApi.body = typeof v === 'string' ? v : JSON.stringify(v); },
    json: function () { return JSON.parse(request.body); },
    setJson: function (v) { requestApi.body = JSON.stringify(v); }
  };
  if (request.grpc) {
    requestApi.grpc = {
      get service() { return request.grpc.service; },
      set service(v) { guard(); request.grpc.service = String(v); },
      get method() { return request.grpc.method; },
      set method(v) { guard(); request.grpc.method = String(v); },
      get message() { return JSON.parse(request.body); },
      set message(v) { guard(); request.body = JSON.stringify(v); },
      metadata: requestApi.headers
    };
  }
  if (request.websocket) {
    requestApi.websocket = {
      get subprotocols() { return request.websocket.subprotocols.slice(); },
      set subprotocols(v) {
        guard();
        request.websocket.subprotocols = (Array.isArray(v) ? v : [v]).map(function (item) { return String(item); });
      },
      get message() { return request.body; },
      set message(v) { guard(); request.body = typeof v === 'string' ? v : JSON.stringify(v); }
    };
  }
  var responseApi;
  // The response object of `al.response` and of `al.sendRequest`.
  var makeResponse = function (res) {
    var parsed;
    var isParsed = false;
    return {
      status: res.status,
      statusText: res.statusText || '', time: res.time, size: res.size || (res.body ? res.body.length : 0),
      url: res.url || request.url, body: res.body,
      getStatus: function () { return this.status; }, getStatusText: function () { return this.statusText; },
      getTime: function () { return this.time; }, getSize: function () { return this.size; },
      getUrl: function () { return this.url; }, getBody: function () { return this.body; },
      headers: {
        get: function (name) {
          var lower = String(name).toLowerCase();
          for (var i = 0; i < res.headers.length; i++) {
            if (res.headers[i].name.toLowerCase() === lower) return res.headers[i].value;
          }
          return undefined;
        },
        has: function (name) { return this.get(name) !== undefined; },
        toObject: function () { var o={}; for(var i=0;i<res.headers.length;i++)o[res.headers[i].name]=res.headers[i].value; return o; }
      },
      text: function () {
        if (res.body === null) throw new Error('a resposta é binária e não pode ser lida como texto');
        return res.body;
      },
      // Parse anew on each call so scripts can mutate their copy without affecting later json() results.
      json: function () { return JSON.parse(this.text()); },
      /** The body parsed as JSON when it is JSON, its text otherwise. Parsed once. */
      get data() {
        if (!isParsed) {
          try { parsed = JSON.parse(res.body); } catch (e) { parsed = res.body; }
          isParsed = true;
        }
        return parsed;
      }
    };
  };
  if (host.response) responseApi = makeResponse(host.response);
  if (responseApi && host.response.grpc) responseApi.grpc = host.response.grpc;
  if (responseApi && host.response.websocket) responseApi.websocket = host.response.websocket;
  // Null vars means missing scope: get returns undefined, set throws.
  var makeScope = function (vars, changedNames, missing) {
    return {
      get: function (name) {
        if (!vars) return undefined;
        var v = vars[String(name)];
        return v === undefined ? undefined : v;
      },
      set: function (name, value) {
        if (!vars) throw new Error(missing);
        name = String(name);
        vars[name] = typeof value === 'string' ? value : JSON.stringify(value);
        if (changedNames.indexOf(name) < 0) {
          if (changedNames.length >= 10000) throw new Error('limite de alterações do script excedido');
          changedNames.push(name);
        }
      },
      has: function (name) { return !!vars && Object.prototype.hasOwnProperty.call(vars, String(name)); },
      unset: function (name) {
        if (!vars) throw new Error(missing);
        name = String(name); delete vars[name];
        if (changedNames.indexOf(name) < 0) changedNames.push(name);
      },
      clear: function () {
        if (!vars) throw new Error(missing);
        var keys = Object.keys(vars); for (var i = 0; i < keys.length; i++) this.unset(keys[i]);
      },
      toObject: function () { var copy = {}; if (vars) for (var k in vars) copy[k] = vars[k]; return copy; },
      replaceIn: function (text) {
        return String(text).replace(/\{\{([^}]+)\}\}/g, function (_, name) {
          var value = vars && vars[String(name).trim()]; return value === undefined ? _ : value;
        });
      }
    };
  };
  var environmentApi = makeScope(host.environment, changed, null);
  var collectionApi = makeScope(host.collection, changedCollection,
    'al.collection: a requisição não está salva em uma coleção');
  var folderApi = makeScope(host.folder, changedFolder,
    'al.folder: a requisição não está em uma pasta');
  var format = function (v) {
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  };
  var show = function (v) {
    if (v === undefined) return 'undefined';
    if (typeof v === 'function') return 'function';
    try {
      var s = JSON.stringify(v);
      return s === undefined ? String(v) : s;
    } catch (e) { return String(v); }
  };
  var deepEqual = function (a, b) {
    if (a === b) return true;
    if (typeof a === 'number' && typeof b === 'number' && a !== a && b !== b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var ka = Object.keys(a);
    var kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var i = 0; i < ka.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(b, ka[i])) return false;
      if (!deepEqual(a[ka[i]], b[ka[i]])) return false;
    }
    return true;
  };
  var readPath = function (target, path) {
    var parts = Array.isArray(path)
      ? path
      : String(path).replace(/\[(\d+)\]/g, '.$1').split('.');
    var current = target;
    for (var i = 0; i < parts.length; i++) {
      if (current === null || current === undefined) return { found: false };
      var boxed = Object(current);
      if (!(parts[i] in boxed)) return { found: false };
      current = boxed[parts[i]];
    }
    return { found: true, value: current };
  };
  var assertionError = function (message) {
    var error = new Error(message);
    error.name = 'AssertionError';
    return error;
  };
  // Chai plus Alcy's own matchers, parsed only by scripts that assert.
  var expectFn;
  var makeExpect = function (actual, message) {
    if (!expectFn) expectFn = loadAsset('expect')({ show: show, deepEqual: deepEqual, readPath: readPath, chai: require('chai') });
    return expectFn(actual, message);
  };
  var makeResponseAssertions = function (responseApi, negated) {
    var check = function (pass, message) {
      if (pass === negated) throw assertionError((negated ? 'não esperado ' : 'esperado ') + message);
    };
    var assertions = {
      status: function (expected) {
        var actual = typeof expected === 'number' ? responseApi.status : responseApi.statusText;
        check(actual === expected, 'status ' + show(expected) + ', recebido ' + show(actual));
      },
      statusCode: function (expected) { check(responseApi.status === expected, 'status ' + show(expected) + ', recebido ' + show(responseApi.status)); },
      statusText: function (expected) { check(responseApi.statusText === expected, 'status ' + show(expected) + ', recebido ' + show(responseApi.statusText)); },
      responseTime: Object.defineProperties({}, {
        below: { value: function (n) { check(responseApi.time < n, 'tempo abaixo de ' + show(n) + ', recebido ' + show(responseApi.time)); } },
        above: { value: function (n) { check(responseApi.time > n, 'tempo acima de ' + show(n) + ', recebido ' + show(responseApi.time)); } }
      }),
      jsonSchema: function (schema) {
        var problem = loadAsset('json-schema')(schema, responseApi.json());
        check(problem === null, 'JSON no formato do schema' + (problem ? ': ' + problem : ''));
      },
      header: function (name, value) {
        var actual = responseApi.headers.get(name);
        var pass = actual !== undefined && (arguments.length < 2 || actual === String(value));
        check(pass, 'cabeçalho ' + show(name) + (arguments.length < 2 ? '' : ' igual a ' + show(value)) + ', recebido ' + show(actual));
      },
      body: function (expected) {
        var actual = responseApi.body;
        var pass = arguments.length === 0 ? !!actual : expected instanceof RegExp ? expected.test(String(actual)) : actual === expected;
        check(pass, 'corpo ' + (arguments.length === 0 ? 'preenchido' : show(expected)) + ', recebido ' + show(actual));
      },
      jsonBody: function (path, value) {
        var parsed = responseApi.json();
        if (arguments.length === 0) return;
        var result = readPath(parsed, path);
        var pass = result.found && (arguments.length < 2 || deepEqual(result.value, value));
        check(pass, 'JSON com ' + show(path) + (arguments.length < 2 ? '' : ' igual a ' + show(value)));
      }
    };
    var statusRanges = { info: [100, 199], success: [200, 299], redirection: [300, 399], clientError: [400, 499], serverError: [500, 599], error: [400, 599], ok: [200, 200], accepted: [202, 202], badRequest: [400, 400], unauthorized: [401, 401], forbidden: [403, 403], notFound: [404, 404], rateLimited: [429, 429] };
    Object.keys(statusRanges).forEach(function (name) {
      Object.defineProperty(assertions, name, { get: function () {
        var range = statusRanges[name];
        check(responseApi.status >= range[0] && responseApi.status <= range[1], 'resposta ' + name + ', recebido status ' + responseApi.status);
        return assertions;
      } });
    });
    Object.defineProperty(assertions, 'withBody', { get: function () { check(!!responseApi.body, 'resposta com corpo'); return assertions; } });
    Object.defineProperty(assertions, 'json', { get: function () { responseApi.json(); return assertions; } });
    assertions.to = assertions.be = assertions.have = assertions;
    if (!negated) assertions.not = makeResponseAssertions(responseApi, true);
    return assertions;
  };
  if (responseApi) responseApi.to = makeResponseAssertions(responseApi, false);
  var iteration = host.iteration;
  var localVariables = host.local;
  var runtimeVariables = host.runtime;
  var localScope = makeScope(localVariables, [], null);
  // The dynamic variables that also resolve in the request fields.
  var dynamicValue = function (name) {
    switch (name) {
      case 'guid': case 'randomUUID': return require('uuid').v4();
      case 'timestamp': return String(Math.floor(Date.now() / 1000));
      case 'isoTimestamp': return new Date().toISOString();
      case 'randomInt': return String(Math.floor(Math.random() * 1001));
      default: return undefined;
    }
  };
  var variablesApi = {
    get: function (name) {
      if (localScope.has(name)) return localScope.get(name);
      if (Object.prototype.hasOwnProperty.call(iteration.data, String(name))) return iteration.data[String(name)];
      if (runtimeApi.has(name)) return runtimeApi.get(name);
      if (folderApi.has(name)) return folderApi.get(name);
      if (collectionApi.has(name)) return collectionApi.get(name);
      return environmentApi.get(name);
    },
    set: localScope.set, has: function (name) { return this.get(name) !== undefined; },
    unset: localScope.unset, clear: localScope.clear, toObject: function () {
      var result = environmentApi.toObject(); var layers = [collectionApi.toObject(), folderApi.toObject(), runtimeApi.toObject(), iteration.data, localScope.toObject()];
      for (var i=0;i<layers.length;i++) for(var key in layers[i]) result[key]=layers[i][key]; return result;
    },
    replaceIn: function (text) { var self=this; return String(text).replace(/\{\{([^}]+)\}\}/g, function (_, name) { name = String(name).trim(); var value = name.charAt(0) === '$' ? dynamicValue(name.slice(1)) : self.get(name); return value === undefined ? _ : value; }); }
  };
  var runtimeApi = makeScope(runtimeVariables, [], null);
  var api = {
    request: requestApi,
    environment: environmentApi,
    collection: collectionApi,
    folder: folderApi,
    variables: variablesApi, runtime: runtimeApi,
    info: { phase: host.phase, iteration: iteration.index, iterationCount: iteration.count },
    iteration: { index: iteration.index, count: iteration.count },
    iterationData: {
      get: function (name) {
        var v = iteration.data[String(name)];
        return v === undefined ? undefined : v;
      },
      toObject: function () {
        var copy = {};
        for (var k in iteration.data) copy[k] = iteration.data[k];
        return copy;
      }
    },
    test: function (name, fn) {
      if (tests.length >= 10000) throw new Error('limite de testes do script excedido');
      var entry = { name: String(name), passed: true, message: null };
      var settle = function (error) {
        entry.pending = false;
        if (execution.skip) return;
        if (error === undefined || error === null) return;
        entry.passed = false;
        entry.message = error && error.message !== undefined ? String(error.message) : String(error);
      };
      tests.push(entry);
      try {
        if (typeof fn !== 'function') throw new Error('al.test espera uma função');
        if (fn.length > 0) {
          entry.pending = true;
          fn(settle);
        } else {
          var result = fn();
          if (result && typeof result.then === 'function') {
            entry.pending = true;
            result.then(function () { settle(); }, function (error) { settle(error === undefined ? new Error('promessa rejeitada') : error); });
          }
        }
      } catch (e) { settle(e === undefined || e === null ? new Error(String(e)) : e); }
    },
    expect: function (actual, message) { return makeExpect(actual, message); },
    unsupported: function (name) { throw new Error('API incompatível no sandbox: ' + String(name)); },
    unsupportedCommand: function (name) { return function () { throw new Error('API incompatível no sandbox: ' + String(name)); }; },
    console: { log: function () {
      if (logs.length >= 1000) return;
      var parts = [];
      for (var i = 0; i < arguments.length; i++) parts.push(format(arguments[i]));
      var message = parts.join(' ');
      if (message.length > 16384) message = message.slice(0, 16384) + '…';
      logs.push(message);
    } }
  };
  var execution = { skip: false, stop: false, next: undefined };
  api.info.requestName = host.info.requestName;
  api.info.requestId = host.info.requestId;
  api.execution = {
    /** Skips the send. Nothing after the call runs. */
    skipRequest: function () {
      if (readOnly) throw new Error('al.execution.skipRequest só funciona no script de pré-requisição');
      execution.skip = true;
      throw new Error('requisição ignorada pelo script');
    },
    /** Next request of a collection run, by name or id; null ends the iteration. */
    setNextRequest: function (name) { execution.stop = false; execution.next = name === null || name === undefined ? null : String(name); },
    /** Ends a collection run after this request. */
    stopRun: function () { execution.stop = true; execution.next = null; },
    location: host.info.path.slice()
  };
  api.sendRequest = function (options, callback) {
    var input = typeof options === 'string' ? { url: options } : options || {};
    var fill = function (text) { return variablesApi.replaceIn(text); };
    var headers = [];
    var source = input.headers || {};
    if (Array.isArray(source)) source.forEach(function (h) { headers.push({ name: String(h.name || h.key), value: fill(h.value) }); });
    else for (var name in source) headers.push({ name: name, value: fill(source[name]) });
    var body = input.body === undefined || input.body === null ? '' : typeof input.body === 'string' ? input.body : JSON.stringify(input.body);
    if (body && typeof input.body !== 'string' && !headers.some(function (h) { return h.name.toLowerCase() === 'content-type'; })) {
      headers.push({ name: 'Content-Type', value: 'application/json' });
    }
    var call = { url: fill(input.url || ''), method: String(input.method || 'GET').toUpperCase(), headers: headers, body: fill(body) };
    // The console shows who was called, never the path, headers or body.
    var host = (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@\/?#]*@)?([^\/?#]*)/i.exec(call.url) || [])[1] || 'endereço inválido';
    var promise = __loop.send(call).then(function (response) {
      api.console.log('→ ' + call.method + ' ' + host + ' ' + response.status + ' (' + response.time + ' ms)');
      return makeResponse(response);
    }, function (error) {
      api.console.log('→ ' + call.method + ' ' + host + ' falhou');
      throw error;
    });
    if (typeof callback !== 'function') return promise;
    promise.then(function (response) { __loop.guard(callback, [null, response]); }, function (error) { __loop.guard(callback, [error, undefined]); });
    return undefined;
  };
  var finalizers = [];
  var compatCache = {};
  /** The API of another tool over this script's data, for imported code. */
  api.compat = function (tool) {
    tool = String(tool);
    if (!compatCache[tool]) {
      if (['postman', 'postman-legacy', 'insomnia', 'bruno'].indexOf(tool) < 0) throw new Error("al.compat: ferramenta desconhecida '" + tool + "'");
      if (!compatCache.sdk) compatCache.sdk = loadAsset('compat-sdk')(api, {
        host: host, request: request, guard: guard, makeResponse: makeResponse, assertions: makeResponseAssertions,
        iteration: iteration, runtime: runtimeApi, addTest: function (name, passed) { tests.push({ name: String(name), passed: !!passed, message: null }); },
        onEnd: function (fn) { finalizers.push(fn); }
      });
      compatCache[tool] = tool === 'bruno' ? loadAsset('compat-bruno')(api, compatCache.sdk) : loadAsset('compat-postman')(api, compatCache.sdk, tool);
    }
    return compatCache[tool];
  };
  api.console.debug = api.console.info = api.console.log; api.console.warn = api.console.log; api.console.error = api.console.log;
  if (responseApi) api.response = responseApi;
  api.require = require;
  api.__skipped = function () { return execution.skip; };
  api.__state = function () {
    finalizers.forEach(function (fn) { fn(); });
    tests.forEach(function (entry) {
      if (entry.pending) { entry.passed = false; entry.message = 'o teste não terminou'; }
      delete entry.pending;
    });
    return JSON.stringify({
      request: request,
      environment: host.environment,
      changed: changed,
      collection: host.collection,
      changedCollection: changedCollection,
      folder: host.folder,
      changedFolder: changedFolder,
      local: localVariables,
      runtime: runtimeVariables,
      logs: logs,
      tests: tests,
      execution: { skip: execution.skip, stop: execution.stop, hasNext: execution.next !== undefined, next: execution.next === undefined ? null : execution.next }
    });
  };
  return api;
})(JSON.parse(__hostJson));
var console = al.console;
