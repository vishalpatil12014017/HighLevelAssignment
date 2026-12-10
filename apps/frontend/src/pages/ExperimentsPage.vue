<script setup lang="ts">
import { Play, Plus } from '@lucide/vue';
import { useRouter } from 'vue-router';
import { useExperiments, useStartRun } from '@/api/queries';
import ConfigDot from '@/components/ConfigDot.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { dateTime } from '@/lib/format';

const router = useRouter();
const experiments = useExperiments();
const startRun = useStartRun();

async function run(experimentId: string): Promise<void> {
  const started = await startRun.mutateAsync({ experimentId });
  await router.push({ name: 'run', params: { id: started.id } });
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">Experiments</h1>
        <p class="text-sm text-muted-foreground">
          Each experiment runs one task suite under two or more agent configurations and compares them.
        </p>
      </div>
      <Button as-child>
        <RouterLink to="/experiments/new"><Plus /> New experiment</RouterLink>
      </Button>
    </div>

    <ProblemsAlert :error="startRun.error.value ?? experiments.error.value" />

    <div v-if="experiments.isPending.value" class="grid gap-4 md:grid-cols-2">
      <Skeleton v-for="n in 3" :key="n" class="h-44" />
    </div>

    <p v-else-if="experiments.data.value?.length === 0" class="text-sm text-muted-foreground">
      No experiments yet. Add one in <code>experiments/*.yaml</code> or create one here.
    </p>

    <div v-else class="grid gap-4 md:grid-cols-2">
      <Card v-for="e in experiments.data.value" :key="e.id" class="flex flex-col">
        <CardHeader>
          <CardTitle>
            <RouterLink :to="{ name: 'experiment', params: { id: e.id } }" class="hover:underline">{{
              e.name
            }}</RouterLink>
          </CardTitle>
          <CardDescription>{{ e.description }}</CardDescription>
        </CardHeader>
        <CardContent class="flex-1 space-y-3 text-sm">
          <div class="flex flex-wrap gap-2">
            <Badge variant="secondary">Suite: {{ e.suite.name }}</Badge>
            <Badge variant="secondary">{{ e.trialsPerTask }} × per task</Badge>
            <Badge v-if="e.profileScope === 'sequence'" variant="secondary">Sequence scope</Badge>
            <Badge v-if="e.source === 'app'" variant="outline">Created in app</Badge>
          </div>
          <ul class="space-y-1">
            <li v-for="(c, i) in e.configs" :key="c.id" class="flex items-center gap-2">
              <ConfigDot :index="i" :label="c.label" />
              <span>{{ c.name }}</span>
              <span v-if="i === 0" class="text-xs text-muted-foreground">(baseline)</span>
            </li>
          </ul>
          <p v-if="e.lastRun" class="flex items-center gap-2 text-muted-foreground">
            Last run:
            <RouterLink :to="{ name: 'run', params: { id: e.lastRun.id } }" class="hover:underline">
              <StatusBadge :status="e.lastRun.status" />
            </RouterLink>
            <span class="text-xs">{{ dateTime(e.lastRun.createdAt) }}</span>
          </p>
          <p v-else class="text-muted-foreground">Not run yet.</p>
        </CardContent>
        <CardFooter class="gap-2">
          <Button :disabled="startRun.isPending.value" @click="run(e.id)"><Play /> Run</Button>
          <Button variant="outline" as-child>
            <RouterLink :to="{ name: 'experiment', params: { id: e.id } }">Details</RouterLink>
          </Button>
        </CardFooter>
      </Card>
    </div>
  </div>
</template>
