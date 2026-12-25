<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">设置</h1>
        <p class="page-sub">全局路径、账号与操作审计。存档级配置请在「存档管理」中修改。</p>
      </div>
    </div>

    <el-alert
      v-if="mode === 'mock'"
      type="warning"
      :closable="false"
      show-icon
      title="当前为 MOCK 演示模式"
      description="所有命令都在本地模拟，不会操作真实 DST 服务端。生产环境请在 Linux 主机上以 RUNTIME_MODE=linux 启动。"
      style="margin-bottom: 1rem"
    />

    <div class="grid">
      <div>
        <div class="section-title">路径</div>
        <el-form label-position="top" style="margin-top: 0.75rem">
          <el-form-item label="DST 服务端目录">
            <el-input v-model="form.paths.dstHome" />
          </el-form-item>
          <el-form-item label="存档根目录">
            <el-input v-model="form.paths.clusterRoot" />
          </el-form-item>
          <el-form-item label="备份目录">
            <el-input v-model="form.paths.backupDir" />
          </el-form-item>
          <el-form-item label="steamcmd">
            <el-input v-model="form.paths.steamcmd" />
          </el-form-item>
          <el-form-item label="面板启动时自动拉起当前启用的存档">
            <el-switch v-model="form.autoStart" />
          </el-form-item>
        </el-form>
        <el-button type="primary" :loading="saving" @click="savePaths">保存路径</el-button>
      </div>

      <div class="stack">
        <div>
          <div class="section-title">账号</div>
          <el-form label-position="top" style="margin-top: 0.75rem">
            <el-form-item label="用户名">
              <el-input :model-value="username" disabled />
            </el-form-item>
            <el-form-item label="原密码">
              <el-input v-model="pwd.oldPassword" type="password" show-password />
            </el-form-item>
            <el-form-item label="新密码（至少 8 位）">
              <el-input v-model="pwd.newPassword" type="password" show-password />
            </el-form-item>
          </el-form>
          <el-button :loading="pwd.saving" @click="changePassword">修改密码</el-button>
        </div>

        <div>
          <div class="section-title">运行信息</div>
          <div class="info-list">
            <div class="info-row"><span>模式</span><b>{{ mode === 'mock' ? 'MOCK' : 'LINUX' }}</b></div>
            <div class="info-row"><span>版本</span><b>{{ version }}</b></div>
            <div class="info-row path"><span>备份目录</span><b class="mono">{{ resolved.backupDir }}</b></div>
            <div class="info-row path"><span>群组根目录</span><b class="mono">{{ resolved.clusterRoot }}</b></div>
          </div>
        </div>

        <div>
          <div class="section-title">检查更新</div>
          <div class="info-list">
            <div class="info-row">
              <span>当前提交</span>
              <b class="mono">{{ updater.info?.current?.short || '未知' }}</b>
            </div>
            <div v-if="updater.info?.latest" class="info-row">
              <span>最新提交</span>
              <b>{{ updater.info.latest.short }} · {{ updater.info.latest.subject }}</b>
            </div>
          </div>
          <p v-if="updater.info?.reason" class="update-tip muted">{{ updater.info.reason }}</p>
          <p v-else-if="updater.info && updater.info.available" class="update-tip warn">发现新版本，可立即更新</p>
          <p v-else-if="updater.info" class="update-tip ok">当前已是最新版本</p>
          <div class="row">
            <el-button :icon="Refresh" :loading="updater.checking" @click="manualCheckUpdate">检查更新</el-button>
            <el-button
              v-if="updater.info?.available"
              type="primary"
              :loading="updater.applying"
              @click="promptUpdate(updater.info, updater)"
            >
              立即更新
            </el-button>
          </div>
        </div>
      </div>
    </div>

    <div style="margin-top: 1rem">
      <div class="toolbar">
        <div>
          <div class="row" style="gap: 0.5rem">
            <div class="section-title">环境检查</div>
            <el-tag v-if="env.checks.length" size="small" effect="plain" :type="coreOk ? 'success' : 'warning'">
              {{ coreOk ? '核心依赖就绪' : '核心依赖未就绪' }}
            </el-tag>
          </div>
          <p class="page-sub" style="margin: 0.25rem 0 0">
            面板依赖 tmux 与 steamcmd，DST 服务端需已安装。改了路径或升级系统后可在此重新检测。
          </p>
        </div>
        <div class="row">
          <el-button :icon="Refresh" :loading="env.loading" @click="checkEnv">重新检测</el-button>
          <el-button :icon="Download" :loading="env.installing" @click="installDst">安装 / 更新 DST</el-button>
        </div>
      </div>

      <div class="check-grid" v-loading="env.loading">
        <div v-for="c in env.checks" :key="c.key" class="check-row">
          <el-icon :class="c.ok ? 'ok' : 'bad'">
            <CircleCheckFilled v-if="c.ok" />
            <CircleCloseFilled v-else />
          </el-icon>
          <div>
            <div class="check-label">{{ c.label }}</div>
            <div class="mono muted">{{ c.detail }}</div>
            <div v-if="!c.ok && c.hint" class="check-hint">{{ c.hint }}</div>
          </div>
        </div>
      </div>
      <el-empty v-if="!env.loading && !env.checks.length" description="还没有检测结果" :image-size="60" />

      <el-progress v-if="env.task" :percentage="env.task.percent || 0" style="margin-top: 1rem" />
      <div v-if="env.task" class="muted mono" style="margin-top: 0.5rem">{{ env.task.message }}</div>
    </div>

    <div style="margin-top: 1rem">
      <div class="toolbar">
        <div class="section-title">操作审计</div>
        <el-button text :icon="Refresh" @click="loadAudit">刷新</el-button>
      </div>
      <el-table :data="audit" size="small" v-loading="auditLoading" max-height="380">
        <el-table-column label="时间" width="170">
          <template #default="{ row }">{{ formatTime(row.at) }}</template>
        </el-table-column>
        <el-table-column prop="user" label="用户" width="110" />
        <el-table-column prop="action" label="操作" width="170" />
        <el-table-column prop="detail" label="详情" min-width="220" show-overflow-tooltip />
        <el-table-column prop="ip" label="IP" width="130" />
      </el-table>
      <el-empty v-if="!auditLoading && !audit.length" description="暂无审计记录" :image-size="70" />
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { CircleCheckFilled, CircleCloseFilled, Download, Refresh } from '@element-plus/icons-vue';
import { api } from '../api/index.js';
import { useUpdaterStore } from '../stores/updater.js';
import { promptUpdate } from '../utils/updatePrompt.js';

