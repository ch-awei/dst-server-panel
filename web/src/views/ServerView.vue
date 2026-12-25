<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">服务器</h1>
        <p class="page-sub">启停控制、控制台命令与实时日志。</p>
      </div>
      <div class="row">
        <el-button :icon="Refresh" @click="loadStatus">刷新状态</el-button>
        <el-button v-if="status.running" :icon="RefreshRight" @click="restart">重启</el-button>
        <el-button v-if="status.running" type="danger" plain :icon="VideoPause" @click="stop">停止</el-button>
        <el-button v-else type="primary" :icon="VideoPlay" :disabled="!status.cluster" @click="start">启动</el-button>
      </div>
    </div>

    <el-empty v-if="!status.cluster" description="请先在存档管理中启用一个存档">
      <el-button type="primary" @click="$router.push('/saves')">去存档管理</el-button>
    </el-empty>

    <template v-else>
      <div class="status-bar">
          <div class="row-wrap">
            <el-tag :type="status.running ? 'success' : 'info'" effect="light" round>
              <span class="status-dot" :class="status.running ? 'on' : 'off'"></span>
              {{ status.running ? '运行中' : '已停止' }}
            </el-tag>
            <span class="muted">{{ status.cluster.name }}</span>
            <el-divider direction="vertical" />
            <span class="shard-state">
              地面
              <el-tag size="small" :type="status.shards?.Master?.running ? 'success' : 'info'" effect="plain">
                {{ status.shards?.Master?.running ? '运行' : '停止' }}
              </el-tag>
            </span>
            <span class="shard-state">
              洞穴
              <el-tag size="small" :type="status.shards?.Caves?.running ? 'success' : 'info'" effect="plain">
                {{ status.shards?.Caves?.running ? '运行' : '停止' }}
              </el-tag>
            </span>
            <el-divider direction="vertical" />
            <span class="muted">在线 {{ status.online || 0 }} 人</span>
            <span class="muted" v-if="status.startedAt">· 启动于 {{ formatTime(status.startedAt) }}</span>
          </div>
        <div class="muted mono">端口 {{ status.cluster.ports?.master }} / {{ status.cluster.ports?.caves }}</div>
      </div>

      <div class="console-panel">
        <div class="console-head">
          <div class="row">
            <el-icon><Cpu /></el-icon>
            <b>控制台</b>
            <el-tag size="small" effect="plain">发送到 {{ shard }}</el-tag>
          </div>
          <div class="row">
            <el-radio-group v-model="shard" size="small" @change="reconnect">
              <el-radio-button label="Master">地面</el-radio-button>
              <el-radio-button label="Caves">洞穴</el-radio-button>
            </el-radio-group>
          </div>
        </div>

        <div class="preset-row">
          <el-button size="small" :disabled="!status.running" @click="send('c_save()')">保存世界</el-button>
          <el-button size="small" :disabled="!status.running" @click="announce">公告</el-button>
          <el-button size="small" :disabled="!status.running" @click="send('c_listallplayers()')">玩家列表</el-button>
          <el-button size="small" :disabled="!status.running" @click="rollback">回滚 1 次</el-button>
          <span class="muted preset-tip">回滚会回到上一份存档快照，慎用</span>
        </div>

        <div class="console">
          <span class="prompt">$</span>
          <input
            v-model="command"
            :disabled="!status.running"
            placeholder="输入控制台命令，例如 c_save()"
            @keyup.enter="send(command)"
          />
          <el-button size="small" type="primary" :disabled="!status.running || !command" @click="send(command)">
            发送
          </el-button>
        </div>
      </div>

      <div class="log-panel">
        <div class="log-head">
          <div class="row">
            <b>运行日志</b>
            <el-tag size="small" effect="plain">server_log.txt</el-tag>
            <span class="muted">{{ filteredLogs.length }} 行</span>
          </div>
          <div class="row">
            <el-input v-model="keyword" size="small" placeholder="搜索日志" clearable style="width: 11.25rem" />
            <el-switch v-model="autoScroll" size="small" active-text="自动滚动" />
            <el-button size="small" text @click="clearLogs">清空显示</el-button>
          </div>
        </div>
        <div ref="logBox" class="log-view">
          <div
            v-for="(line, i) in filteredLogs"
            :key="i"
            class="log-line"
            :class="lineClass(line)"
          >{{ line }}</div>
          <div v-if="!filteredLogs.length" class="muted">暂无日志</div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, RefreshRight, VideoPlay, VideoPause, Cpu } from '@element-plus/icons-vue';
import { api } from '../api/index.js';

const status = ref({ cluster: null, running: false, shards: {} });
const shard = ref('Master');
const logs = ref([]);
const keyword = ref('');
const autoScroll = ref(true);
const command = ref('');
const logBox = ref(null);
let statusTimer = null;
let source = null;

const filteredLogs = computed(() => {
  if (!keyword.value) return logs.value;
  const k = keyword.value.toLowerCase();
  return logs.value.filter((l) => l.toLowerCase().includes(k));
});

