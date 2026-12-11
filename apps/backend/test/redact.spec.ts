import { describe, expect, it } from 'vitest';
import { redactDeep, redactorFor, stripControl } from '../src/common/redact.js';
import { AppConfig } from '../src/config/app-config.js';

const KEY = 'sk-ant-api03-configured-key-0123456789';
const redact = redactorFor(new AppConfig({ ANTHROPIC_API_KEY: KEY, OPENAI_API_KEY: 'short' }));

describe('redactorFor', () => {
  it('masks every configured key by value, wherever it appears', () => {
    expect(redact(`key=${KEY} and again:${KEY}!`)).toBe('key=[redacted] and again:[redacted]!');
    expect(redact(`prefix${KEY}suffix`)).toBe('prefix[redacted]suffix');
  });

  it('masks key shapes that are not configured', () => {
    expect(redact('Authorization: Bearer abcdefghijklmnop')).toBe('Authorization: Bearer [redacted]');
    expect(redact('using sk-or-v1-0123456789abcdef0123')).toBe('using sk-[redacted]');
    expect(redact('x-api-key: abc123def456')).toBe('x-api-key: [redacted]');
    expect(redact('api_key=hunter2hunter2')).toBe('api_key=[redacted]');
    expect(redact('{"apiKey": "zzz-secret-value"}')).toBe('{"apiKey": "[redacted]"}');
    expect(redact('fetch https://user:p4ss@example.com/x')).toBe('fetch https://[redacted]@example.com/x');
  });

  it('masks key-like names inside longer names, other auth schemes and URL credentials', () => {
    const cases: Array<[string, string]> = [
      ['loaded GROQ_API_KEY=gsk_abcdefghijklmnop1234', 'loaded GROQ_API_KEY=[redacted]'],
      ['GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz', 'GITHUB_TOKEN=[redacted]'],
      ['DB_PASSWORD=hunter2hunter2', 'DB_PASSWORD=[redacted]'],
      ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: Basic [redacted]'],
      ['Authorization: token ghp_abcdefghijklmnop', 'Authorization: token [redacted]'],
      ['https://ghp_abcdefghijklmnop@github.com/x', 'https://[redacted]@github.com/x'],
      ['GET /v1?key=AIzaSyABCDEF&x=1', 'GET /v1?key=[redacted]&x=1'],
    ];
    for (const [text, masked] of cases) expect(redact(text)).toBe(masked);
  });

  it('masks only configured keys when patterns are off (for the agent output)', () => {
    const keysOnly = redactorFor(new AppConfig({ ANTHROPIC_API_KEY: KEY }), { patterns: false });
    expect(keysOnly(`password = "x"; key ${KEY}`)).toBe('password = "x"; key [redacted]');
  });

  it('does not use short configured values (placeholders) as exact matches', () => {
    expect(redact('a short answer, not-needed here')).toBe('a short answer, not-needed here');
  });

  it('leaves ordinary diagnostics alone', () => {
    for (const text of [
      'max_tokens: 4000',
      'input_tokens=5 output_tokens=7',
      'Traceback (most recent call last):',
      'see https://example.com/path@v2',
      'the secret is out',
    ]) {
      expect(redact(text)).toBe(text);
    }
  });
});

describe('stripControl', () => {
  it('removes ANSI sequences and control characters but keeps tabs and newlines', () => {
    expect(stripControl('\x1b[1;31mError\x1b[0m:\tbad\nnext\x00\x7f')).toBe('Error:\tbad\nnext');
  });
});

describe('redactDeep', () => {
  it('masks every string in a nested value and leaves the rest alone', () => {
    const value = { a: KEY, n: 3, list: [`x ${KEY}`, null, true], nested: { b: 'plain' } };
    expect(redactDeep(value, redact)).toEqual({
      a: '[redacted]',
      n: 3,
      list: ['x [redacted]', null, true],
      nested: { b: 'plain' },
    });
    expect(value.a).toBe(KEY); // a copy, not changed in place
  });
});
