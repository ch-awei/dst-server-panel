import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';

const routes = [
  { path: '/login', name: 'login', component: () => import('../views/LoginView.vue'), meta: { public: true } },
  { path: '/init', name: 'init', component: () => import('../views/InitView.vue'), meta: { public: true } },
  {
    path: '/',
    component: () => import('../layouts/AppLayout.vue'),
    children: [
      { path: '', name: 'dashboard', component: () => import('../views/DashboardView.vue'), meta: { title: '仪表盘' } },
      { path: 'saves', name: 'saves', component: () => import('../views/SavesView.vue'), meta: { title: '存档管理' } },
      { path: 'server', name: 'server', component: () => import('../views/ServerView.vue'), meta: { title: '服务器' } },
      { path: 'mods', name: 'mods', component: () => import('../views/ModsView.vue'), meta: { title: 'MOD 管理' } },
      { path: 'backups', name: 'backups', component: () => import('../views/BackupsView.vue'), meta: { title: '备份' } },
      { path: 'settings', name: 'settings', component: () => import('../views/SettingsView.vue'), meta: { title: '设置' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.bootstrapped) await auth.bootstrap();

  if (!auth.initialized && to.name !== 'init') return { name: 'init' };
  if (auth.initialized && to.name === 'init') return { name: 'dashboard' };
  if (auth.initialized && !auth.user && !to.meta.public) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
  if (auth.initialized && auth.user && to.name === 'login') return { name: 'dashboard' };
  return true;
});

export default router;
