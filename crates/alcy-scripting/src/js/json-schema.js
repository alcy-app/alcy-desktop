// The JSON Schema keywords response tests use. Returns the first problem as
// text, or null.
(function (root, instance) {
  var typeOf = function (v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  };
  var hasType = function (v, type) {
    if (type === 'integer') return typeof v === 'number' && Math.floor(v) === v;
    return typeOf(v) === type;
  };
  var same = function (a, b) {
    if (a === b) return true;
    if (typeOf(a) !== typeOf(b) || a === null || typeof a !== 'object') return false;
    var ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every(function (k) { return Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]); });
  };
  var resolve = function (ref) {
    if (ref.charAt(0) !== '#') throw new Error('referência de schema não suportada: ' + ref);
    return ref.slice(1).split('/').filter(Boolean).reduce(function (node, part) {
      return node === undefined ? undefined : node[decodeURIComponent(part).replace(/~1/g, '/').replace(/~0/g, '~')];
    }, root);
  };
  var check = function (schema, v, at) {
    if (schema === true || schema === undefined) return null;
    if (schema === false) return at + ' não é permitido';
    if (schema.$ref) {
      var target = resolve(schema.$ref);
      if (target === undefined) throw new Error('referência de schema não encontrada: ' + schema.$ref);
      return check(target, v, at);
    }
    var fail = function (message) { return at + ' ' + message; };
    if (v === null && schema.nullable) return null;
    if (schema.type !== undefined) {
      var types = [].concat(schema.type);
      if (!types.some(function (t) { return hasType(v, t); })) return fail('deveria ser ' + types.join(' ou '));
    }
    if (schema.enum && !schema.enum.some(function (e) { return same(e, v); })) return fail('não está entre os valores permitidos');
    if ('const' in schema && !same(schema.const, v)) return fail('é diferente do valor esperado');
    var i, problem;
    if (typeof v === 'number') {
      if (schema.minimum !== undefined && (schema.exclusiveMinimum === true ? v <= schema.minimum : v < schema.minimum)) return fail('é menor que ' + schema.minimum);
      if (schema.maximum !== undefined && (schema.exclusiveMaximum === true ? v >= schema.maximum : v > schema.maximum)) return fail('é maior que ' + schema.maximum);
      if (typeof schema.exclusiveMinimum === 'number' && v <= schema.exclusiveMinimum) return fail('não é maior que ' + schema.exclusiveMinimum);
      if (typeof schema.exclusiveMaximum === 'number' && v >= schema.exclusiveMaximum) return fail('não é menor que ' + schema.exclusiveMaximum);
      if (schema.multipleOf && Math.abs(v / schema.multipleOf - Math.round(v / schema.multipleOf)) > 1e-9) return fail('não é múltiplo de ' + schema.multipleOf);
    }
    if (typeof v === 'string') {
      if (schema.minLength !== undefined && v.length < schema.minLength) return fail('tem menos de ' + schema.minLength + ' caracteres');
      if (schema.maxLength !== undefined && v.length > schema.maxLength) return fail('tem mais de ' + schema.maxLength + ' caracteres');
      if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(v)) return fail('não corresponde a ' + schema.pattern);
    }
    if (Array.isArray(v)) {
      if (schema.minItems !== undefined && v.length < schema.minItems) return fail('tem menos de ' + schema.minItems + ' itens');
      if (schema.maxItems !== undefined && v.length > schema.maxItems) return fail('tem mais de ' + schema.maxItems + ' itens');
      if (schema.uniqueItems && v.some(function (a, n) { return v.slice(n + 1).some(function (b) { return same(a, b); }); })) return fail('tem itens repetidos');
      var tuple = schema.prefixItems || (Array.isArray(schema.items) ? schema.items : []);
      var rest = Array.isArray(schema.items) ? schema.additionalItems : schema.items;
      for (i = 0; i < v.length; i++) {
        problem = check(i < tuple.length ? tuple[i] : rest, v[i], at + '[' + i + ']');
        if (problem) return problem;
      }
      if (schema.contains && !v.some(function (item) { return check(schema.contains, item, at) === null; })) return fail('não contém o item esperado');
    } else if (v !== null && typeof v === 'object') {
      var keys = Object.keys(v);
      var missing = (schema.required || []).filter(function (k) { return !Object.prototype.hasOwnProperty.call(v, k); });
      if (Array.isArray(missing) && missing.length) return fail('não tem a propriedade ' + missing[0]);
      if (schema.minProperties !== undefined && keys.length < schema.minProperties) return fail('tem menos de ' + schema.minProperties + ' propriedades');
      if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) return fail('tem mais de ' + schema.maxProperties + ' propriedades');
      for (i = 0; i < keys.length; i++) {
        var key = keys[i];
        var known = false;
        if (schema.properties && Object.prototype.hasOwnProperty.call(schema.properties, key)) {
          known = true;
          problem = check(schema.properties[key], v[key], at + '.' + key);
          if (problem) return problem;
        }
        for (var pattern in schema.patternProperties || {}) {
          if (!new RegExp(pattern).test(key)) continue;
          known = true;
          problem = check(schema.patternProperties[pattern], v[key], at + '.' + key);
          if (problem) return problem;
        }
        if (!known && schema.additionalProperties !== undefined) {
          problem = check(schema.additionalProperties, v[key], at + '.' + key);
          if (problem) return problem;
        }
      }
    }
    var parts = schema.allOf || [];
    for (i = 0; i < parts.length; i++) { problem = check(parts[i], v, at); if (problem) return problem; }
    if (schema.anyOf && !schema.anyOf.some(function (s) { return check(s, v, at) === null; })) return fail('não atende a nenhuma das opções');
    if (schema.oneOf && schema.oneOf.filter(function (s) { return check(s, v, at) === null; }).length !== 1) return fail('não atende a exatamente uma das opções');
    if (schema.not && check(schema.not, v, at) === null) return fail('atende a um formato proibido');
    if (schema.if) return check(check(schema.if, v, at) === null ? schema.then : schema.else, v, at);
    return null;
  };
  return check(root, instance, '$');
})
