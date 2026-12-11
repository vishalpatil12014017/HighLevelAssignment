import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { Injectable } from '@nestjs/common';
import type { FixtureFile, HermesEvent, HermesEventOf, SnapshotConfig, SnapshotTask } from '@evals/shared';
import { killProcessGroup } from '../common/process.js';
import { redactorFor, stripControl } from '../common/redact.js';
import { AppConfig } from '../config/app-config.js';
import { hermesProviderOf, isProviderName, PROVIDERS } from '../providers/providers.js';
import { HermesCli } from './hermes/hermes-cli.js';
import { parseEventLine, type ParsedLine } from './hermes/hermes-events.js';
import { writeProfile } from './hermes/hermes-profile.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { errorTail, STDERR_LIMITS, StderrStream, type StderrLine } from './stderr-stream.js';

const MAX_STDERR_CHARS = 4000;
/** Raw stderr kept for the error message: more than it shows, so a line cut at the start can be dropped whole. */
const STDERR_WINDOW_CHARS = MAX_STDERR_CHARS + 1000;

export interface TrialJob {
  runId: string;
  trialId: string;
  task: SnapshotTask;
  config: SnapshotConfig;
  repetition: number;
  /** Profile directory name under the eval root. */
  profileName: string;
  /** True when the profile belongs to this trial only and is deleted afterwards. */
  ownsProfile: boolean;
}

export interface Execution {
  events: HermesEvent[];
  result: HermesEventOf<'result'> | undefined;
  exitCode: number | null;
  /** The last 4,000 characters of stderr, cleaned and with secrets masked. */
  stderrTail: string;
  endedBy: 'exit' | 'timeout' | 'cancel';
  workspaceDir: string;
}

/** A line passed to the caller while Hermes runs: a stdout line (event or unknown) or a stderr line. */
export type OutputLine = ParsedLine | StderrLine;

@Injectable()
export class TrialExecutor {
  private readonly redact: (text: string) => string;

  constructor(
    private readonly config: AppConfig,
    private readonly root: HermesRootService,
    private readonly cli: HermesCli,
  ) {
    this.redact = redactorFor(config);
  }

  trialDir(job: Pick<TrialJob, 'runId' | 'trialId'>): string {
    return path.join(this.config.runner.trialFilesDir, job.runId, job.trialId);
  }

  /**
   * Prepares the profile and workspace, runs Hermes once, and passes every output line to `onLine`:
   * stdout lines, and stderr lines (cleaned, redacted, capped). Only stdout events go into
   * `events`, which is what scoring and the integrity check read.
   */
  async execute(job: TrialJob, onLine: (line: OutputLine) => Promise<void>, signal: AbortSignal): Promise<Execution> {
    const trialDir = this.trialDir(job);
    const workspaceDir = path.join(trialDir, 'workspace');
    const profileDir = this.root.profileDir(job.profileName);
    await mkdir(workspaceDir, { recursive: true });
    await writeFixtures(workspaceDir, job.task.fixtures);
    const promptFile = path.join(trialDir, 'prompt.txt');
    await writeFile(promptFile, job.task.prompt);
    await writeProfile(
      profileDir,
      job.config,
      job.task.timeoutSec,
      this.keyLine(job.config.provider),
      this.config.runner.skillsDir,
      isProviderName(job.config.provider) ? this.config.baseUrl(job.config.provider) : undefined,
    );

    // A cancel can arrive while the workspace and profile were being prepared. An abort listener
    // added after that would never fire, so check first and do not start Hermes at all.
    if (signal.aborted) {
      return { events: [], result: undefined, exitCode: null, stderrTail: '', endedBy: 'cancel', workspaceDir };
    }

    const child = this.cli.chat(chatArgs(job.config, promptFile), workspaceDir, profileDir);
    const events: HermesEvent[] = [];
    let result: HermesEventOf<'result'> | undefined;
    let endedBy: Execution['endedBy'] = 'exit';
    const clean = (text: string): string => this.redact(stripControl(text));

    // Lines from both pipes are handled one after another, so they are stored in arrival order with one seq.
    // A failed store stops Hermes and is thrown once it has exited (never left as an unhandled rejection).
    let pending = Promise.resolve();
    let storeError: { error: unknown } | undefined;
    const handle = (line: OutputLine): void => {
      pending = pending.then(async () => {
        if (storeError) return;
        try {
          await onLine(line);
        } catch (error) {
          storeError = { error };
          killProcessGroup(child.pid);
        }
      });
    };
    const stderr = new StderrStream(STDERR_LIMITS, clean, handle);
    const tailDecoder = new StringDecoder('utf8');
    let rawTail = '';
    let rawTailCut = false;
    let spawnError = '';
    child.stderr.on('data', (chunk: Buffer) => {
      rawTail += tailDecoder.write(chunk);
      if (rawTail.length > STDERR_WINDOW_CHARS) {
        rawTail = rawTail.slice(-STDERR_WINDOW_CHARS);
        rawTailCut = true;
      }
      stderr.push(chunk);
    });

    createInterface({ input: child.stdout }).on('line', (raw) => {
      const line = parseEventLine(raw);
      if (!line) return;
      if (line.kind === 'event') {
        events.push(line.event);
        if (line.event.type === 'result') result = line.event;
      }
      handle(line);
    });

    const kill = (reason: 'timeout' | 'cancel'): void => {
      endedBy = reason;
      killProcessGroup(child.pid);
    };
    const timer = setTimeout(() => kill('timeout'), (job.task.timeoutSec + this.config.runner.killGraceSec) * 1000);
    const onAbort = (): void => kill('cancel');
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort(); // cancelled between the check above and adding the listener

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on('error', (err) => {
        spawnError = `\n${err.message}`;
        resolve(null);
      });
      child.on('close', (code) => resolve(code));
    });
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    stderr.end(); // a last line without a newline, and the "N more lines" marker; also after a kill
    await pending;
    if (storeError) throw storeError.error;
    // Masked before it is cut, so no part of a key reaches the trial's error.
    const stderrTail = errorTail(rawTail + tailDecoder.end(), rawTailCut, clean, MAX_STDERR_CHARS) + spawnError;
    return { events, result, exitCode, stderrTail, endedBy, workspaceDir };
  }

  /** The one secret the profile gets. A keyless custom endpoint still gets a placeholder: the OpenAI client needs a value. */
  private keyLine(provider: string): string {
    if (!isProviderName(provider)) throw new Error(`Unknown provider "${provider}"`);
    const status = this.config.providerStatus(provider);
    if (!status.available) throw new Error(`Provider "${provider}" is not available: ${status.reason}`);
    return `${PROVIDERS[provider].keyEnv}=${this.config.apiKey(provider) ?? 'not-needed'}`;
  }
}

export function chatArgs(config: SnapshotConfig, promptFile: string): string[] {
  return [
    '--query-file',
    promptFile,
    '--provider',
    hermesProviderOf(config.provider),
    '-m',
    config.model,
    ...(config.toolsets.length ? ['-t', config.toolsets.join(',')] : []),
    ...(config.skills.length ? ['-s', config.skills.join(',')] : []),
    '--format',
    'stream-json',
    '--source',
    'tool',
  ];
}

async function writeFixtures(workspaceDir: string, fixtures: FixtureFile[]): Promise<void> {
  for (const fixture of fixtures) {
    const target = path.resolve(workspaceDir, fixture.path);
    if (!target.startsWith(workspaceDir + path.sep)) {
      throw new Error(`Fixture path escapes the workspace: ${fixture.path}`);
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, fixture.content);
  }
}
