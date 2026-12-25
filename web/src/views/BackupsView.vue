<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">备份</h1>
        <p class="page-sub">
          全员退出（Master 日志出现 Sim paused 且无人在线）时自动备份；2 小时窗口内多次触发只保留最后一次。
        </p>
      </div>
      <div class="row">
        <el-select v-model="selected" style="width: 12rem" @change="load">
          <el-option v-for="c in clusters" :key="c.id" :label="c.name" :value="c.id" />
        </el-select>
        <el-button :icon="Setting" @click="openSettings">备份策略</el-button>
        <el-button type="primary" :icon="Camera" :disabled="!selected" :loading="creating" @click="backupNow">
          立即备份
        </el-button>
      </div>
    </div>

    <el-empty v-if="!clusters.length" description="还没有存档">
      <el-button type="primary" @click="$router.push('/saves')">去存档管理</el-button>
    </el-empty>

    <template v-else>
      <div class="grid-cards">
        <div>
          <div class="stat-label"><el-icon><Files /></el-icon>备份份数</div>
          <div class="stat-value">{{ items.length }}</div>
          <div class="stat-hint">目录 ~/dst-backups/{{ selected }}</div>
        </div>
        <div>
          <div class="stat-label"><el-icon><Coin /></el-icon>占用空间</div>
          <div class="stat-value">{{ formatSize(totalSize) }}</div>
          <div class="stat-hint">按存档独立计算</div>
        </div>
        <div>
          <div class="stat-label"><el-icon><Timer /></el-icon>当前窗口</div>
          <div class="stat-value">{{ windowText }}</div>
          <div class="stat-hint">窗口内只保留最后一份</div>
        </div>
      </div>

      <div style="margin-top: 1rem">
        <el-table :data="items" v-loading="loading" style="width: 100%">
          <el-table-column label="时间" width="180">
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="类型" width="110">
            <template #default="{ row }">
              <el-tag size="small" :type="tagType(row.trigger)" effect="plain">{{ triggerText(row.trigger) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="存档" width="160">
            <template #default="{ row }">{{ clusterName(row.clusterId) }}</template>
          </el-table-column>
          <el-table-column label="大小" width="100">
            <template #default="{ row }">{{ formatSize(row.size) }}</template>
          </el-table-column>
          <el-table-column label="窗口起点" min-width="160">
            <template #default="{ row }">
              <span class="muted">{{ row.windowStart ? formatTime(row.windowStart) : '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="备注" min-width="160">
            <template #default="{ row }">
              <span class="muted">{{ row.note || '—' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="210" align="right">
            <template #default="{ row }">
              <el-button size="small" :disabled="isRunning(row.clusterId)" @click="restore(row)">还原</el-button>
              <el-button size="small" text @click="download(row)">下载</el-button>
              <el-button size="small" text type="danger" @click="remove(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <div v-if="!loading && !items.length" class="empty-wrap">
          <el-empty description="还没有备份" />
        </div>
      </div>

      <el-alert type="warning" :closable="false" show-icon style="margin-top: 1rem">
        还原会先停止校验：运行中的存档不允许还原；还原前会自动生成一份 pre-restore 备份，避免二次误操作。
      </el-alert>
    </template>

    <el-dialog v-model="settings.visible" title="备份策略" width="32.5rem">
      <el-form label-position="top">
        <el-form-item label="全员退出自动备份">
          <el-switch v-model="settings.form.pauseTrigger" />
          <div class="muted small">Master 日志出现 Sim paused 且在线为 0 时触发</div>
        </el-form-item>
        <el-form-item label="合并窗口（分钟）">
          <el-input-number v-model="settings.form.pauseWindowMinutes" :min="10" :max="1440" />
          <div class="muted small">同一窗口内多次触发只保留最后一次</div>
        </el-form-item>
        <el-form-item label="备份前先保存世界">
          <el-switch v-model="settings.form.saveBeforeBackup" />
        </el-form-item>
        <el-form-item label="保留份数">
          <el-input-number v-model="settings.form.keepCount" :min="1" :max="500" />
        </el-form-item>
        <el-form-item label="保留天数">
          <el-input-number v-model="settings.form.keepDays" :min="1" :max="365" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="settings.visible = false">取消</el-button>
        <el-button type="primary" :loading="settings.saving" @click="saveSettings">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Setting, Camera, Files, Coin, Timer } from '@element-plus/icons-vue';
import { api, downloadUrl } from '../api/index.js';

const clusters = ref([]);
const selected = ref('');
const items = ref([]);
const pauseGroups = ref({});
const loading = ref(false);
const creating = ref(false);
const settings = reactive({ visible: false, saving: false, form: {} });

const totalSize = computed(() => items.value.reduce((s, i) => s + (i.size || 0), 0));
const windowText = computed(() => {
  const g = pauseGroups.value[selected.value];
  if (!g) return '暂无窗口';
  return `始于 ${formatTime(g.anchorAt).slice(5)}`;
});

function clusterName(id) {
  return clusters.value.find((c) => c.id === id)?.name || id;
}

function isRunning(id) {
  return Boolean(clusters.value.find((c) => c.id === id)?.running);
}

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
    const data = await api.backups(selected.value);
    items.value = data.items || [];
    pauseGroups.value = data.pauseGroups || {};
  } catch {
    /* ignore */
  } finally {
    loading.value = false;
  }
}

async function loadClusters() {
  const data = await api.clusters();
  clusters.value = data.items || [];
  const active = clusters.value.find((c) => c.active) || clusters.value[0];
  selected.value = selected.value || active?.id || '';
  if (selected.value) await load();
}

async function backupNow() {
  creating.value = true;
  try {
    await api.createBackup({ clusterId: selected.value, note: '手动备份' });
    ElMessage.success('备份完成');
    await load();
  } catch {
    /* ignore */
  } finally {
    creating.value = false;
  }
}

async function restore(row) {
  try {
    await ElMessageBox.confirm(
      `将把「${clusterName(row.clusterId)}」还原到 ${formatTime(row.createdAt)} 的状态。当前进度可能丢失，确定？`,
      '还原备份',
      { type: 'warning', confirmButtonText: '还原' },
    );
  } catch {
    return;
  }
  const r = await api.restoreBackup(row.id).catch(() => null);
  if (r) {
    ElMessage.success('已还原，启动服务器即可生效');
    await load();
  }
}

function download(row) {
  window.open(downloadUrl.backup(row.id), '_blank');
}

async function remove(row) {
  try {
    await ElMessageBox.confirm('删除后无法恢复，确定删除这份备份？', '删除备份', { type: 'warning' });
  } catch {
    return;
  }
  await api.deleteBackup(row.id).catch(() => null);
  ElMessage.success('已删除');
  await load();
}

async function openSettings() {
  const s = await api.settings();
  settings.form = { ...s.backup };
  settings.visible = true;
}

async function saveSettings() {
  settings.saving = true;
  try {
    await api.saveBackupSettings(settings.form);
    ElMessage.success('策略已保存');
    settings.visible = false;
  } catch {
    /* ignore */
  } finally {
    settings.saving = false;
  }
}

onMounted(loadClusters);
</script>

<style scoped>
.small {
  font-size: var(--el-font-size-extra-small);
  margin-top: 0.25rem;
}
</style>
