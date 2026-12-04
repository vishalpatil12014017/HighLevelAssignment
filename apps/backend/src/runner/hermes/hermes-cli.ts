import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';

/** Variables passed through to Hermes. Everything else, API keys included, is dropped. */
const PASS_THROUGH = ['PATH', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL'] as const;

export type HermesProcess = ChildProcessByStdio<null, Readable, Readable>;

@Injectable()
export class HermesCli {
  private readonly logger = new Logger(HermesCli.name);

  constructor(private readonly config: AppConfig) {}

  /** Minimal environment: Hermes finds its API key in the profile's .env, never in ours. */
  env(hermesHome: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      HOME: homedir(),
      TMPDIR: tmpdir(),
      HERMES_HOME: hermesHome,
      TERM: 'dumb',
      NO_COLOR: '1',
    };
    for (const name of PASS_THROUGH) {
      const value = process.env[name];
      if (value) env[name] = value;
    }
    return env;
  }

  /** Starts `hermes chat` in its own process group so a timeout or cancel can kill it fully. */
  chat(args: string[], cwd: string, hermesHome: string): HermesProcess {
    return spawn(this.config.runner.hermesBin, ['chat', ...args], {
      cwd,
      env: this.env(hermesHome),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  async version(): Promise<string | null> {
    const out = await this.runOnce(['--version'], 30_000);
    return out?.split('\n')[0]?.trim() || null;
  }

  /** Stops the eval root's gateway; one that is not running is fine (D12). */
  async stopGateway(): Promise<void> {
    await this.runOnce(['gateway', 'stop'], 60_000);
  }

  /** Installs an optional Hermes package (e.g. a provider SDK) into the eval root. */
  async installExtra(extra: string): Promise<boolean> {
    return (await this.runOnce(['pm', 'install', '--extra', extra], 15 * 60_000)) !== null;
  }

  private runOnce(args: string[], timeout: number): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(
        this.config.runner.hermesBin,
        args,
        { env: this.env(this.config.runner.hermesRoot), timeout },
        (err, stdout) => {
          if (err) {
            this.logger.warn(`hermes ${args.join(' ')} failed: ${err.message}`);
            resolve(null);
            return;
          }
          resolve(stdout);
        },
      );
    });
  }
}
