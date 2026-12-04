const test = require('node:test');
const assert = require('node:assert');
const { median } = require('./stats.js');

test('odd count', () => assert.strictEqual(median([3, 1, 2]), 2));
test('even count averages the middle two', () => assert.strictEqual(median([4, 1, 3, 2]), 2.5));
test('sorts numbers numerically', () => assert.strictEqual(median([10, 9, 100]), 10));
test('does not change the input', () => {
  const values = [3, 1, 2];
  median(values);
  assert.deepStrictEqual(values, [3, 1, 2]);
});
