// `al.expect`: Chai with the matchers Alcy had before it (`toBe`, `toEqual`…).
(function (kit) {
  var chai = kit.chai;
  var show = kit.show;
  chai.use(function (_, utils) {
    var add = function (name, matcher) {
      chai.Assertion.addMethod(name, function () {
        var actual = utils.flag(this, 'object');
        var negated = !!utils.flag(this, 'negate');
        var outcome = matcher.apply(null, [actual].concat(Array.prototype.slice.call(arguments)));
        if (!!outcome[0] === negated) throw new chai.AssertionError(outcome[negated ? 2 : 1]);
      });
    };
    var got = function (actual) { return ', recebido ' + show(actual); };
    add('toBe', function (a, e) { return [a === e, 'esperado ' + show(e) + got(a), 'esperado valor diferente de ' + show(e)]; });
    add('toEqual', function (a, e) { return [kit.deepEqual(a, e), 'esperado igual a ' + show(e) + got(a), 'esperado diferente de ' + show(e)]; });
    add('toBeTruthy', function (a) { return [!!a, 'esperado valor verdadeiro' + got(a), 'esperado valor falso' + got(a)]; });
    add('toBeFalsy', function (a) { return [!a, 'esperado valor falso' + got(a), 'esperado valor verdadeiro' + got(a)]; });
    add('toBeDefined', function (a) { return [a !== undefined, 'esperado valor definido', 'esperado undefined' + got(a)]; });
    add('toBeNull', function (a) { return [a === null, 'esperado null' + got(a), 'esperado valor diferente de null']; });
    add('toContain', function (a, item) {
      var pass;
      if (typeof a === 'string') pass = a.indexOf(String(item)) >= 0;
      else if (Array.isArray(a)) pass = a.some(function (entry) { return kit.deepEqual(entry, item); });
      else throw new chai.AssertionError('toContain espera texto ou lista' + got(a));
      return [pass, 'esperado conter ' + show(item) + got(a), 'esperado não conter ' + show(item) + got(a)];
    });
    add('toMatch', function (a, pattern) {
      var regex = pattern instanceof RegExp ? pattern : new RegExp(String(pattern));
      return [regex.test(String(a)), 'esperado corresponder a ' + String(regex) + got(a), 'esperado não corresponder a ' + String(regex) + got(a)];
    });
    add('toBeGreaterThan', function (a, n) { return [a > n, 'esperado maior que ' + show(n) + got(a), 'esperado não ser maior que ' + show(n) + got(a)]; });
    add('toBeLessThan', function (a, n) { return [a < n, 'esperado menor que ' + show(n) + got(a), 'esperado não ser menor que ' + show(n) + got(a)]; });
    add('toHaveLength', function (a, n) {
      var length = a === null || a === undefined ? undefined : a.length;
      return [length === n, 'esperado tamanho ' + show(n) + ', recebido ' + show(length), 'esperado tamanho diferente de ' + show(n)];
    });
    add('toHaveProperty', function (a, path, value) {
      var result = kit.readPath(a, path);
      if (arguments.length < 3) return [result.found, 'esperado ter a propriedade ' + show(path), 'esperado não ter a propriedade ' + show(path)];
      return [result.found && kit.deepEqual(result.value, value),
        'esperado ' + show(path) + ' igual a ' + show(value) + (result.found ? ', recebido ' + show(result.value) : ', mas a propriedade não existe'),
        'esperado ' + show(path) + ' diferente de ' + show(value)];
    });
  });
  var expect = function (actual, message) { return chai.expect(actual, message); };
  expect.fail = chai.expect.fail;
  return expect;
})
