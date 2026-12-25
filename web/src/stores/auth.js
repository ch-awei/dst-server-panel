import { defineStore } from 'pinia';
import { api } from '../api/index.js';

export const useAuthStore = defineStore('auth', {
  state: () => ({
    bootstrapped: false,
    initialized: false,
    setupCompleted: false,
    clusterCount: 0,
    mode: 'linux',
    user: null,
  }),
  actions: {
    async bootstrap() {
      try {
        const status = await api.initStatus();
        this.initialized = status.initialized;
        this.setupCompleted = status.setupCompleted;
        this.clusterCount = status.clusterCount;
        this.mode = status.mode;
        if (status.initialized) {
          try {
            this.user = await api.me();
          } catch {
            this.user = null;
          }
        }
      } finally {
        this.bootstrapped = true;
      }
    },
    async login(username, password) {
      this.user = await api.login({ username, password });
      await this.bootstrap();
      return this.user;
    },
    async logout() {
      await api.logout().catch(() => {});
      this.user = null;
    },
    async createAccount(payload) {
      this.user = await api.createAccount(payload);
      await this.bootstrap();
    },
  },
});
