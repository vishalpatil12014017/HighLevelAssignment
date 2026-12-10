import { describe, expect, it } from 'vitest';
import { ScorerDefinitionSchema, ScorerListSchema } from '../src/index.js';

const parse = (input: unknown) => ScorerDefinitionSchema.safeParse(input);

describe('scorer definitions', () => {
  it('applies defaults', () => {
    expect(ScorerDefinitionSchema.parse({ type: 'exact', expected: '391' })).toEqual({
      type: 'exact',
      expected: '391',
      required: true,
      caseSensitive: false,
      trim: true,
    });
  });

  it('rejects an invalid regular expression', () => {
    expect(parse({ type: 'regex', pattern: '(' }).success).toBe(false);
  });

  it('rejects stateful regex flags', () => {
    expect(parse({ type: 'regex', pattern: 'a', flags: 'g' }).success).toBe(false);
  });

  it('rejects file paths that leave the workspace', () => {
    for (const path of ['../x', '/etc/passwd', 'a/../../b', 'C:\\x']) {
      expect(parse({ type: 'file', path }).success).toBe(false);
    }
  });

  it('rejects a tool_call max below min', () => {
    expect(parse({ type: 'tool_call', tool: 'x', min: 2, max: 1 }).success).toBe(false);
  });

  it('json: applies defaults, and refuses bad dot paths, prototype keys, unknown types and escaping files', () => {
    expect(ScorerDefinitionSchema.parse({ type: 'json' })).toEqual({
      type: 'json',
      required: true,
      requiredKeys: [],
      types: {},
      equals: {},
    });
    expect(parse({ type: 'json', requiredKeys: ['a..b'] }).success).toBe(false);
    expect(parse({ type: 'json', requiredKeys: ['__proto__.polluted'] }).success).toBe(false);
    expect(parse({ type: 'json', equals: { 'constructor.prototype': 1 } }).success).toBe(false);
    expect(parse({ type: 'json', types: { a: 'integer' } }).success).toBe(false);
    expect(parse({ type: 'json', path: '../answers.json' }).success).toBe(false);
    // A misspelt option must be an error, not a scorer with no checks that passes any JSON.
    expect(parse({ type: 'json', required_keys: ['answer'] }).success).toBe(false);
    // JSON.parse makes "__proto__" an own key, which zod's record would silently drop.
    expect(parse({ type: 'json', equals: JSON.parse('{"__proto__": 1, "a": 2}') }).success).toBe(false);
    expect(parse({ type: 'json', types: JSON.parse('{"__proto__": "string"}') }).success).toBe(false);
    expect(parse({ type: 'json', path: 'out.json', requiredKeys: ['items.0.id'], equals: { a: [1] } }).success).toBe(
      true,
    );
  });

  it('rejects unknown scorer types', () => {
    expect(parse({ type: 'vibes' }).success).toBe(false);
  });

  it('requires at least one required scorer in a list', () => {
    const list = [{ type: 'exact', expected: 'a', required: false }];
    expect(ScorerListSchema.safeParse(list).success).toBe(false);
  });
});
