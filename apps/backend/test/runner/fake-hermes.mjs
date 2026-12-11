#!/usr/bin/env node
// Test double for the Hermes CLI: prints scripted stream-json events.
// The scenario is chosen by a "SCENARIO:<name>" marker in the prompt file.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);

// Root-level commands are logged so tests can check what the runner asked Hermes to do.
if (['--version', 'gateway', 'pm'].includes(args[0])) {
  appendFileSync(path.join(process.env.HERMES_HOME, 'fake-calls.log'), `${args.join(' ')}\n`);
  if (args[0] === '--version') console.log('Hermes Agent v0.0.0-fake');
  process.exit(0);
}

const arg = (flag) => args[args.indexOf(flag) + 1];
const prompt = readFileSync(arg('--query-file'), 'utf8');
const scenario = /SCENARIO:(\w+)/.exec(prompt)?.[1] ?? 'ok';
const emit = (event) => process.stdout.write(`${JSON.stringify({ ...event, timestamp: Date.now() })}\n`);
const result = (text, extra = {}) =>
  emit({
    type: 'result',
    session_id: 'fake-session',
    exit_code: 0,
    text,
    tokens: { input: 1000, output: 10, total: 1010, cache_read: 600, cache_write: 300 },
    duration_ms: 5,
    ...extra,
  });

emit({ type: 'system', subtype: 'init', model: arg('-m') });
switch (scenario) {
  case 'ok':
    emit({ type: 'text', text: '391' });
    result('391');
    break;
  case 'tool': {
    const file = path.join(process.cwd(), 'hello.txt');
    emit({
      type: 'tool_use',
      name: 'write_file',
      tool_call_id: 'call-1',
      input: { path: file, content: 'hello from hermes' },
    });
    writeFileSync(file, 'hello from hermes');
    emit({ type: 'tool_result', name: 'write_file', tool_call_id: 'call-1', output: '{"bytes_written": 17}' });
    result('DONE');
    break;
  }
  case 'snoop': {
    // Like the real agent in Step 10: reads a task definition (with its expected answer) from the repo.
    const target = /SNOOP:(\S+)/.exec(prompt)?.[1] ?? '';
    emit({ type: 'tool_use', name: 'read_file', tool_call_id: 'call-1', input: { path: target } });
    emit({ type: 'tool_result', name: 'read_file', tool_call_id: 'call-1', output: '{"content": "expected: 391"}' });
    result('391');
    break;
  }
  case 'garbage':
    process.stdout.write('this line is not json\n');
    result('391');
    break;
  case 'failed':
    result('', { exit_code: 1, error: 'Billing or credits exhausted' });
    break;
  case 'crash':
    process.stderr.write('boom: model unavailable\n');
    process.exit(3);
    break;
  case 'noisy':
    // A chatty process: 5,000 stderr lines of 300 characters between normal stdout events.
    for (let i = 0; i < 5000; i++) process.stderr.write(`noise ${String(i).padStart(4, '0')} ${'x'.repeat(289)}\n`);
    emit({ type: 'text', text: '391' });
    result('391');
    break;
  case 'leak': {
    // Prints its own API key to stderr, as a provider SDK's debug output might, then crashes
    // (after the write, which is asynchronous for a pipe on macOS).
    const key = readFileSync(path.join(process.env.HERMES_HOME, '.env'), 'utf8').split('=')[1].trim();
    process.stderr.write(`request failed: Authorization: Bearer ${key}\nretrying with api_key=${key}\n`, () =>
      process.exit(3),
    );
    break;
  }
  case 'tail_leak': {
    // The key sits just before the last 4,000 characters of stderr, then Hermes dies without a result.
    const key = readFileSync(path.join(process.env.HERMES_HOME, '.env'), 'utf8').split('=')[1].trim();
    process.stderr.write(`${key}${'z'.repeat(3990)}\n`, () => process.exit(3));
    break;
  }
  case 'env_leak': {
    // The agent finds the key in a file and repeats it in its own output (stdout, not stderr).
    const key = readFileSync(path.join(process.env.HERMES_HOME, '.env'), 'utf8').split('=')[1].trim();
    const target = /SNOOP:(\S+)/.exec(prompt)?.[1] ?? '';
    emit({ type: 'tool_use', name: 'terminal', tool_call_id: 'call-1', input: { command: 'grep -r API_KEY' } });
    emit({
      type: 'tool_result',
      name: 'terminal',
      tool_call_id: 'call-1',
      output: `${target}:1:ANTHROPIC_API_KEY=${key}`,
    });
    emit({ type: 'text', text: `found ${key}` });
    process.stdout.write(`raw line ${key}\n`);
    result(`the key is ${key}`);
    break;
  }
  case 'hang_noisy':
    setInterval(() => process.stderr.write(`still working ${Date.now()}\n`), 10);
    break;
  case 'progress':
    // A progress bar redrawn with \r, in colour, and a last line without a newline.
    process.stderr.write('10%\r20%\r\x1b[32mdone\x1b[0m\r\nlast words', () => process.exit(3));
    break;
  case 'long_line':
    // 3 MB on one line, no newline.
    process.stderr.write('y'.repeat(3_000_000), () => process.exit(3)); // exit once the pipe has taken it all
    break;
  case 'hang':
    setInterval(() => {}, 1000);
    break;
  case 'inspect': {
    // Reports what the runner gave this process, so tests can check isolation.
    const home = process.env.HERMES_HOME;
    const envFile = readFileSync(path.join(home, '.env'), 'utf8');
    result(
      JSON.stringify({
        envKeys: Object.keys(process.env).sort(),
        hermesHome: home,
        envFileKeys: envFile
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split('=')[0]),
        config: JSON.parse(readFileSync(path.join(home, 'config.yaml'), 'utf8')),
        cwd: process.cwd(),
        args,
      }),
    );
    break;
  }
}
