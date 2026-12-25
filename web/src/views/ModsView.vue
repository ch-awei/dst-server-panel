<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">MOD 管理</h1>
        <p class="page-sub">
          文件存放在服务端 <span class="mono">mods/</span> 全局共享；启用状态与配置属于每个存档独立。
        </p>
      </div>
      <div class="row">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新</el-button>
        <el-button :icon="Download" :disabled="!clusterId" @click="updateAll">更新全部</el-button>
        <el-button type="primary" :icon="Plus" :disabled="!clusterId" @click="openAdd">添加 MOD</el-button>
      </div>
    </div>

    <el-empty v-if="!clusterId" description="请先启用一个存档">
      <el-button type="primary" @click="$router.push('/saves')">去存档管理</el-button>
    </el-empty>

    <template v-else>
      <div class="cluster-bar">
        <div class="row">
          <el-icon><Collection /></el-icon>
          <span>当前存档</span>
          <b>{{ clusterName }}</b>
          <el-tag size="small" effect="plain">{{ mods.length }} 个 MOD</el-tag>
        </div>
        <div class="muted">
          停止存档后才能修改启用状态与配置
        </div>
      </div>

      <div style="margin-top: 1rem">
        <el-table :data="mods" v-loading="loading" style="width: 100%">
          <el-table-column label="MOD" min-width="300">
            <template #default="{ row }">
              <div class="mod-cell">
                <el-image :src="row.preview" fit="cover" class="cover">
                  <template #error>
                    <div class="cover fallback">{{ (row.title || "M").slice(0, 1) }}</div>
                  </template>
                </el-image>
                <div class="mod-meta">
                  <div class="mod-title">
                    {{ row.title }}
                    <el-tag v-if="!row.installed" size="small" type="warning" effect="plain">未下载</el-tag>
                  </div>
                  <div class="mono muted">workshop-{{ row.id }}</div>
                  <div class="mod-desc muted">{{ row.description || '暂无描述' }}</div>
                </div>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="作者 / 更新" width="180">
            <template #default="{ row }">
              <div class="muted">{{ row.author || '—' }}</div>
              <div class="muted small">{{ row.timeUpdated ? formatDate(row.timeUpdated) : '—' }}</div>
            </template>
          </el-table-column>

          <el-table-column label="启用（地面 / 洞穴）" width="200">
            <template #default="{ row }">
              <div class="row" style="gap: 1rem">
                <div class="switch-cell">
                  <span class="muted small">地面</span>
                  <el-switch
                    :model-value="row.enabled.Master"
                    size="small"
                    :disabled="!canEdit"
                    @change="(v) => toggle(row, 'Master', v)"
                  />
                </div>
                <div class="switch-cell">
                  <span class="muted small">洞穴</span>
                  <el-switch
                    :model-value="row.enabled.Caves"
                    size="small"
                    :disabled="!canEdit || !hasCaves"
                    @change="(v) => toggle(row, 'Caves', v)"
                  />
                </div>
              </div>
            </template>
          </el-table-column>

          <el-table-column label="操作" width="170" align="right">
            <template #default="{ row }">
              <el-button size="small" :disabled="!row.schema.length" @click="openConfig(row)">配置</el-button>
              <el-button size="small" text type="danger" :disabled="!canEdit" @click="remove(row)">移除</el-button>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="!loading && !mods.length" class="empty-wrap">
          <el-empty description="这个存档还没有 MOD" />
        </div>
      </div>
    </template>

    <!-- 添加 -->
    <el-dialog v-model="add.visible" title="添加 MOD" width="32.5rem">
      <el-form label-position="top">
        <el-form-item label="创意工坊 ID 或链接">
          <el-input v-model="add.input" placeholder="例如 1185229307 或 https://steamcommunity.com/sharedfiles/filedetails/?id=1185229307" />
        </el-form-item>
      </el-form>
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="添加后会自动写入两个分片的 modoverrides.lua，并调用官方 -only_update_server_mods 下载。"
      />
      <el-progress v-if="add.task" :percentage="add.task.percent || 0" style="margin-top: 1rem" />
      <div v-if="add.task" class="muted mono" style="margin-top: 0.5rem">{{ add.task.message }}</div>
      <template #footer>
        <el-button @click="add.visible = false">关闭</el-button>
        <el-button type="primary" :loading="Boolean(add.task && add.task.status === 'running')" @click="submitAdd">
          添加
        </el-button>
      </template>
    </el-dialog>

    <!-- 配置 -->
    <el-dialog v-model="cfg.visible" :title="`配置 · ${cfg.mod?.title || ''}`" width="38.75rem" destroy-on-close>
      <el-alert
        v-if="!canEdit"
        type="warning"
        :closable="false"
        show-icon
        title="存档运行中，配置只读。请先停止后再修改。"
        style="margin-bottom: 0.75rem"
      />
      <el-empty v-if="!cfg.schema.length" description="该 MOD 没有可配置项" :image-size="70" />
      <el-form v-else label-position="top" :disabled="!canEdit">
        <el-form-item v-for="field in cfg.schema" :key="field.name" :label="field.label">
          <el-select v-if="field.choices.length" v-model="cfg.values[field.name]" style="width: 100%">
            <el-option v-for="c in field.choices" :key="String(c.value)" :label="c.label" :value="c.value" />
          </el-select>
          <el-switch v-else-if="field.type === 'boolean'" v-model="cfg.values[field.name]" />
          <el-input-number
            v-else-if="field.type === 'number'"
            v-model="cfg.values[field.name]"
            style="width: 12.5rem"
          />
          <el-input v-else v-model="cfg.values[field.name]" />
          <div v-if="field.hover" class="muted small" style="margin-top: 0.25rem">{{ field.hover }}</div>
        </el-form-item>
        <el-checkbox v-model="cfg.applyBoth">同时应用到洞穴分片</el-checkbox>
      </el-form>
      <template #footer>
        <el-button @click="cfg.visible = false">关闭</el-button>
        <el-button type="primary" :disabled="!canEdit || !cfg.schema.length" :loading="cfg.saving" @click="saveConfig">
          保存
        </el-button>
      </template>
    </el-dialog>
    <!-- 移除 -->
    <el-dialog v-model="removeDlg.visible" title="移除 MOD" width="30rem">
      <p style="margin-top: 0">
        将从存档 <b>{{ clusterName }}</b> 移除
        <b>{{ removeDlg.row?.title }}</b>，并重建 MOD 清单。
      </p>
      <el-checkbox v-model="removeDlg.deleteFiles">同时删除磁盘上的 MOD 文件</el-checkbox>
      <el-alert
        v-if="removeDlg.usedBy.length"
        type="warning"
        :closable="false"
        show-icon
        style="margin-top: 0.75rem"
        :title="`该 MOD 仍被 ${removeDlg.usedBy.join('、')} 引用，删除文件会影响这些存档。`"
      />
      <template #footer>
        <el-button @click="removeDlg.visible = false">取消</el-button>
        <el-button type="danger" :loading="removeDlg.loading" @click="confirmRemove">移除</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Refresh, Download, Plus, Grid, Collection } from '@element-plus/icons-vue';
