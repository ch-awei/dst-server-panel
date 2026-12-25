<template>
  <div class="init-page">
    <div class="init-top">
      <div class="row">
        <div class="brand-mark">DS</div>
        <div>
          <div class="init-title">DST 服务器面板 · 初始化</div>
          <div class="init-sub">两步完成：设置账号 → 检查环境，之后进面板自行导入存档、配置并启动</div>
        </div>
      </div>
      <el-tag size="small" effect="plain" :type="mode === 'mock' ? 'warning' : 'success'">
        {{ mode === 'mock' ? 'MOCK 演示模式' : 'LINUX' }}
      </el-tag>
    </div>

    <div v-if="!ready" class="init-card">
      <div class="loading-card">
        <el-icon class="is-loading" :size="22"><Loading /></el-icon>
        <span class="muted">正在检查初始化状态…</span>
      </div>
    </div>

    <div v-else class="init-card">
      <el-steps :active="step" align-center finish-status="success" class="steps">
        <el-step title="设置账号" />
        <el-step title="环境检查" />
      </el-steps>

      <!-- 1 账号 -->
      <div v-if="step === 0" class="step-body">
        <h3>设置管理员账号</h3>
        <p class="muted">面板为单账号模式，密码使用 bcrypt 存储，请妥善保管。</p>
        <el-form label-position="top" class="narrow">
          <el-form-item label="用户名">
            <el-input v-model="account.username" placeholder="至少 3 个字符" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="account.password" type="password" show-password placeholder="至少 8 位" />
          </el-form-item>
          <el-form-item label="确认密码">
            <el-input v-model="account.confirm" type="password" show-password @keyup.enter="createAccount" />
          </el-form-item>
        </el-form>
        <el-button type="primary" size="large" :loading="account.saving" @click="createAccount">下一步</el-button>
      </div>

      <!-- 2 环境 -->
      <div v-else class="step-body">
        <div class="toolbar">
          <div>
            <h3>环境检查</h3>
            <p class="muted">
              面板需要与游戏服在同一台 Linux 主机上，并依赖 tmux 与 steamcmd。
              <span v-if="env.checks.length" class="check-summary">
                {{ env.checks.filter((c) => c.ok).length }} / {{ env.checks.length }} 项通过
              </span>
            </p>
          </div>
          <div class="row">
            <el-button :icon="Refresh" :loading="env.loading" @click="checkEnv">重新检测</el-button>
            <el-button :icon="Download" :loading="env.installing" @click="installDst">安装 / 更新 DST</el-button>
          </div>
        </div>

        <div class="check-list" v-loading="env.loading">
          <div v-for="c in env.checks" :key="c.key" class="check-row">
            <el-icon :class="c.ok ? 'ok' : 'bad'">
              <CircleCheckFilled v-if="c.ok" />
              <CircleCloseFilled v-else />
            </el-icon>
            <div class="check-main">
              <div class="check-label">{{ c.label }}</div>
              <div class="mono muted">{{ c.detail }}</div>
              <div v-if="!c.ok && c.hint" class="check-hint">{{ c.hint }}</div>
            </div>
          </div>
        </div>

        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="环境不通过也能先进面板"
          style="margin-top: 1rem"
        >
          <div class="muted">
            这里只影响能否启动服务器。进入面板后可到「设置 → 环境检查」重新检测或安装依赖；
            存档导入、群组配置、MOD 与启动都在面板内完成。
          </div>
        </el-alert>

        <el-alert
          type="info"
          :closable="false"
          show-icon
          title="需要 sudo 的依赖请先执行一次 bootstrap 脚本"
          style="margin-top: 0.75rem"
        >
          <div class="code-block">sudo bash scripts/bootstrap.sh</div>
          <div class="muted" style="margin-top: 0.5rem">
            脚本会安装 steamcmd / tmux，并在没有 swap 时创建 2G swap。面板本身不需要 root。
          </div>
        </el-alert>

        <el-progress v-if="env.task" :percentage="env.task.percent || 0" style="margin-top: 1rem" />
        <div v-if="env.task" class="muted mono" style="margin-top: 0.5rem">{{ env.task.message }}</div>

        <div class="step-actions">
          <el-button v-if="!auth.initialized" @click="step = 0">上一步</el-button>
          <span v-else />
          <el-button type="primary" size="large" @click="finish">进入面板</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Refresh, Download, CircleCheckFilled, CircleCloseFilled, Loading,
} from '@element-plus/icons-vue';
import { api } from '../api/index.js';
import { useAuthStore } from '../stores/auth.js';

