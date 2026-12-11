import { describe, expect, it } from 'vitest';
import { redactorFor, stripControl } from '../src/common/redact.js';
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

  it('does not use short configured values (placeholders) as exact matches', () => {
    expect(redact('a short answer, not-needed here')).toBe('a short answer, not-needed here');
  });

  it('leaves ordinary diagnostics alone', () => {
    for (const text of ['max_tokens: 4000', 'input_tokens=5 output_tokens=7', 'Traceback (most recent call last):']) {
      expect(redact(text)).toBe(text);
    }
  });
});

describe('stripControl', () => {
  it('removes ANSI sequences and control characters but keeps tabs and newlines', () => {
    expect(stripControl('\x1b[1;31mError\x1b[0m:\tbad\nnext\x00\x7f')).toBe('Error:\tbad\nnext');
  });
});
