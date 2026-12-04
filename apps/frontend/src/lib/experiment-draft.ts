import { reactive } from 'vue';

/**
 * What has been typed into the New experiment form. Kept outside the page so it survives a
 * detour to "New configuration" and back; cleared once the experiment is created.
 */
export const experimentDraft = reactive({
  name: '',
  description: '',
  suite: '',
  /** Configs in the order they were picked: the first is the baseline (A). */
  picked: [] as string[],
  trialsPerTask: 3,
  profileScope: 'trial' as 'trial' | 'sequence',
  judgeProvider: '',
  judgeModel: '',
});

export function resetExperimentDraft(): void {
  Object.assign(experimentDraft, {
    name: '',
    description: '',
    suite: '',
    picked: [],
    trialsPerTask: 3,
    profileScope: 'trial',
    judgeProvider: '',
    judgeModel: '',
  });
}