const router = useRouter();
const auth = useAuthStore();
const mode = computed(() => auth.mode);
const step = ref(0);
const ready = ref(false);

const account = reactive({ username: '', password: '', confirm: '', saving: false });
const env = reactive({ checks: [], loading: false, installing: false, task: null, poll: null });
const coreOk = computed(() => {
  const need = ['node', 'tmux', 'steamcmd', 'dst'];
  return need.every((k) => env.checks.find((c) => c.key === k)?.ok);
});

async function createAccount() {
  if (!account.username || account.username.length < 3) {
    ElMessage.warning('用户名至少 3 个字符');
    return;
  }
  if (account.password.length < 8) {
    ElMessage.warning('密码至少 8 位');
    return;
  }
  if (account.password !== account.confirm) {
    ElMessage.warning('两次输入的密码不一致');
    return;
  }
  account.saving = true;
  try {
    await auth.createAccount({ username: account.username, password: account.password });
    step.value = 1;
    await checkEnv();
  } catch {
    /* 错误提示由 http 拦截器统一处理 */
  } finally {
    account.saving = false;
  }
}

async function checkEnv() {
  env.loading = true;
  try {
    const data = await api.envCheck();
    env.checks = data.checks || [];
  } catch {
    /* ignore */
  } finally {
    env.loading = false;
  }
}

function pollTask(id, onDone) {
  clearInterval(env.poll);
  env.poll = setInterval(async () => {
    const tasks = await api.tasks().catch(() => []);
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    env.task = t;
    if (t.status === 'done' || t.status === 'failed') {
      clearInterval(env.poll);
      env.installing = false;
      if (t.status === 'done') {
        ElMessage.success('DST 服务端已就绪');
        await checkEnv();
      } else {
        ElMessage.error(t.message || '安装失败');
      }
      onDone?.(t);
    }
  }, 800);
}

async function installDst() {
  env.installing = true;
  try {
    const t = await api.installDst();
    env.task = t;
    pollTask(t.id);
  } catch {
    env.installing = false;
  }
}

function finish() {
  if (!coreOk.value) {
    ElMessage.warning('环境未全部通过，可先进面板，到「设置 → 环境检查」补齐依赖');
  }
  router.push('/');
}

onMounted(async () => {
  await auth.bootstrap();
  // 初始化只做两件事：建账号 + 看环境。账号已存在就没有可做的了
  if (auth.initialized) {
    ready.value = true;
    router.replace('/');
    return;
  }
  ready.value = true;
});

onBeforeUnmount(() => {
  clearInterval(env.poll);
});
</script>

<style scoped>
.init-page {
  min-height: 100vh;
  background: var(--el-bg-color-page);
  padding: 1.75rem 1.25rem 3.75rem;
}

.init-top {
  max-width: 61.25rem;
  margin: 0 auto 1.25rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.brand-mark {
  width: 2.5rem;
  height: 2.5rem;
  background: var(--el-color-primary);
  color: var(--el-color-white);
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-right: 0.75rem;
}

.init-title {
  font-weight: 650;
  font-size: var(--el-font-size-medium);
}

.init-sub {
  font-size: var(--el-font-size-extra-small);
  color: var(--el-text-color-secondary);
  margin-top: 0.25rem;
}

.init-card {
  max-width: 61.25rem;
  margin: 0 auto;
}

.loading-card {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-height: 11.25rem;
}

.steps {
  margin-bottom: 1.75rem;
}

.step-body h3 {
  margin: 0 0 0.5rem;
  font-size: var(--el-font-size-large);
}

.step-body > p.muted {
  margin: 0 0 1.25rem;
  font-size: var(--el-font-size-small);
}

.check-summary {
  margin-left: 0.5rem;
  color: var(--el-text-color-secondary);
}

.narrow {
  max-width: 23.75rem;
}

.check-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
}

.check-row {
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
  padding: 0.75rem;
}

.check-row .ok {
  color: var(--el-color-success);
  margin-top: 0.25rem;
}

.check-row .bad {
  color: var(--el-color-danger);
  margin-top: 0.25rem;
}

.check-label {
  font-weight: 600;
  font-size: var(--el-font-size-small);
}

.check-hint {
  font-size: var(--el-font-size-extra-small);
  color: var(--el-color-warning);
  margin-top: 0.25rem;
}

.step-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 1.5rem;
}

@media (max-width: 760px) {
  .check-list {
    grid-template-columns: 1fr;
  }
}
</style>
