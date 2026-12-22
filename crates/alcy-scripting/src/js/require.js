var crypto = {
  getRandomValues: function (array) {
    if (!array || typeof array.byteLength !== 'number' || array instanceof Float32Array || array instanceof Float64Array) {
      throw new TypeError('crypto.getRandomValues espera um array de inteiros tipado');
    }
    var bytes = __randomBytes(array.byteLength);
    var view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (var i = 0; i < bytes.length; i++) view[i] = bytes[i];
    return array;
  }
};
var require = (function () {
  var cache = {};
  // Modules other tools offer that are a few lines over what is here.
  var small = {
    atob: function () { return atob; },
    btoa: function () { return btoa; },
    url: function () { return { URL: URL, URLSearchParams: URLSearchParams }; },
    assert: function () { return require('chai').assert; },
    querystring: function () {
      var parse = function (text) {
        var out = {};
        new URLSearchParams(String(text)).forEach(function (value, name) {
          if (!Object.prototype.hasOwnProperty.call(out, name)) out[name] = value;
          else out[name] = [].concat(out[name], value);
        });
        return out;
      };
      var stringify = function (values) {
        return Object.keys(values || {}).map(function (name) {
          return [].concat(values[name]).map(function (value) {
            return encodeURIComponent(name) + '=' + encodeURIComponent(value === null || value === undefined ? '' : value);
          }).join('&');
        }).filter(Boolean).join('&');
      };
      return { parse: parse, decode: parse, stringify: stringify, encode: stringify, escape: encodeURIComponent, unescape: decodeURIComponent };
    },
    axios: function () {
      var merge = function (defaults, config) {
        return Object.assign({}, defaults, config, { headers: Object.assign({}, defaults.headers, config.headers) });
      };
      var create = function (defaults) {
        var send = function (config) {
          config = merge(defaults, config);
          var url = String(config.url || '');
          if (config.baseURL && !/^[a-z][a-z0-9+.-]*:/i.test(url)) {
            url = String(config.baseURL).replace(/\/+$/, '') + (url ? '/' + url.replace(/^\/+/, '') : '');
          }
          var params = config.params instanceof URLSearchParams ? config.params.toString() : require('querystring').stringify(config.params);
          if (params) url += (url.indexOf('?') < 0 ? '?' : '&') + params;
          var headers = config.headers;
          if (config.auth) headers.Authorization = 'Basic ' + btoa((config.auth.username || '') + ':' + (config.auth.password || ''));
          var data = config.data;
          if (data instanceof URLSearchParams) {
            data = data.toString();
            if (!Object.keys(headers).some(function (name) { return name.toLowerCase() === 'content-type'; })) headers['Content-Type'] = 'application/x-www-form-urlencoded';
          }
          return al.sendRequest({ url: url, method: config.method || 'GET', headers: headers, body: data }).then(function (answer) {
            var lower = {};
            var all = answer.headers.toObject();
            for (var name in all) lower[name.toLowerCase()] = all[name];
            var response = { data: answer.data, status: answer.status, statusText: answer.statusText, headers: lower, config: config };
            var accepts = config.validateStatus === undefined ? function (status) { return status >= 200 && status < 300; } : config.validateStatus;
            if (!accepts || accepts(response.status)) return response;
            var error = new Error('Request failed with status code ' + response.status);
            error.isAxiosError = true;
            error.response = response;
            error.config = config;
            throw error;
          });
        };
        var client = function (url, config) { return typeof url === 'string' ? send(Object.assign({}, config, { url: url })) : send(url || {}); };
        client.request = client;
        ['get', 'delete', 'head', 'options'].forEach(function (method) {
          client[method] = function (url, config) { return send(Object.assign({}, config, { url: url, method: method })); };
        });
        ['post', 'put', 'patch'].forEach(function (method) {
          client[method] = function (url, data, config) { return send(Object.assign({}, config, { url: url, method: method, data: data })); };
        });
        client.create = function (config) { return create(merge(defaults, config || {})); };
        client.isAxiosError = function (error) { return !!(error && error.isAxiosError); };
        client.defaults = defaults;
        return client;
      };
      var axios = create({ headers: {} });
      axios.default = axios;
      return axios;
    }
  };
  return function require(name) {
    name = String(name);
    if (Object.prototype.hasOwnProperty.call(cache, name)) return cache[name];
    var exported;
    if (name.indexOf('npm:') === 0) {
      exported = __requireNpm(name.slice(4).trim());
    } else if (Object.prototype.hasOwnProperty.call(small, name)) {
      exported = small[name]();
    } else {
      var source = __bundledSource(name);
      if (source === undefined) {
        throw new Error("módulo '" + name + "' não encontrado; disponíveis: lodash, crypto-js, moment, uuid, chai, axios, url, querystring, assert, atob, btoa ou 'npm:<pacote>@<versão>'");
      }
      var module = { exports: {} };
      var factory = (0, eval)('(function (module, exports) {\n' + source + '\n})');
      factory.call(module.exports, module, module.exports);
      exported = module.exports;
    }
    cache[name] = exported;
    return exported;
  };
})();
