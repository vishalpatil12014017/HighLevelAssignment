import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CreateConfigInput, CreateExperimentInput, CreateTaskInput, RetryRunInput } from '@evals/shared';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { api } from './client';
import type {
  AgentConfigView,
  ExperimentDetail,
  ExperimentListItem,
  ModelInfo,
  ProvidersResponse,
  RunDetail,
  RunListItem,
  RunReport,
  SuiteDetail,
  SuiteListItem,
  SyncResult,
  TrialDetail,
} from './types';

export const keys = {
  experiments: ['experiments'] as const,
  experiment: (id: string) => ['experiment', id] as const,
  runs: ['runs'] as const,
  run: (id: string) => ['run', id] as const,
  report: (id: string) => ['report', id] as const,
  trial: (id: string) => ['trial', id] as const,
  suites: ['suites'] as const,
  suite: (slug: string) => ['suite', slug] as const,
  configs: ['configs'] as const,
  providers: ['providers'] as const,
  models: (provider: string) => ['models', provider] as const,
  skills: ['skills'] as const,
};

export const useExperiments = () =>
  useQuery({ queryKey: keys.experiments, queryFn: () => api<ExperimentListItem[]>('/experiments') });

export const useExperiment = (id: MaybeRefOrGetter<string | undefined>) =>
  useQuery({
    queryKey: computed(() => keys.experiment(toValue(id) ?? '')),
    queryFn: () => api<ExperimentDetail>(`/experiments/${toValue(id)}`),
    enabled: computed(() => !!toValue(id)),
  });

export const useRuns = () => useQuery({ queryKey: keys.runs, queryFn: () => api<RunListItem[]>('/runs') });

export const useRun = (id: MaybeRefOrGetter<string>) =>
  useQuery({ queryKey: computed(() => keys.run(toValue(id))), queryFn: () => api<RunDetail>(`/runs/${toValue(id)}`) });

export const useRunReport = (id: MaybeRefOrGetter<string>) =>
  useQuery({
    queryKey: computed(() => keys.report(toValue(id))),
    queryFn: () => api<RunReport>(`/runs/${toValue(id)}/report`),
  });

export const useTrial = (id: MaybeRefOrGetter<string>) =>
  useQuery({
    queryKey: computed(() => keys.trial(toValue(id))),
    queryFn: () => api<TrialDetail>(`/trials/${toValue(id)}`),
  });

export const useSuites = () => useQuery({ queryKey: keys.suites, queryFn: () => api<SuiteListItem[]>('/suites') });

export const useSuite = (slug: MaybeRefOrGetter<string | undefined>) =>
  useQuery({
    queryKey: computed(() => keys.suite(toValue(slug) ?? '')),
    queryFn: () => api<SuiteDetail>(`/suites/${toValue(slug)}`),
    enabled: computed(() => !!toValue(slug)),
  });

export const useConfigs = () => useQuery({ queryKey: keys.configs, queryFn: () => api<AgentConfigView[]>('/configs') });

export const useProviders = () =>
  useQuery({ queryKey: keys.providers, queryFn: () => api<ProvidersResponse>('/providers') });

/** A provider's model list, fetched from the provider by the backend. Errors are shown, not retried. */
export const useProviderModels = (provider: MaybeRefOrGetter<string | undefined>) =>
  useQuery({
    queryKey: computed(() => keys.models(toValue(provider) ?? '')),
    queryFn: () => api<{ models: ModelInfo[] }>(`/providers/${toValue(provider)}/models`),
    enabled: computed(() => !!toValue(provider)),
    staleTime: 5 * 60_000,
    retry: false,
  });

export const useSkills = () => useQuery({ queryKey: keys.skills, queryFn: () => api<string[]>('/skills') });

export function useCreateConfig() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateConfigInput) =>
      api<AgentConfigView>('/configs', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => void client.invalidateQueries({ queryKey: keys.configs }),
  });
}

export function useCreateTask() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTaskInput) =>
      api<{ suite: string; task: string }>('/tasks', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.suites });
      void client.invalidateQueries({ queryKey: ['suite'] });
    },
  });
}

export function useStartRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (experimentId: string) =>
      api<{ id: string; status: string; trials: number }>(`/experiments/${experimentId}/runs`, { method: 'POST' }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: keys.experiments });
      void client.invalidateQueries({ queryKey: ['experiment'] });
      void client.invalidateQueries({ queryKey: keys.runs });
    },
  });
}

export function useCancelRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (runId: string) => api<{ id: string; status: string }>(`/runs/${runId}/cancel`, { method: 'POST' }),
    onSuccess: (_data, runId) => void client.invalidateQueries({ queryKey: keys.run(runId) }),
  });
}

/** Re-runs a finished run's error / timeout / cancelled trials; passed and failed ones keep their results. */
export function useRetryRun() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, body = {} }: { runId: string; body?: RetryRunInput }) =>
      api<{ id: string; status: string; retried: number }>(`/runs/${runId}/retry`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    // Also on error: a retry that lost a race may have changed the run (its trials end up cancelled).
    onSettled: (_data, _error, { runId }) => {
      void client.invalidateQueries({ queryKey: keys.run(runId) });
      void client.invalidateQueries({ queryKey: keys.report(runId) });
      void client.invalidateQueries({ queryKey: keys.runs });
    },
  });
}

export function useCreateExperiment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateExperimentInput) =>
      api<ExperimentDetail>('/experiments', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => void client.invalidateQueries({ queryKey: keys.experiments }),
  });
}

export function useSyncCatalog() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api<SyncResult>('/catalog/sync', { method: 'POST' }),
    onSuccess: () => void client.invalidateQueries(),
  });
}
