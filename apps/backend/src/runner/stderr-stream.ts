import { StringDecoder } from 'node:string_decoder';
import type { StderrPayload } from '@evals/shared';

/** One stored line of Hermes' standard error. Never a Hermes event: scoring, integrity and the judge do not see it. */
export interface StderrLine extends StderrPayload {
  kind: 'stderr';
}

export interface StderrLimits {
  /** Lines stored per trial. */
  maxLines: number;
  /** Characters kept per line (longer lines are cut and end with "…"). */
  maxLineChars: number;
  /** UTF-8 bytes stored per trial, over all lines. */
  maxTotalBytes: number;
  /** Characters of an unfinished line held in memory; the rest of that line is discarded. */
  maxBufferChars: number;
}

export const STDERR_LIMITS: StderrLimits = {
  maxLines: 200,
  maxLineChars: 1000,
  maxTotalBytes: 32 * 1024,
  maxBufferChars: 8 * 1024,
};

/**
 * Splits a child's stderr into lines as it arrives, cleans and caps them, and hands each kept
 * line to `emit`. Memory stays bounded however much the process prints: one unfinished line of
 * at most `maxBufferChars`, and nothing is kept after the caps are reached, only counted.
 * readline is not used because it has no line-length limit.
 */
export class StderrStream {
  private readonly decoder = new StringDecoder('utf8');
  private buffer = '';
  /** The current line went over the buffer limit: discard the rest of it, until the next newline. */
  private overflow = false;
  private lines = 0;
  private bytes = 0;
  private dropped = 0;
  private ended = false;

  constructor(
    private readonly limits: StderrLimits,
    /** Strips control characters and redacts secrets; runs before a line is cut, so no key prefix survives. */
    private readonly clean: (text: string) => string,
    private readonly emit: (line: StderrLine) => void,
  ) {}

  get bufferedChars(): number {
    return this.buffer.length;
  }

  push(chunk: Buffer): void {
    if (!this.ended) this.take(this.decoder.write(chunk));
  }

  /** Flushes a last line without a newline, and the "N more lines" marker. Nothing is emitted after it. */
  end(): void {
    if (this.ended) return;
    this.take(this.decoder.end());
    if (this.buffer || this.overflow) this.line(this.buffer, this.overflow);
    this.buffer = '';
    this.overflow = false;
    if (this.dropped > 0) {
      this.emit({
        kind: 'stderr',
        text: `… ${this.dropped} more stderr line(s) not stored (limit: ${this.limits.maxLines} lines or ${Math.round(this.limits.maxTotalBytes / 1024)} KiB per trial)`,
        dropped: this.dropped,
      });
    }
    this.ended = true;
  }

  private take(text: string): void {
    let start = 0;
    for (let nl = text.indexOf('\n'); nl >= 0; nl = text.indexOf('\n', start)) {
      this.append(text.slice(start, nl));
      this.line(this.buffer, this.overflow);
      this.buffer = '';
      this.overflow = false;
      start = nl + 1;
    }
    this.append(text.slice(start));
  }

  private append(part: string): void {
    if (!part) return;
    if (this.overflow) {
      // The rest of an over-long segment is discarded; a \r starts a new one (a progress redraw).
      const cr = part.lastIndexOf('\r');
      if (cr < 0) return;
      this.overflow = false;
      part = part.slice(cr);
    }
    this.buffer += part;
    if (this.buffer.length <= this.limits.maxBufferChars) return;
    // A progress bar rewrites its line with \r: only the text after the last \r matters.
    const cr = this.buffer.lastIndexOf('\r', this.buffer.length - 2);
    if (cr >= 0) this.buffer = this.buffer.slice(cr + 1);
    if (this.buffer.length > this.limits.maxBufferChars) {
      this.buffer = this.buffer.slice(0, this.limits.maxBufferChars);
      this.overflow = true;
    }
  }

  private line(raw: string, cutOff: boolean): void {
    // "10%\r20%\rdone" shows as "done"; a CRLF line ending leaves an empty last part, which is skipped.
    let text = this.clean(
      raw
        .split('\r')
        .filter((s) => s !== '')
        .pop() ?? '',
    );
    if (!text.trim()) return;
    if (this.lines >= this.limits.maxLines || this.bytes >= this.limits.maxTotalBytes) {
      this.dropped++;
      return;
    }
    // Secrets were masked above, over the whole line, so cutting cannot leave part of one.
    if (cutOff || text.length > this.limits.maxLineChars) text = `${text.slice(0, this.limits.maxLineChars)}…`;
    const size = Buffer.byteLength(text);
    if (this.bytes + size > this.limits.maxTotalBytes) {
      this.dropped++;
      this.bytes = this.limits.maxTotalBytes;
      return;
    }
    this.lines++;
    this.bytes += size;
    this.emit({ kind: 'stderr', text });
  }
}

/**
 * The end of a trial's stderr for its error message, with secrets masked. `raw` is the last part
 * of stderr as received (`cut` when its start was dropped). Its first, partial line is dropped
 * before cleaning, so a key cut at the start of the window cannot survive without its prefix.
 */
export function errorTail(raw: string, cut: boolean, clean: (text: string) => string, maxChars: number): string {
  let text = raw;
  if (cut) {
    const nl = text.indexOf('\n');
    text = nl >= 0 ? text.slice(nl + 1) : text.replace(/^[^\s]*/, '');
  }
  return clean(text).slice(-maxChars);
}