const mode = ref('linux');
const updater = useUpdaterStore();
const version = ref('2.2.0');
const username = ref('');
const resolved = ref({});
const audit = ref([]);
const auditLoading = ref(false);
const saving = ref(false);
const form = reactive({ paths: { dstHome: '', clusterRoot: '', backupDir: '', steamcmd: 'steamcmd' }, autoStart: false });
const pwd = reactive({ oldPassword: '', newPassword: '', saving: false });
const env = reactive({ checks: [], loading: false, installing: false, task: null, poll: null });
const coreOk = computed(() => {
  const need = ['node', 'tmux', 'steamcmd', 'dst'];
  const list = env.checks || [];
  return list.length > 0 && need.every((k) => list.find((c) => c.key === k)?.ok);
});

function formatTime(t) {
  if (!t) return '—';
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function load() {
  const s = await api.settings();
  mode.value = s.mode;
  version.value = s.version;
  username.value = s.username;
  form.paths = { ...s.paths };
  form.autoStart = s.autoStart;
  resolved.value = s.resolvedPaths || {};
}

async function savePaths() {
  saving.value = true;
  try {
    await api.saveSettings({ paths: form.paths, autoStart: form.autoStart });
    ElMessage.success('已保存');
    await load();
  } catch {
    /* ignore */
  } finally {
    saving.value = false;
  }
}

async function changePassword() {
  if (!pwd.oldPassword || pwd.newPassword.length < 8) {
    ElMessage.warning('请填写原密码，新密码至少 8 位');
    return;
  }
  pwd.saving = true;
  try {
    await api.changePassword({ oldPassword: pwd.oldPassword, newPassword: pwd.newPassword });
    ElMessage.success('密码已修改');
    pwd.oldPassword = '';
    pwd.newPassword = '';
  } catch {
    /* ignore */
  } finally {
    pwd.saving = false;
  }
}

async function loadAudit() {
  auditLoading.value = true;
  try {
    audit.value = await api.audit();
  } catch {
    /* ignore */
  } finally {
    auditLoading.value = false;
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

function pollTask(id) {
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

async function manualCheckUpdate() {
  try {
    const info = await updater.check();
    if (info?.available) {
      await promptUpdate(info, updater);
    } else if (info?.reason) {
      ElMessage.info(info.reason);
    } else {
      ElMessage.success('当前已是最新版本');
    }
  } catch {
    /* 忽略，由请求拦截器提示 */
  }
}

onMounted(async () => {
  await load().catch(() => {});
  await Promise.all([loadAudit(), checkEnv().catch(() => {})]);
});

onBeforeUnmount(() => {
  clearInterval(env.poll);
});
</script>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(18.75rem, 1fr);
  gap: 1rem;
}

.section-title {
  font-weight: 600;
}

.info-list {
  margin-top: 0.75rem;
}

.update-tip {
  margin: 0 0 0.75rem;
  font-size: var(--el-font-size-small);
}

.update-tip.ok {
  color: var(--el-color-success);
}

.update-tip.warn {
  color: var(--el-color-warning);
}

.info-row {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.5rem 0;
  font-size: var(--el-font-size-small);
}

.info-row span {
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.info-row b {
  font-weight: 500;
  text-align: right;
  word-break: break-all;
}

/* 长路径单独占一行，避免标签与值挤在一起后折行错位 */
.info-row.path {
  flex-direction: column;
  gap: 0.25rem;
}

.info-row.path span {
  white-space: normal;
}

.info-row.path b {
  text-align: left;
  color: var(--el-text-color-regular);
  line-height: 1.5;
}

.check-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.75rem;
  margin-top: 1rem;
}

.check-row {
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
  padding: 0.75rem;
  font-size: var(--el-font-size-extra-small);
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

@media (max-width: 980px) {
  .grid {
    grid-template-columns: 1fr;
  }
  .check-grid {
    grid-template-columns: 1fr;
  }
}
</style>
