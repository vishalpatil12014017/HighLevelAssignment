const test = require('node:test');
const assert = require('node:assert');
const { slugify } = require('./slugify.js');

test('lowercases and joins words with hyphens', () => assert.strictEqual(slugify('Hello World'), 'hello-world'));
test('drops punctuation', () => assert.strictEqual(slugify('Hello, World!'), 'hello-world'));
test('collapses and trims spaces', () => assert.strictEqual(slugify('  Many   spaces  here '), 'many-spaces-here'));
test('keeps digits', () => assert.strictEqual(slugify('Top 10 Tips'), 'top-10-tips'));
