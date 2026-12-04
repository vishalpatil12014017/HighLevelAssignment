const test = require('node:test');
const assert = require('node:assert');
const { Store } = require('../todo/store.js');

test('add and list', () => {
  const s = new Store();
  s.add('a');
  s.add('b');
  assert.deepStrictEqual(s.list().map((i) => i.title), ['a', 'b']);
});

test('complete marks an item done', () => {
  const s = new Store();
  const item = s.add('a');
  s.complete(item.id);
  assert.strictEqual(s.list()[0].done, true);
});

test('complete refuses an unknown id', () => {
  assert.throws(() => new Store().complete(42));
});
