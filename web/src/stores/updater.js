import { defineStore } from 'pinia';
import { ElMessage } from 'element-plus';
import { api } from '../api/index.js';

let timer = null;

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export const useUpdaterStore = defineStore('updater', {
  state: () => ({
    checking: false,
    info: null,
    applying: false,
    restarting: false,
    task: null,
    misses: 0,
  }),
  actions: {
    async check() {
      this.checking = true;
      try {
        this.info = await api.checkUpdate();
        return this.info;
      } finally {
        this.checking = false;
      }
    },
    async apply() {
      if (this.applying) return;
      this.applying = true;
      this.restarting = false;
      this.task = null;
      this.misses = 0;
      try {
        const task = await api.applyUpdate();
        this.task = task;
        this.startPolling(task.id);
      } catch (err) {
        this.applying = false;
        throw err;
      }
    },
    startPolling(id) {
      stopTimer();
      const markRestarting = () => {
        stopTimer();
        this.applying = false;
        this.restarting = true;
        setTimeout(() => location.reload(), 4000);
      };
      timer = setInterval(async () => {
        try {
          const tasks = await api.tasks();
          const t = (tasks || []).find((x) => x.id === id);
          if (!t) {
            this.misses += 1;
            if (this.misses >= 4) markRestarting();
            return;
          }
          this.misses = 0;
          this.task = t;
          if (t.status === 'done') {
            stopTimer();
            if (t.restart) {
              markRestarting();
            } else {
              this.applying = false;
              ElMessage.success('更新完成，请手动重启面板服务后生效');
              this.check().catch(() => {});
            }
          } else if (t.status === 'failed') {
            stopTimer();
            this.applying = false;
            ElMessage.error(t.message || '更新失败');
          }
        } catch {
          this.misses += 1;
          if (this.misses >= 6) markRestarting();
        }
      }, 800);
    },
  },
});