import { api } from '../api/index.js';

const clusterId = ref('');
const clusterName = ref('');
const canEdit = ref(true);
const hasCaves = ref(false);
const mods = ref([]);
const loading = ref(false);

const add = reactive({ visible: false, input: '', task: null, poll: null });
const cfg = reactive({ visible: false, mod: null, schema: [], values: {}, applyBoth: true, saving: false });
const removeDlg = reactive({ visible: false, row: null, deleteFiles: false, loading: false, usedBy: [] });

function formatDate(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function load() {
  loading.value = true;
  try {
    const clusters = await api.clusters();
    const active = clusters.items.find((c) => c.active);
    clusterId.value = active?.id || '';
    clusterName.value = active?.name || '';
    canEdit.value = active ? !active.running : false;
    hasCaves.value = Boolean(active?.shards?.includes('Caves'));
    if (active) {
      const data = await api.mods(active.id);
      mods.value = data.items || [];
    } else {
      mods.value = [];
    }
  } catch {
    /* ignore */
  } finally {
    loading.value = false;
  }
}

async function toggle(row, shard, value) {
  try {
    mods.value = await api.updateMod(row.id, {
      clusterId: clusterId.value,
      enabled: value,
      shards: [shard],
    });
    ElMessage.success(`${row.title} 已${value ? '启用' : '停用'}（需重启生效）`);
  } catch {
    /* ignore */
  }
}

function openAdd() {
  add.input = '';
  add.task = null;
  add.visible = true;
}

function poleTask(taskId) {
  clearInterval(add.poll);
  add.poll = setInterval(async () => {
    const tasks = await api.tasks().catch(() => []);
    const t = tasks.find((x) => x.id === taskId);
    if (!t) return;
    add.task = t;
    if (t.status === 'done' || t.status === 'failed') {
      clearInterval(add.poll);
      if (t.status === 'done') {
        ElMessage.success('MOD 下载完成，重启服务器后生效');
        await load();
      } else {
        ElMessage.error(t.message || 'MOD 下载失败');
      }
    }
  }, 700);
}

async function submitAdd() {
  const id = (add.input.match(/(\d{5,})/) || [])[1];
  if (!id) {
    ElMessage.warning('请输入有效的创意工坊 ID 或链接');
    return;
  }
  try {
    const r = await api.addMod({ clusterId: clusterId.value, id });
    add.task = r.task;
    poleTask(r.task.id);
    mods.value = r.mods || mods.value;
  } catch {
    /* ignore */
  }
}

async function updateAll() {
  try {
    const r = await api.updateMods(clusterId.value);
    ElMessage.success('更新任务已开始');
    poleTask(r.task.id);
  } catch {
    /* ignore */
  }
}

function openConfig(row) {
  cfg.mod = row;
  cfg.schema = row.schema || [];
  cfg.applyBoth = true;
  cfg.values = {};
  for (const field of cfg.schema) {
    const current = row.config?.Master?.[field.name];
    cfg.values[field.name] = current !== undefined ? current : field.default;
  }
  cfg.visible = true;
}

async function saveConfig() {
  cfg.saving = true;
  try {
    const shards = cfg.applyBoth && hasCaves.value ? ['Master', 'Caves'] : ['Master'];
    mods.value = await api.updateMod(cfg.mod.id, {
      clusterId: clusterId.value,
      configuration_options: cfg.values,
      shards,
    });
    ElMessage.success('配置已保存（需重启生效）');
    cfg.visible = false;
  } catch {
    /* ignore */
  } finally {
    cfg.saving = false;
  }
}

function remove(row) {
  removeDlg.row = row;
  removeDlg.deleteFiles = false;
  removeDlg.usedBy = (row.usedBy || []).filter((c) => c !== clusterId.value);
  removeDlg.visible = true;
}

async function confirmRemove() {
  removeDlg.loading = true;
  try {
    mods.value = await api.removeMod(removeDlg.row.id, clusterId.value, removeDlg.deleteFiles);
    ElMessage.success('已移除');
    removeDlg.visible = false;
  } catch {
    /* ignore */
  } finally {
    removeDlg.loading = false;
  }
}

onMounted(load);
onBeforeUnmount(() => clearInterval(add.poll));
</script>

<style scoped>
.cluster-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  font-size: var(--el-font-size-small);
}

.mod-cell {
  display: flex;
  gap: 0.75rem;
  align-items: flex-start;
}

.cover {
  width: 3.5rem;
  height: 3.5rem;
  flex-shrink: 0;
  background: var(--el-fill-color-light);
}

.cover.fallback {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--el-color-white);
  font-weight: 700;
  font-size: var(--el-font-size-medium);
  background: var(--el-color-primary);
}

.mod-title {
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
}

.mod-desc {
  margin-top: 0.25rem;
  font-size: var(--el-font-size-extra-small);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.switch-cell {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  align-items: flex-start;
}

.small {
  font-size: var(--el-font-size-extra-small);
}
</style>
