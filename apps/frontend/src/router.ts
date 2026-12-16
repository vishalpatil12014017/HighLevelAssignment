import { createRouter, createWebHistory } from 'vue-router';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'experiments', component: () => import('./pages/ExperimentsPage.vue') },
    { path: '/experiments/new', name: 'new-experiment', component: () => import('./pages/NewExperimentPage.vue') },
    {
      path: '/experiments/:id',
      name: 'experiment',
      component: () => import('./pages/ExperimentPage.vue'),
      props: true,
    },
    { path: '/runs/:id', name: 'run', component: () => import('./pages/RunPage.vue'), props: true },
    { path: '/trials/:id', name: 'trial', component: () => import('./pages/TrialPage.vue'), props: true },
    { path: '/catalog', name: 'catalog', component: () => import('./pages/CatalogPage.vue') },
    { path: '/tasks/new', name: 'new-task', component: () => import('./pages/NewTaskPage.vue') },
    {
      path: '/suites/:suite/tasks/:task/edit',
      name: 'edit-task',
      component: () => import('./pages/NewTaskPage.vue'),
      props: (route) => ({ editSuite: route.params.suite, editTask: route.params.task }),
    },
    { path: '/configs/new', name: 'new-config', component: () => import('./pages/NewConfigPage.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
