<template>
  <el-container class="layout">
    <el-aside :width="collapsed ? '4.5rem' : '13.75rem'" class="aside">
      <div class="brand" :class="{ mini: collapsed }">
        <div class="brand-mark">DST</div>
        <div v-if="!collapsed" class="brand-text">
          <div class="brand-title">DST Panel</div>
          <div class="brand-sub">饥荒联机版 · 服务器管理</div>
        </div>
      </div>

      <el-menu :default-active="activeMenu" router :collapse="collapsed" class="menu">
        <el-menu-item index="/">
          <el-icon><Odometer /></el-icon>
          <template #title>仪表盘</template>
        </el-menu-item>
        <el-menu-item index="/saves">
          <el-icon><Files /></el-icon>
          <template #title>存档管理</template>
        </el-menu-item>
        <el-menu-item index="/server">
          <el-icon><Monitor /></el-icon>
          <template #title>服务器</template>
        </el-menu-item>
        <el-menu-item index="/mods">
          <el-icon><Grid /></el-icon>
          <template #title>MOD 管理</template>
        </el-menu-item>
        <el-menu-item index="/backups">
          <el-icon><Clock /></el-icon>
          <template #title>备份</template>
        </el-menu-item>
        <el-menu-item index="/settings">
          <el-icon><Setting /></el-icon>
          <template #title>设置</template>
        </el-menu-item>
      </el-menu>
    </el-aside>

    <el-container>
      <el-header class="header">
        <div class="row">
          <el-button text circle class="collapse-btn" @click="collapsed = !collapsed">
            <el-icon><Fold v-if="!collapsed" /><Expand v-else /></el-icon>
          </el-button>
          <div>
            <div class="header-title">{{ route.meta.title || 'DST 面板' }}</div>
            <div class="header-sub" v-if="runningCluster">
              <span class="status-dot on"></span>正在运行：{{ runningCluster.name }}
            </div>
            <div class="header-sub" v-else>
              <span class="status-dot off"></span>当前没有运行中的存档
            </div>
          </div>
        </div>
        <div class="row">
          <el-tag
            v-if="updater.info?.available"
            size="small"
            type="warning"
            effect="plain"
            class="update-tag"
            @click="promptUpdate(updater.info, updater)"
          >
            发现新版本
          </el-tag>
          <el-tag v-if="activeCluster" size="small" effect="plain" type="info">
            当前存档：{{ activeCluster.name }}
          </el-tag>
          <el-dropdown trigger="click" @command="onCommand">
            <span class="user">
              <el-avatar :size="28">{{ (auth.user?.username || 'A').slice(0, 1).toUpperCase() }}</el-avatar>
              <span class="user-name">{{ auth.user?.username }}</span>
              <el-icon><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="settings">设置</el-dropdown-item>
                <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>

      <el-main class="main">
        <router-view v-slot="{ Component }">
          <component :is="Component" />
        </router-view>
      </el-main>
    </el-container>

    <el-dialog
      :model-value="updater.applying || updater.restarting"
      title="更新面板"
      width="26rem"
      :close-on-click-modal="false"
      :close-on-press-escape="false"
      :show-close="false"
    >
      <div class="update-dialog">
        <el-progress
          :percentage="updater.task?.percent || 0"
          :status="updater.task?.status === 'failed' ? 'exception' : undefined"
        />
        <div class="muted mono update-msg">{{ updater.task?.message || '准备中…' }}</div>
        <div v-if="updater.restarting" class="muted update-msg">
          更新完成，面板服务正在重启，页面将在几秒后自动刷新…
        </div>
      </div>
    </el-dialog>
  </el-container>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useUpdaterStore } from '../stores/updater.js';
import { promptUpdate } from '../utils/updatePrompt.js';
import { api } from '../api/index.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const updater = useUpdaterStore();
const collapsed = ref(window.innerWidth < 980);
const clusters = ref([]);
let timer = null;

const activeMenu = computed(() => route.path);
const activeCluster = computed(() => clusters.value.find((c) => c.active) || null);
const runningCluster = computed(() => clusters.value.find((c) => c.running) || null);

async function load() {
  try {
    const data = await api.clusters();
    clusters.value = data.items || [];
  } catch {
    /* ignore */
  }
}

function onCommand(cmd) {
  if (cmd === 'logout') {
    auth.logout().then(() => router.push('/login'));
  } else if (cmd === 'settings') {
    router.push('/settings');
  }
}

async function checkUpdateAfterLogin() {
  try {
    const info = await updater.check();
    if (info?.available) await promptUpdate(info, updater);
  } catch {
    /* 检查更新失败不影响正常使用 */
  }
}

onMounted(() => {
  load();
  timer = setInterval(load, 15000);
  checkUpdateAfterLogin();
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.layout {
  height: 100vh;
  background: var(--el-bg-color-page);
}

.aside {
  background: var(--el-bg-color);
  display: flex;
  flex-direction: column;
  transition: width 0.2s ease;
  overflow: hidden;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 1.25rem 1rem 1rem;
}

.brand.mini {
  justify-content: center;
  padding: 1.25rem 0.5rem 1rem;
}

.brand-mark {
  width: 2.5rem;
  height: 2.25rem;
  background: var(--el-color-primary);
  color: var(--el-color-white);
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--el-font-size-small);
  letter-spacing: 0.5px;
  flex-shrink: 0;
}

.brand-title {
  font-weight: 650;
  font-size: var(--el-font-size-base);
  line-height: 1.2;
}

.brand-sub {
  font-size: var(--el-font-size-extra-small);
  color: var(--el-text-color-secondary);
  margin-top: 0.25rem;
  white-space: nowrap;
}

.menu {
  flex: 1;
}

.header {
  height: 4rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--el-bg-color);
  padding: 0 1.25rem;
}

.collapse-btn {
  margin-right: 0.25rem;
}

.header-title {
  font-weight: 600;
  font-size: var(--el-font-size-medium);
  line-height: 1.3;
}

.header-sub {
  font-size: var(--el-font-size-extra-small);
  color: var(--el-text-color-secondary);
  margin-top: 0.25rem;
  display: flex;
  align-items: center;
}

.user {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
  outline: none;
}

.user-name {
  font-size: var(--el-font-size-small);
  color: var(--el-text-color-regular);
}

.main {
  padding: 0;
  overflow-y: auto;
}

.update-tag {
  cursor: pointer;
}

.update-dialog {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.update-msg {
  word-break: break-all;
  line-height: 1.5;
}

@media (max-width: 760px) {
  .user-name {
    display: none;
  }
  .header {
    padding: 0 0.75rem;
  }
}
</style>