function formatTime(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function lineClass(line) {
  if (/error|failed|exception/i.test(line)) return 'err';
  if (/Sim paused|Join Announcement|Leave Announcement/.test(line)) return 'ok';
  if (/Shutting down|Saving/.test(line)) return 'warn';
  return '';
}

async function scrollToBottom() {
  if (!autoScroll.value) return;
  await nextTick();
  if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight;
}

function addLine(line) {
  logs.value.push(line);
  if (logs.value.length > 3000) logs.value.splice(0, logs.value.length - 3000);
  scrollToBottom();
}

async function loadStatus() {
  try {
    status.value = await api.status();
  } catch {
    /* ignore */
  }
}

async function loadLogs() {
  if (!status.value.cluster) return;
  try {
    logs.value = (await api.logs(shard.value, 500)) || [];
    scrollToBottom();
  } catch {
    /* ignore */
  }
}

function disconnect() {
  if (source) {
    source.close();
    source = null;
  }
}

function connect() {
  disconnect();
  if (!status.value.cluster) return;
  source = new EventSource(`/api/server/logs/stream?shard=${shard.value}`);
  source.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.line) addLine(data.line);
    } catch {
      /* ignore */
    }
  };
}

async function reconnect() {
  await loadLogs();
  connect();
}

async function start() {
  try {
    await api.start();
    ElMessage.success('启动指令已发送');
    await loadStatus();
    setTimeout(reconnect, 800);
  } catch {
    /* ignore */
  }
}

async function stop() {
  try {
    await ElMessageBox.confirm('停止后玩家会被断开，确定继续？', '停止服务器', { type: 'warning' });
  } catch {
    return;
  }
  const r = await api.stop().catch(() => null);
  if (r) {
    ElMessage.success(r.forced ? '已强制结束' : '已停止');
    await loadStatus();
  }
}

async function restart() {
  try {
    await ElMessageBox.confirm('重启会断开当前玩家，确定继续？', '重启服务器', { type: 'warning' });
  } catch {
    return;
  }
  const r = await api.restart().catch(() => null);
  if (r) {
    ElMessage.success('重启指令已发送');
    await loadStatus();
    setTimeout(reconnect, 1200);
  }
}

async function announce() {
  let text = '';
  try {
    const r = await ElMessageBox.prompt('公告内容', '发送公告', {
      inputPlaceholder: '例如：今晚 10 点维护',
      inputValidator: (v) => (v && v.length <= 120 ? true : '请输入 1-120 字'),
    });
    text = r.value;
  } catch {
    return;
  }
  send(`c_announce("${text.replace(/"/g, '\\"')}")`, true);
}

async function rollback() {
  try {
    await ElMessageBox.confirm('将回滚到上一份存档快照，可能丢失最近进度。确定？', '回滚世界', {
      type: 'warning',
      confirmButtonText: '回滚',
    });
  } catch {
    return;
  }
  send('c_rollback(1)', true);
}

async function send(cmd, skipConfirm = false) {
  const text = String(cmd || '').trim();
  if (!text) return;
  if (!status.value.running) {
    ElMessage.warning('服务器未运行');
    return;
  }
  if (/[\r\n]/.test(text)) {
    ElMessage.warning('命令不能包含换行');
    return;
  }
  if (/c_regenerateworld/i.test(text)) {
    ElMessage.error('面板不提供重生成世界命令');
    return;
  }
  if (!skipConfirm) {
    try {
      await ElMessageBox.confirm(`向 ${shard.value} 发送：${text}`, '执行控制台命令', {
        type: 'warning',
        confirmButtonText: '发送',
      });
    } catch {
      return;
    }
  }
  try {
    await api.command({ shard: shard.value, command: text });
    ElMessage.success('已发送，输出请查看日志');
    command.value = '';
  } catch {
    /* ignore */
  }
}

function clearLogs() {
  logs.value = [];
}

onMounted(async () => {
  await loadStatus();
  await loadLogs();
  connect();
  statusTimer = setInterval(loadStatus, 5000);
});

onBeforeUnmount(() => {
  clearInterval(statusTimer);
  disconnect();
});

watch(autoScroll, (v) => {
  if (v) scrollToBottom();
});
</script>

<style scoped>
.status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
  flex-wrap: wrap;
}

.shard-state {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-size: var(--el-font-size-small);
  color: var(--el-text-color-regular);
}

.console-panel {
  margin-bottom: 1rem;
}

.console-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.75rem;
}

.preset-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}

.preset-tip {
  font-size: var(--el-font-size-extra-small);
}

.console {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.prompt {
  color: var(--el-color-success-light-5);
  font-family: 'JetBrains Mono', monospace;
}

.log-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}

.log-line.err {
  color: var(--el-color-danger-light-3);
}

.log-line.ok {
  color: var(--el-color-success-light-3);
}

.log-line.warn {
  color: var(--el-color-warning-light-5);
}
</style>
