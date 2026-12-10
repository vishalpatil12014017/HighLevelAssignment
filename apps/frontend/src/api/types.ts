import type {
  HermesEvent,
  RunStatus,
  ScoreResult,
  ScorerDefinition,
  SnapshotConfig,
  SnapshotTask,
  TrialStatus,
} from '@evals/shared';

export type { RunReport } from '@evals/shared';

export type StatusCounts = Record<TrialStatus, number>;

export interface ConfigRef {
  label: string;
  id: string;
  slug: string;
  name: string;
  provider: string;
  model: string;
}

export interface RunSummary {
  id: string;
  status: RunStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface Experiment {
  id: string;
  slug: string | null;
  source: 'yaml' | 'app';
  name: string;
  description: string;
  suite: { slug: string; name: string };
  configs: ConfigRef[];
  trialsPerTask: number;
  profileScope: 'trial' | 'sequence';
  judge: { provider: string; model: string } | null;
  createdAt: string;
}

export interface ExperimentListItem extends Experiment {
  runCount: number;
  lastRun: RunSummary | null;
}

export interface ExperimentDetail extends Experiment {
  runs: RunSummary[];
}

export interface RunTrialRow {
  id: string;
  taskId: string;
  agentConfigId: string;
  task: string;
  config: string;
  repetition: number;
  status: TrialStatus;
  passed: boolean | null;
  score: number | null;
  costUsd: number | null;
  judgeCostUsd: number;
  durationMs: number | null;
  error: string | null;
}

export interface RunDetail {
  id: string;
  experimentId: string;
  status: RunStatus;
  error: string | null;
  hermesVersion: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  counts: StatusCounts;
  totalCostUsd: number;
  /** The run's cost cap, or null when it ran without one. */
  budget: { maxCostUsd: number } | null;
  trials: RunTrialRow[];
}

export interface RunListItem {
  id: string;
  status: RunStatus;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  experiment: { id: string; name: string };
  counts: StatusCounts;
}

export interface StoredEvent {
  id: number;
  seq: number;
  type: HermesEvent['type'] | 'unknown';
  payload: Record<string, unknown>;
  at: string;
}

export interface StoredScore {
  id: string;
  scorer: ScoreResult['scorer'];
  name: string;
  required: boolean;
  passed: boolean;
  value: number;
  reason: string;
  details: Record<string, unknown> | null;
}

export interface TrialDetail {
  id: string;
  runId: string;
  status: TrialStatus;
  repetition: number;
  finalText: string | null;
  exitCode: number | null;
  error: string | null;
  sessionId: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number | null;
  judgeCostUsd: number;
  durationMs: number | null;
  passed: boolean | null;
  score: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  events: StoredEvent[];
  scores: StoredScore[];
  task: SnapshotTask | undefined;
  config: SnapshotConfig | undefined;
}

export interface SuiteListItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  taskCount: number;
}

export interface SuiteTask {
  id: string;
  slug: string;
  name: string;
  prompt: string;
  timeoutSec: number;
  difficulty: string | null;
  source: { benchmark: string; id: string; url?: string; license: string } | null;
  tags: string[];
  scorers: ScorerDefinition[];
  fixtures: Array<{ path: string; bytes: number }>;
}

export interface SuiteDetail {
  id: string;
  slug: string;
  name: string;
  description: string;
  tasks: SuiteTask[];
}

export interface AgentConfigView {
  id: string;
  slug: string;
  name: string;
  description: string;
  provider: string;
  model: string;
  toolsets: string[];
  skills: string[];
  memoryEnabled: boolean;
  settings: Record<string, unknown>;
}

export interface SyncCounts {
  created: number;
  updated: number;
  unchanged: number;
  archived: number;
}

export interface SyncResult {
  configs: SyncCounts;
  suites: SyncCounts;
  tasks: SyncCounts;
  experiments: SyncCounts;
  errors: Array<{ file: string; message: string }>;
}

export interface ProviderInfo {
  name: string;
  label: string;
  /** Whether the key (or, for the custom endpoint, the address) is set in .env. */
  available: boolean;
  reason: string | null;
}

export interface ProvidersResponse {
  providers: ProviderInfo[];
  defaultJudge: { provider: string; model: string };
}

export interface ModelInfo {
  id: string;
  name: string | null;
  /** USD per 1M tokens, when the provider publishes it (OpenRouter). */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number } | null;
  /** Whether the model can call tools; null when the provider does not say. */
  tools: boolean | null;
}
