<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">仪表盘</h1>
        <p class="page-sub">当前存档的运行状态、在线情况与最近日志。</p>
      </div>
      <div class="row">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button v-if="status.running" type="danger" plain :icon="VideoPause" @click="stop">停止服务器</el-button>
        <el-button v-else type="primary" :icon="VideoPlay" :disabled="!canStart" @click="start">启动服务器</el-button>
      </div>
    </div>

    <el-empty
      v-if="!status.cluster"
      :description="clusterTotal ? '还没有启用的存档' : '还没有导入任何存档'"
    >
      <el-button type="primary" @click="$router.push('/saves')">
        {{ clusterTotal ? '去存档管理' : '导入第一个存档' }}
      </el-button>
    </el-empty>

    <template v-else>
      <div class="grid-cards">
        <div>
          <div class="stat-label"><span class="status-dot" :class="status.running ? 'on' : 'off'"></span>运行状态</div>
          <div class="stat-value">{{ status.running ? '运行中' : '已停止' }}</div>
          <div class="stat-hint">
            {{ status.cluster.name }} · {{ shardText }}
          </div>
        </div>
        <div>
          <div class="stat-label"><el-icon><User /></el-icon>在线玩家</div>
          <div class="stat-value">{{ status.running ? status.online : '—' }}</div>
          <div class="stat-hint">{{ status.players?.length ? status.players.join('、') : '暂无玩家' }}</div>
        </div>
        <div>
          <div class="stat-label"><el-icon><Sunny /></el-icon>游戏天数</div>
          <div class="stat-value">{{ status.day ?? '—' }}</div>
          <div class="stat-hint">从存档 meta 解析</div>
        </div>
        <div>
          <div class="stat-label"><el-icon><FolderOpened /></el-icon>存档体积</div>
          <div class="stat-value">{{ formatSize(status.saveSize) }}</div>
          <div class="stat-hint">启动时间：{{ status.startedAt ? formatTime(status.startedAt) : '—' }}</div>
        </div>
      </div>

      <div class="grid-main">
        <div>
          <div class="toolbar">
            <div>
              <div class="section-title">最近日志</div>
              <div class="muted section-sub">Master 分片 · 自动刷新</div>
            </div>
            <div class="row">
              <el-button text :icon="Document" @click="$router.push('/server')">打开控制台</el-button>
              <el-button text type="primary" @click="loadLogs">刷新日志</el-button>
            </div>
          </div>
          <div ref="logBox" class="log-view">
            <div v-for="(line, i) in logs" :key="i" class="log-line">{{ line }}</div>
            <div v-if="!logs.length" class="muted">暂无日志，启动服务器后这里会实时滚动。</div>
          </div>
        </div>

        <div class="stack">
          <div>
            <div class="section-title">存档信息</div>
            <div class="info-list">
              <div class="info-row"><span>存档目录</span><b class="mono">{{ status.cluster.id }}</b></div>
              <div class="info-row"><span>地面端口</span><b>{{ status.cluster.ports?.master || '未设置' }}</b></div>
              <div class="info-row"><span>洞穴端口</span><b>{{ status.cluster.ports?.caves || '未设置' }}</b></div>
              <div class="info-row"><span>分片互联</span><b>{{ status.cluster.ports?.shard || '未设置' }}</b></div>
              <div class="info-row"><span>游戏天数</span><b>{{ status.day ?? '—' }}</b></div>
            </div>
          </div>

          <div>
            <div class="toolbar">
              <div class="section-title">备份</div>
              <el-button text type="primary" :loading="backingUp" @click="backupNow">立即备份</el-button>
            </div>
            <div class="muted section-sub">
              全员退出触发自动备份，2 小时窗口内只保留最后一次。
            </div>
            <div class="backup-list">
              <div v-for="b in backups.slice(0, 3)" :key="b.id" class="backup-row">
                <el-tag size="small" :type="tagType(b.trigger)" effect="plain">{{ triggerText(b.trigger) }}</el-tag>
                <span class="muted">{{ formatTime(b.createdAt) }}</span>
                <span class="mono muted">{{ formatSize(b.size) }}</span>
              </div>
              <div v-if="!backups.length" class="muted">还没有备份记录</div>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, VideoPlay, VideoPause, User, Sunny, FolderOpened, Document } from '@element-plus/icons-vue';
