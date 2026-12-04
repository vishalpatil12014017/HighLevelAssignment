import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Injectable } from '@nestjs/common';
import type { FixtureFile, HermesEvent, HermesEventOf, SnapshotConfig, SnapshotTask } from '@evals/shared';
import { killProcessGroup } from '../common/process.js';
import { AppConfig } from '../config/app-config.js';
import { hermesProviderOf, isProviderName, PROVIDERS } from '../providers/providers.js';
import { HermesCli } from './hermes/hermes-cli.js';
import { parseEventLine, type ParsedLine } from './hermes/hermes-events.js';
import { writeProfile } from './hermes/hermes-profile.js';
import { HermesRootService } from './hermes/hermes-root.service.js';

const MAX_STDERR_CHARS = 4000;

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
  stderrTail: string;
  endedBy: 'exit' | 'timeout' | 'cancel';
  workspaceDir: string;
}

@Injectable()
export class TrialExecutor {
  constructor(
    private readonly config: AppConfig,
    private readonly root: HermesRootService,
    private readonly cli: HermesCli,
  ) {}

  trialDir(job: Pick<TrialJob, 'runId' | 'trialId'>): string {
    return path.join(this.config.runner.trialFilesDir, job.runId, job.trialId);
  }

  /** Prepares the profile and workspace, runs Hermes once, and passes every output line to `onLine`. */
  async execute(job: TrialJob, onLine: (line: ParsedLine) => Promise<void>, signal: AbortSignal): Promise<Execution> {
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
    let stderrTail = '';
    let endedBy: Execution['endedBy'] = 'exit';

    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-MAX_STDERR_CHARS);
    });

    // Lines are handled one after another, so events are stored in order.
    let pending = Promise.resolve();
    createInterface({ input: child.stdout }).on('line', (raw) => {
      const line = parseEventLine(raw);
      if (!line) return;
      if (line.kind === 'event') {
        events.push(line.event);
        if (line.event.type === 'result') result = line.event;
      }
      pending = pending.then(() => onLine(line));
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
        stderrTail += `\n${err.message}`;
        resolve(null);
      });
      child.on('close', (code) => resolve(code));
    });
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    await pending;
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
