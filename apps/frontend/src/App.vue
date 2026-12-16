<script setup lang="ts">
import { FlaskConical, Moon, Sun } from '@lucide/vue';
import { RouterLink, RouterView } from 'vue-router';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/composables/useTheme';

const { dark, toggle } = useTheme();
const links = [
  { to: '/', label: 'Experiments' },
  { to: '/catalog', label: 'Tasks & configs' },
];
</script>

<template>
  <div class="min-h-screen">
    <header class="border-b bg-card">
      <div class="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3">
        <RouterLink to="/" class="flex items-center gap-2 font-semibold">
          <FlaskConical class="size-5" aria-hidden="true" />
          Agent Evals
        </RouterLink>
        <nav class="flex gap-1" aria-label="Main">
          <RouterLink
            v-for="link in links"
            :key="link.to"
            :to="link.to"
            class="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            exact-active-class="bg-accent text-foreground"
          >
            {{ link.label }}
          </RouterLink>
        </nav>
        <Button
          variant="ghost"
          size="icon"
          class="ml-auto"
          :aria-label="dark ? 'Switch to light mode' : 'Switch to dark mode'"
          @click="toggle"
        >
          <Sun v-if="dark" class="size-4" />
          <Moon v-else class="size-4" />
        </Button>
      </div>
    </header>
    <main class="mx-auto max-w-6xl px-4 py-6">
      <!-- Keyed by path: New task and Edit task share a page, and must not share its state. -->
      <RouterView :key="$route.path" />
    </main>
  </div>
</template>