import { api } from '../api/index.js';

const status = ref({ cluster: null, running: false });
const clusterTotal = ref(0);
const logs = ref([]);
const backups = ref([]);
const loading = ref(false);
const backingUp = ref(false);
const logBox = ref(null);
let timer = null;

const canStart = computed(() => {
  if (!status.value.cluster) return false;
  if (status.value.running) return false;
  return Boolean(status.value.cluster.ports?.master);
});

const shardText = computed(() => {
  const s = status.value.shards || {};
  const parts = [];
  if (s.Master?.running) parts.push('地面');
  if (s.Caves?.running) parts.push('洞穴');
  return parts.length ? parts.join(' + ') : '无分片运行';
});

function formatSize(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatTime(t) {
  if (!t) return '—';
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const triggerText = (t) =>
  ({ 'sim-paused': '自动', manual: '手动', 'pre-restore': '还原前', 'pre-delete': '删除前', cron: '定时' })[t] || t;
const tagType = (t) => (t === 'sim-paused' ? 'success' : t === 'manual' ? 'primary' : 'info');

async function load() {
  loading.value = true;
  try {
    status.value = await api.status();
    const list = await api.clusters().catch(() => null);
    clusterTotal.value = list?.items?.length || 0;
    if (status.value.cluster) {
      const data = await api.backups(status.value.cluster.id);
      backups.value = data.items || [];
    }
  } catch {
    /* 拦截器已提示 */
  } finally {
    loading.value = false;
  }
}

async function loadLogs() {
  if (!status.value.cluster) return;
  try {
    logs.value = (await api.logs('Master', 40)) || [];
    requestAnimationFrame(() => {
      if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight;
    });
  } catch {
    /* ignore */
  }
}

async function start() {
  try {
    await api.start();
    ElMessage.success('启动指令已发送');
    await load();
  } catch (err) {
    if (err.payload?.code === 'CLUSTER_RUNNING') {
      ElMessage.warning(err.message);
    }
  }
}

async function stop() {
  try {
    await ElMessageBox.confirm('停止后玩家会被断开，确定停止服务器？', '停止服务器', {
      type: 'warning',
      confirmButtonText: '停止',
      cancelButtonText: '取消',
    });
  } catch {
    return;
  }
  try {
    const r = await api.stop();
    ElMessage.success(r.forced ? '已强制结束，请检查存档完整性' : '服务器已停止');
    await load();
  } catch {
    /* ignore */
  }
}

async function backupNow() {
  if (!status.value.cluster) return;
  backingUp.value = true;
  try {
    await api.createBackup({ clusterId: status.value.cluster.id, note: '仪表盘手动备份' });
    ElMessage.success('备份完成');
    await load();
  } catch {
    /* ignore */
  } finally {
    backingUp.value = false;
  }
}

onMounted(async () => {
  await load();
  await loadLogs();
  timer = setInterval(async () => {
    await load();
    await loadLogs();
  }, 6000);
});

onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.grid-main {
  display: grid;
  grid-template-columns: minmax(0, 2.1fr) minmax(17.5rem, 1fr);
  gap: 1rem;
  margin-top: 1rem;
}

.section-title {
  font-weight: 600;
  font-size: var(--el-font-size-base);
}

.section-sub {
  font-size: var(--el-font-size-extra-small);
  margin-top: 0.25rem;
}

.info-list {
  margin-top: 0.75rem;
  display: flex;
  flex-direction: column;
}

.info-row {
  display: flex;
  justify-content: space-between;
  padding: 0.5rem 0;
  font-size: var(--el-font-size-small);
}

.info-row span {
  color: var(--el-text-color-secondary);
}

.backup-list {
  margin-top: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  font-size: var(--el-font-size-small);
}

.backup-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 0.5rem;
  align-items: center;
}

@media (max-width: 1100px) {
  .grid-main {
    grid-template-columns: 1fr;
  }
}
</style>
