import { describe, expect, it } from 'vitest';
import { redactorFor, stripControl } from '../../src/common/redact.js';
import { AppConfig } from '../../src/config/app-config.js';
import {
  errorTail,
  STDERR_LIMITS,
  StderrStream,
  type StderrLimits,
  type StderrLine,
} from '../../src/runner/stderr-stream.js';

function collect(limits: StderrLimits = STDERR_LIMITS, clean: (s: string) => string = stripControl) {
  const lines: StderrLine[] = [];
  const stream = new StderrStream(limits, clean, (l) => lines.push(l));
  const push = (...chunks: (string | Buffer)[]) =>
    chunks.forEach((c) => stream.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
  return { lines, stream, push, texts: () => lines.map((l) => l.text) };
}

describe('StderrStream', () => {
  it('joins a line split across chunks, and splits several lines in one chunk', () => {
    const s = collect();
    s.push('hel', 'lo\nwor', 'ld\nthird\n');
    expect(s.texts()).toEqual(['hello', 'world', 'third']);
  });

  it('handles CRLF, even when split across chunks', () => {
    const s = collect();
    s.push('one\r', '\ntwo\r\n');
    expect(s.texts()).toEqual(['one', 'two']);
  });

  it('keeps only the last state of a progress bar redrawn with \\r', () => {
    const s = collect();
    s.push('10%\r20%\rdone\n');
    expect(s.texts()).toEqual(['done']);
  });

  it('removes colour codes, terminal titles and control characters', () => {
    const s = collect();
    s.push('\x1b[31mred\x1b[0m \x1b]0;title\x07plain\x00\x07 end\n');
    expect(s.texts()).toEqual(['red plain end']);
  });

  it('decodes a multi-byte character split across chunks', () => {
    const euro = Buffer.from('price 5€\n');
    const s = collect();
    s.push(euro.subarray(0, 8), euro.subarray(8)); // the € is 3 bytes: split after its first byte
    expect(s.texts()).toEqual(['price 5€']);
  });

  it('flushes a last line without a newline on end(), and emits nothing after end()', () => {
    const s = collect();
    s.push('last words');
    expect(s.lines).toEqual([]);
    s.stream.end();
    s.push('too late\n');
    s.stream.end();
    expect(s.texts()).toEqual(['last words']);
  });

  it('skips blank lines', () => {
    const s = collect();
    s.push('\n   \n\x1b[0m\nreal\n');
    expect(s.texts()).toEqual(['real']);
  });

  it('keeps memory bounded on a huge line with no newline, and cuts what it stores', () => {
    const s = collect();
    for (let i = 0; i < 300; i++) s.push('y'.repeat(10_000)); // 3 MB, no newline
    expect(s.stream.bufferedChars).toBeLessThanOrEqual(STDERR_LIMITS.maxBufferChars);
    s.stream.end();
    expect(s.lines).toHaveLength(1);
    expect(s.lines[0]!.text.length).toBeLessThanOrEqual(STDERR_LIMITS.maxLineChars + 1);
    expect(s.lines[0]!.text.endsWith('…')).toBe(true);
  });

  it('cuts a long line at the character limit and marks the cut', () => {
    const s = collect({ ...STDERR_LIMITS, maxLineChars: 20 });
    s.push(`error: ${'A'.repeat(40)}\n`);
    expect(s.texts()).toEqual([`error: ${'A'.repeat(13)}…`]);
  });

  it('keeps the last state of a progress bar redrawn after an over-long segment', () => {
    const s = collect();
    s.push('a'.repeat(9_000), '\r50%\rdone\n', 'b'.repeat(9_000), '\r\n');
    expect(s.texts()).toEqual(['done', `${'b'.repeat(1000)}…`]);
  });

  it('stores at most maxLines lines, then one marker with the number dropped', () => {
    const s = collect();
    for (let i = 0; i < 500; i++) s.push(`line ${i}\n`);
    s.stream.end();
    expect(s.lines).toHaveLength(201);
    expect(s.lines[199]!.text).toBe('line 199');
    expect(s.lines[200]).toEqual({
      kind: 'stderr',
      text: '… 300 more stderr line(s) not stored (limit: 200 lines or 32 KiB per trial)',
      dropped: 300,
    });
  });

  it('counts the total size in bytes, not characters', () => {
    const s = collect();
    for (let i = 0; i < 200; i++) s.push(`${'界'.repeat(1000)}\n`); // 3,000 bytes a line
    s.stream.end();
    const stored = s.lines.filter((l) => !l.dropped);
    expect(stored).toHaveLength(Math.floor((32 * 1024) / 3000)); // 10 lines
    expect(s.lines.at(-1)!.dropped).toBe(200 - stored.length);
  });

  it('stops at the total size limit', () => {
    const s = collect();
    for (let i = 0; i < 500; i++) s.push(`${'z'.repeat(299)}\n`);
    s.stream.end();
    const stored = s.lines.filter((l) => !l.dropped);
    expect(stored).toHaveLength(Math.floor((32 * 1024) / 299)); // 109 lines
    expect(stored.reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(32 * 1024);
    expect(s.lines.at(-1)!.dropped).toBe(500 - stored.length);
  });

  it('redacts before cutting, so a key that crosses the limit leaves no prefix', () => {
    const key = 'sk-ant-REALKEY0123456789abcdefghij';
    const s = collect({ ...STDERR_LIMITS, maxLineChars: 30 }, (t) => stripControl(t).split(key).join('[redacted]'));
    // raw line is 49 chars (cutting first would keep 'sk-ant-RE…'); redacted it is 26 and fits
    s.push(`${'.'.repeat(15)} ${key}\n`);
    expect(s.texts()).toEqual([`${'.'.repeat(15)} [redacted]`]);
  });

  it('masks a configured key that crosses the cut, with the real redactor', () => {
    const key = 'sk-ant-api03-REALKEY0123456789abcdefghij';
    const redact = redactorFor(new AppConfig({ ANTHROPIC_API_KEY: key }));
    const s = collect({ ...STDERR_LIMITS, maxLineChars: 30 }, (t) => redact(stripControl(t)));
    s.push(`${'.'.repeat(15)} ${key}\n`, `${'.'.repeat(25)} ${key}\n`);
    expect(s.texts()).toEqual([`${'.'.repeat(15)} [redacted]`, `${'.'.repeat(25)} [red…`]);
  });
});

describe('errorTail', () => {
  const key = 'test-key-for-stderr-0123';
  const clean = (t: string) => t.split(key).join('[redacted]');

  it('masks before cutting to the last characters', () => {
    const tail = errorTail(`${key}${'z'.repeat(20)}\n`, false, clean, 25);
    expect(tail).toBe(`ted]${'z'.repeat(20)}\n`);
    expect(tail).not.toContain('0123');
  });

  it('drops the partial first line of a window whose start was cut', () => {
    expect(errorTail(`r-0123 traceback\nboom\n`, true, clean, 100)).toBe('boom\n');
    expect(errorTail(`r-0123 no newline at all`, true, clean, 100)).toBe(' no newline at all');
    expect(errorTail(`kept first line\nboom\n`, false, clean, 100)).toBe('kept first line\nboom\n');
  });
});
