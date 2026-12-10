import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PROVIDERS, type ProviderName } from '../../providers/providers.js';
import { HermesCli } from './hermes-cli.js';

const LOCKED_DOWN = {
  auth: { adopt_external_logins: false },
  telemetry: { shared_metrics: { enabled: false, send: false } },
  updates: { check: false },
};

/** Trial (`t-…`) and sequence (`s-…`) profiles; `warm` and anything else is never swept. */
const TRIAL_PROFILE = /^[ts]-/;

interface PreparedMarker {
  version: string | null;
  extras: string[];
}

@Injectable()
export class HermesRootService {
  constructor(
    private readonly config: AppConfig,
    private readonly cli: HermesCli,
  ) {}

  get root(): string {
    return this.config.runner.hermesRoot;
  }

  profileDir(name: string): string {
    return path.join(this.root, 'profiles', name);
  }

  /**
   * Creates the eval root (separate from ~/.hermes) with a locked-down config and a permanent
   * `warm` profile, so the gateway always starts with more than one profile and serves new
   * trial profiles without a restart (Step 1, E3/E7). Existing files are left alone.
   */
  async ensure(): Promise<void> {
    for (const dir of [this.root, this.profileDir('warm')]) {
      await mkdir(dir, { recursive: true });
      await writeIfMissing(path.join(dir, 'config.yaml'), `${JSON.stringify(LOCKED_DOWN, null, 2)}\n`);
      await writeIfMissing(path.join(dir, '.env'), '', 0o600);
    }
  }

  /**
   * Installs the optional Hermes packages the given providers need, one at a time, before any
   * trial starts. Hermes would otherwise install them on first use, and parallel trials race
   * (observed in the Step 4 live run). A marker file skips work already done for this version.
   */
  async prepare(providers: ProviderName[], hermesVersion: string | null): Promise<void> {
    const missing = await this.missingExtras(providers, hermesVersion);
    if (missing.length === 0) return;
    const marker = await readMarker(this.markerFile);
    const done = new Set<string>(marker?.version === hermesVersion ? marker.extras : []);
    for (const extra of missing) {
      if (!(await this.cli.installExtra(extra))) {
        throw new Error(`Could not install the Hermes "${extra}" package (hermes pm install --extra ${extra})`);
      }
      done.add(extra);
    }
    const next: PreparedMarker = { version: hermesVersion, extras: [...done].sort() };
    await writeFile(this.markerFile, `${JSON.stringify(next, null, 2)}\n`);
  }

  /** The Hermes packages these providers need that are not installed yet for this Hermes version. */
  async missingExtras(providers: ProviderName[], hermesVersion: string | null): Promise<string[]> {
    const extras = [
      ...new Set(providers.map((p) => PROVIDERS[p].hermesExtra).filter((x): x is NonNullable<typeof x> => x !== null)),
    ];
    if (extras.length === 0) return [];
    const marker = await readMarker(this.markerFile);
    const done = new Set<string>(marker?.version === hermesVersion ? marker.extras : []);
    return extras.filter((extra) => !done.has(extra));
  }

  private get markerFile(): string {
    return path.join(this.root, '.evals-prepared.json');
  }

  /**
   * Removes leftover trial and sequence profiles. The gateway can recreate an empty profile
   * folder after the runner deletes it, so this runs once the gateway is stopped.
   */
  async sweepTrialProfiles(): Promise<void> {
    const dir = path.join(this.root, 'profiles');
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    await Promise.all(
      names.filter((n) => TRIAL_PROFILE.test(n)).map((n) => rm(path.join(dir, n), { recursive: true, force: true })),
    );
  }
}

/**
 * Removes the profiles of one run only: its sequence profiles (`s-<runId>-…`) and its trials'
 * profiles (`t-<trialId>`). Used when other runs are still using the eval root and its gateway.
 */
export async function sweepRunProfiles(root: string, runId: string, trialIds: string[]): Promise<void> {
  const dir = path.join(root, 'profiles');
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  const own = new Set(trialIds.map((id) => `t-${id}`));
  await Promise.all(
    names
      .filter((n) => own.has(n) || n.startsWith(`s-${runId}-`))
      .map((n) => rm(path.join(dir, n), { recursive: true, force: true })),
  );
}

async function readMarker(file: string): Promise<PreparedMarker | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as PreparedMarker;
  } catch {
    return null;
  }
}

async function writeIfMissing(file: string, content: string, mode = 0o644): Promise<void> {
  try {
    await writeFile(file, content, { flag: 'wx', mode });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }
}
