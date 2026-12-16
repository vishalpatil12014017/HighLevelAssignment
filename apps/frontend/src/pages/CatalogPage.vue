<script setup lang="ts">
import { Pencil, Plus, RefreshCw } from '@lucide/vue';
import { ref, watchEffect } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import { useConfigs, useSuite, useSuites, useSyncCatalog } from '@/api/queries';
import JudgeBadges from '@/components/JudgeBadges.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { judgedBy } from '@/lib/judging';

const route = useRoute();
const suites = useSuites();
const configs = useConfigs();
const sync = useSyncCatalog();
// After creating a task or config, the form links back here with ?suite=… or ?tab=configs.
const selected = ref<string | undefined>(typeof route.query.suite === 'string' ? route.query.suite : undefined);
const tab = ref(route.query.tab === 'configs' ? 'configs' : 'tasks');
const suite = useSuite(selected);

watchEffect(() => {
  if (!selected.value && suites.data.value?.[0]) selected.value = suites.data.value[0].slug;
});

const summary = (c: { created: number; updated: number; archived: number; unchanged: number }) =>
  `${c.created} new, ${c.updated} updated, ${c.archived} archived, ${c.unchanged} unchanged`;
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">Tasks &amp; configs</h1>
        <p class="text-sm text-muted-foreground">
          Defined as YAML in <code>tasks/</code>, <code>configs/</code> and <code>experiments/</code>, imported at
          startup. Tasks can be added and edited here, and configurations added; they are saved as YAML files too.
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button as-child>
          <RouterLink :to="{ name: 'new-task', query: selected ? { suite: selected } : {} }"
            ><Plus /> New task</RouterLink
          >
        </Button>
        <Button as-child variant="secondary">
          <RouterLink :to="{ name: 'new-config' }"><Plus /> New configuration</RouterLink>
        </Button>
        <Button variant="outline" :disabled="sync.isPending.value" @click="sync.mutate()">
          <RefreshCw :class="{ 'animate-spin': sync.isPending.value }" /> Re-sync from YAML
        </Button>
      </div>
    </div>

    <ProblemsAlert :error="sync.error.value" />
    <Alert v-if="sync.data.value">
      <AlertTitle>Catalog synced</AlertTitle>
      <AlertDescription>
        <p>
          Configs: {{ summary(sync.data.value.configs) }} · Tasks: {{ summary(sync.data.value.tasks) }} · Experiments:
          {{ summary(sync.data.value.experiments) }}
        </p>
        <ul v-if="sync.data.value.errors.length" class="mt-2 list-disc pl-4">
          <li v-for="e in sync.data.value.errors" :key="e.file">
            <code>{{ e.file }}</code>: <span class="whitespace-pre-wrap">{{ e.message }}</span>
          </li>
        </ul>
      </AlertDescription>
    </Alert>

    <Tabs v-model="tab">
      <TabsList>
        <TabsTrigger value="tasks">Task suites</TabsTrigger>
        <TabsTrigger value="configs">Agent configurations</TabsTrigger>
      </TabsList>

      <TabsContent value="tasks" class="space-y-4">
        <div class="flex flex-wrap gap-2" role="group" aria-label="Suites">
          <Button
            v-for="s in suites.data.value"
            :key="s.slug"
            size="sm"
            :variant="selected === s.slug ? 'secondary' : 'ghost'"
            @click="selected = s.slug"
          >
            {{ s.name }} ({{ s.taskCount }})
          </Button>
        </div>
        <Card v-if="suite.data.value">
          <CardHeader>
            <CardTitle>{{ suite.data.value.name }}</CardTitle>
            <CardDescription>{{ suite.data.value.description }}</CardDescription>
          </CardHeader>
          <CardContent>
            <ol class="divide-y">
              <li v-for="(t, i) in suite.data.value.tasks" :key="t.id" class="space-y-2 py-3 text-sm">
                <p class="flex flex-wrap items-center gap-2">
                  <span class="text-muted-foreground tabular-nums">{{ i + 1 }}.</span>
                  <JudgeBadges :types="judgedBy(t.scorers)" />
                  <strong>{{ t.name }}</strong>
                  <Badge v-if="t.difficulty" variant="secondary">{{ t.difficulty }}</Badge>
                  <Badge v-for="tag in t.tags" :key="tag" variant="outline">{{ tag }}</Badge>
                  <span class="text-xs text-muted-foreground">limit {{ t.timeoutSec }} s</span>
                  <Button as-child size="sm" variant="ghost" class="ml-auto h-7">
                    <RouterLink
                      :to="{ name: 'edit-task', params: { suite: suite.data.value.slug, task: t.slug } }"
                      :aria-label="`Edit ${t.name}`"
                      ><Pencil /> Edit</RouterLink
                    >
                  </Button>
                </p>
                <p class="whitespace-pre-wrap pl-6 text-muted-foreground">{{ t.prompt }}</p>
                <p class="flex flex-wrap gap-1 pl-6">
                  <Badge v-for="(s, j) in t.scorers" :key="j" variant="secondary"
                    >{{ s.type }}<template v-if="!s.required"> · optional</template>: {{ s.name ?? s.type }}</Badge
                  >
                </p>
                <p v-if="t.source" class="pl-6 text-xs text-muted-foreground">
                  From {{ t.source.benchmark }} ({{ t.source.license }}),
                  <a v-if="t.source.url" :href="t.source.url" target="_blank" rel="noreferrer" class="underline">{{
                    t.source.id
                  }}</a>
                  <template v-else>{{ t.source.id }}</template>
                </p>
                <p v-if="t.fixtures.length" class="pl-6 text-xs text-muted-foreground">
                  Files: <code v-for="f in t.fixtures" :key="f.path" class="mr-2">{{ f.path }}</code>
                </p>
              </li>
            </ol>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="configs">
        <Card>
          <CardContent class="pt-6">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead>Tools</TableHead>
                  <TableHead>Skills</TableHead>
                  <TableHead>Memory</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow v-for="c in configs.data.value" :key="c.id">
                  <TableCell>
                    <p class="font-medium">{{ c.name }}</p>
                    <p class="text-xs text-muted-foreground">
                      <code>configs/{{ c.slug }}.yaml</code>
                    </p>
                  </TableCell>
                  <TableCell>{{ c.provider }}/{{ c.model }}</TableCell>
                  <TableCell>{{ c.toolsets.length ? c.toolsets.join(', ') : 'Hermes defaults' }}</TableCell>
                  <TableCell>{{ c.skills.length ? c.skills.join(', ') : '—' }}</TableCell>
                  <TableCell>{{ c.memoryEnabled ? 'On' : 'Off' }}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  </div>
</template>
