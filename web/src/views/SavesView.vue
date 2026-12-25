<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 class="page-title">存档管理</h1>
        <p class="page-sub">
          同一时间只允许一个存档运行。启动其他存档前，请先停止当前正在运行的存档。
        </p>
      </div>
      <div class="row">
        <el-button :icon="Refresh" :loading="loading" @click="refresh">刷新</el-button>
        <el-button :icon="FolderAdd" @click="openImport">导入已有目录</el-button>
        <el-button type="primary" :icon="Upload" @click="openUpload">上传新存档</el-button>
      </div>
    </div>

    <el-table :data="items" v-loading="loading" style="width: 100%">
        <el-table-column label="存档" min-width="230">
          <template #default="{ row }">
            <div class="save-name">
              <div class="name">{{ row.name }}</div>
              <div class="mono muted">{{ row.dir }}</div>
            </div>
          </template>
        </el-table-column>

        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <el-tag v-if="row.running" type="success" effect="light" round>
              <span class="status-dot on" style="margin-right: 0.25rem"></span>运行中
            </el-tag>
            <el-tag v-else-if="row.active" type="primary" effect="plain" round>已启用</el-tag>
            <el-tag v-else type="info" effect="plain" round>已停用</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="分片" width="130">
          <template #default="{ row }">
            <el-tag v-for="s in row.shards" :key="s" size="small" effect="plain" class="shard-tag">
              {{ s === 'Master' ? '地面' : '洞穴' }}
            </el-tag>
          </template>
        </el-table-column>

        <el-table-column label="端口（地面 / 洞穴）" width="180">
          <template #default="{ row }">
            <span class="mono">{{ row.ports.master || '—' }}</span>
            <span class="muted"> / </span>
            <span class="mono">{{ row.ports.caves || '—' }}</span>
          </template>
        </el-table-column>

        <el-table-column label="体积" width="100">
          <template #default="{ row }">{{ formatSize(row.sizeBytes) }}</template>
        </el-table-column>

        <el-table-column label="在线" width="80">
          <template #default="{ row }">{{ row.running ? row.online : '—' }}</template>
        </el-table-column>

        <el-table-column label="操作" width="290" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.running" size="small" type="danger" plain @click="stop(row)">停止</el-button>
            <el-tooltip
              v-else-if="!row.active"
              :disabled="!runningItem"
              :content="`请先停止 ${runningItem?.name || ''}`"
              placement="top"
            >
              <span>
                <el-button size="small" :disabled="Boolean(runningItem)" @click="activate(row)">启用</el-button>
              </span>
            </el-tooltip>
            <el-tooltip
              v-else
              :disabled="Boolean(row.ports.master)"
              content="请先配置地面端口"
              placement="top"
            >
              <span>
                <el-button size="small" type="primary" :disabled="!row.ports.master" @click="start(row)">
                  启动
                </el-button>
              </span>
            </el-tooltip>

            <el-button size="small" @click="openConfig(row)">配置</el-button>

            <el-dropdown trigger="click" @command="(cmd) => onMore(cmd, row)">
              <el-button size="small" text>更多<el-icon><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="admins">管理员</el-dropdown-item>
                  <el-dropdown-item command="download">下载存档</el-dropdown-item>
                  <el-dropdown-item command="replace">上传覆盖</el-dropdown-item>
                  <el-dropdown-item v-if="row.active && !row.running" command="deactivate" divided>
                    停用
                  </el-dropdown-item>
                  <el-dropdown-item command="delete" divided>删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
      </el-table>

    <div v-if="!items.length" class="empty-wrap">
      <el-empty description="还没有存档，上传一个已建好的存档包开始" />
    </div>

    <el-alert type="warning" :closable="false" show-icon style="margin-top: 1rem">
      存档运行中时，配置、端口、MOD、上传覆盖、删除都会被锁定；停止后才能修改。
    </el-alert>

    <!-- 上传新存档 -->
    <el-dialog v-model="upload.visible" title="上传新存档" width="35rem" destroy-on-close>
      <el-upload
        drag
        :auto-upload="false"
        :limit="1"
        accept=".zip"
        :on-change="onFileChange"
        :on-remove="() => (upload.file = null)"
      >
        <el-icon class="el-icon--upload"><UploadFilled /></el-icon>
        <div class="el-upload__text">把存档 zip 拖到这里，或<em>点击选择</em></div>
        <template #tip>
          <div class="el-upload__tip">
            zip 内需包含 <span class="mono">Master/</span>（含 save 或 server.ini），可带 Caves 与 cluster.ini。
          </div>
        </template>
      </el-upload>
      <el-form label-position="top" style="margin-top: 1rem">
        <el-form-item label="存档目录名（可选）">
          <el-input v-model="upload.name" placeholder="留空则自动识别，例如 awei-world3" />
        </el-form-item>
      </el-form>
      <el-progress v-if="upload.uploading" :percentage="upload.progress" />
      <template #footer>
        <el-button @click="upload.visible = false">取消</el-button>
        <el-button type="primary" :loading="upload.uploading" @click="submitUpload">上传</el-button>
      </template>
    </el-dialog>

    <!-- 导入已有目录 -->
    <el-dialog v-model="importDlg.visible" title="从服务器导入存档" width="35rem">
      <div class="muted" style="margin-bottom: 0.75rem">
        扫描 <span class="mono">~/.klei/DoNotStarveTogether</span> 下已有的存档目录。
      </div>
      <el-table :data="importDlg.list" v-loading="importDlg.loading" size="small">
        <el-table-column prop="dir" label="目录" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag v-if="row.imported" size="small" type="info">已导入</el-tag>
            <el-tag v-else size="small" type="success">可导入</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="" width="90" align="right">
          <template #default="{ row }">
            <el-button size="small" :disabled="row.imported" @click="doImport(row)">导入</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!importDlg.loading && !importDlg.list.length" description="没有发现可导入的存档" />
    </el-dialog>

    <!-- 配置 -->
    <el-dialog v-model="config.visible" :title="`配置 · ${config.detail?.name || ''}`" width="40rem" destroy-on-close>
      <el-alert
        v-if="config.detail?.running"
        type="warning"
        :closable="false"
        show-icon
        title="存档正在运行，配置为只读。请先停止后再修改。"
        style="margin-bottom: 1rem"
      />
      <el-form v-if="config.detail" label-position="top" :disabled="config.detail.running">
        <div class="form-grid">
          <el-form-item label="群组名称">
            <el-input v-model="config.form.clusterName" maxlength="40" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="config.form.password" show-password placeholder="留空表示无密码" />
          </el-form-item>
          <el-form-item label="最大玩家数">
            <el-input-number v-model="config.form.maxPlayers" :min="1" :max="64" />
          </el-form-item>
          <el-form-item label="游戏模式">
            <el-select v-model="config.form.gameMode">
              <el-option label="生存" value="survival" />
              <el-option label="无尽" value="endless" />
              <el-option label="荒野" value="wilderness" />
            </el-select>
          </el-form-item>
          <el-form-item label="PVP">
            <el-switch v-model="config.form.pvp" />
          </el-form-item>
          <el-form-item label="语言">
            <el-select v-model="config.form.language">
              <el-option label="中文" value="zh" />
              <el-option label="English" value="en" />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item label="Cluster Token">
          <el-input v-model="config.form.token" type="password" show-password />
          <div class="muted field-tip">从 Klei 账户页面获取，写回 cluster_token.txt（0600）</div>
        </el-form-item>

        <el-divider content-position="left">端口</el-divider>
        <div class="form-grid three">
          <el-form-item>
            <template #label>地面端口 <span class="muted mono">Master/server.ini</span></template>
            <el-input-number v-model="config.form.ports.master" :min="1" :max="65535" controls-position="right" />
          </el-form-item>
          <el-form-item>
            <template #label>洞穴端口 <span class="muted mono">Caves/server.ini</span></template>
            <el-input-number v-model="config.form.ports.caves" :min="0" :max="65535" controls-position="right" />
          </el-form-item>
          <el-form-item>
            <template #label>分片互联 <span class="muted mono">cluster.ini</span></template>
            <el-input-number v-model="config.form.ports.shard" :min="1" :max="65535" controls-position="right" />
          </el-form-item>
        </div>
        <div class="muted field-tip">端口从上传的存档读取，不会被自动改写；修改会写回对应的 ini 文件。</div>
      </el-form>
      <template #footer>
        <el-button @click="config.visible = false">关闭</el-button>
        <el-button type="primary" :disabled="config.detail?.running" :loading="config.saving" @click="saveConfig">
          保存
        </el-button>
      </template>
    </el-dialog>

    <!-- 管理员 -->
    <el-dialog v-model="admin.visible" :title="`管理员 · ${admin.clusterName}`" width="35rem">
      <div class="muted" style="margin-bottom: 0.75rem">
        写入该存档目录下的 <span class="mono">adminlist.txt</span>，仅对本存档生效；玩家下次进服生效。
      </div>
      <div class="row" style="margin-bottom: 0.75rem">
        <el-input v-model="admin.kuid" placeholder="KU_xxxxxxxx" style="width: 12.5rem" />
        <el-input v-model="admin.alias" placeholder="备注（可选）" style="width: 9.5rem" />
        <el-button type="primary" @click="addAdmin">添加</el-button>
      </div>
      <el-table :data="admin.list" size="small">
        <el-table-column prop="kuid" label="KU_ID" />
        <el-table-column prop="alias" label="备注" />
        <el-table-column width="80" align="right">
          <template #default="{ row }">
            <el-button link type="danger" @click="removeAdmin(row)">移除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!admin.list.length" description="还没有管理员" :image-size="70" />
    </el-dialog>

    <!-- 上传覆盖 -->
    <el-dialog v-model="replace.visible" title="上传覆盖存档" width="32.5rem" destroy-on-close>
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="覆盖前会自动生成一份 pre-restore 备份；仅在该存档停止时允许操作。"
        style="margin-bottom: 1rem"
      />
      <el-upload :auto-upload="false" :limit="1" accept=".zip" :on-change="onReplaceFile">
        <el-button :icon="Upload">选择 zip 文件</el-button>
      </el-upload>
      <el-progress v-if="replace.uploading" :percentage="replace.progress" style="margin-top: 0.75rem" />
      <template #footer>
        <el-button @click="replace.visible = false">取消</el-button>
        <el-button type="primary" :loading="replace.uploading" @click="doReplace">覆盖</el-button>
      </template>
    </el-dialog>

    <!-- 删除 -->
    <el-dialog v-model="del.visible" title="删除存档" width="32.5rem">
      <el-alert
        type="error"
        :closable="false"
        show-icon
        :title="`即将删除存档「${del.target?.name}」，该操作不可撤销。`"
        style="margin-bottom: 1rem"
      />
      <el-form label-position="top">
        <el-form-item label="删除前是否备份？">
          <el-radio-group v-model="del.backup">
            <el-radio :label="true">先备份再删除（推荐）</el-radio>
            <el-radio :label="false">直接删除</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item :label="`输入目录名 ${del.target?.dir} 以确认`">
          <el-input v-model="del.confirm" placeholder="确认目录名" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="del.visible = false">取消</el-button>
        <el-button
          type="danger"
          :disabled="del.confirm !== del.target?.dir"
          :loading="del.loading"
          @click="confirmDelete"
        >
          删除
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Refresh, Upload, UploadFilled, FolderAdd, ArrowDown,
} from '@element-plus/icons-vue';
import { api, downloadUrl } from '../api/index.js';

const items = ref([]);
const loading = ref(false);
let timer = null;

const runningItem = computed(() => items.value.find((i) => i.running) || null);

const upload = reactive({ visible: false, file: null, name: '', uploading: false, progress: 0 });
const importDlg = reactive({ visible: false, list: [], loading: false });
const config = reactive({ visible: false, detail: null, saving: false, form: emptyForm() });
const admin = reactive({ visible: false, clusterId: '', clusterName: '', list: [], kuid: '', alias: '' });
const replace = reactive({ visible: false, clusterId: '', file: null, uploading: false, progress: 0 });
const del = reactive({ visible: false, target: null, backup: true, confirm: '', loading: false });

function emptyForm() {
  return {
    clusterName: '',
    password: '',
    maxPlayers: 6,
    gameMode: 'survival',
    pvp: false,
    language: 'zh',
    token: '',
    ports: { master: 0, caves: 0, shard: 0 },
  };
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

async function refresh() {
  loading.value = true;
  try {
    const data = await api.clusters();
    items.value = data.items || [];
  } catch {
    /* ignore */
  } finally {
    loading.value = false;
  }
}

async function activate(row) {
  try {
    await api.activateCluster(row.id);
    ElMessage.success(`已启用 ${row.name}`);
    await refresh();
  } catch {
    /* 拦截器提示 */
  }
}

async function deactivate(row) {
  try {
    await api.deactivateCluster(row.id);
    ElMessage.success('已停用');
    await refresh();
  } catch {
    /* ignore */
  }
}

async function start(row) {
  try {
    await api.start();
    ElMessage.success('启动指令已发送');
    setTimeout(refresh, 1200);
  } catch {
    /* ignore */
  }
}

async function stop(row) {
  try {
    await ElMessageBox.confirm(`确定停止「${row.name}」？玩家会被断开。`, '停止服务器', {
      type: 'warning',
      confirmButtonText: '停止',
    });
  } catch {
    return;
  }
  try {
    const r = await api.stop();
    ElMessage.success(r.forced ? '已强制结束' : '已停止');
    await refresh();
  } catch {
    /* ignore */
  }
}

function openUpload() {
  upload.file = null;
  upload.name = '';
  upload.progress = 0;
  upload.visible = true;
}

function onFileChange(file) {
  upload.file = file.raw;
}

async function submitUpload() {
  if (!upload.file) {
    ElMessage.warning('请选择 zip 文件');
    return;
  }
  const fd = new FormData();
  fd.append('file', upload.file);
  if (upload.name) fd.append('name', upload.name);
  upload.uploading = true;
  try {
    const rec = await api.uploadCluster(fd, (p) => (upload.progress = p));
    ElMessage.success(`存档 ${rec.id} 已导入，记得配置后启用`);
    upload.visible = false;
    await refresh();
  } catch {
    /* ignore */
  } finally {
    upload.uploading = false;
  }
}

async function openImport() {
  importDlg.visible = true;
  importDlg.loading = true;
  try {
    importDlg.list = await api.scanClusters();
  } finally {
    importDlg.loading = false;
  }
}

async function doImport(row) {
  try {
    await api.importCluster(row.dir);
    ElMessage.success(`已导入 ${row.dir}`);
    row.imported = true;
    await refresh();
  } catch {
    /* ignore */
  }
}

async function openConfig(row) {
  config.visible = true;
  config.detail = null;
  try {
    const detail = await api.cluster(row.id);
    config.detail = detail;
    config.form = {
      clusterName: detail.config.clusterName,
      password: detail.config.password,
      maxPlayers: detail.config.maxPlayers,
      gameMode: detail.config.gameMode,
      pvp: detail.config.pvp,
      language: detail.config.language,
      token: detail.config.token,
      ports: { ...detail.ports },
    };
  } catch {
    /* ignore */
  }
}

async function saveConfig() {
  config.saving = true;
  try {
    const f = config.form;
    await api.updateClusterConfig(config.detail.id, {
      config: {
        clusterName: f.clusterName,
        password: f.password,
        maxPlayers: f.maxPlayers,
        gameMode: f.gameMode,
        pvp: f.pvp,
        language: f.language,
        token: f.token,
      },
      ports: f.ports,
    });
    ElMessage.success('配置已保存');
    config.visible = false;
    await refresh();
  } catch {
    /* ignore */
  } finally {
    config.saving = false;
  }
}

async function openAdmins(row) {
  admin.clusterId = row.id;
  admin.clusterName = row.name;
  admin.visible = true;
  admin.kuid = '';
  admin.alias = '';
  admin.list = await api.admins(row.id).catch(() => []);
}

async function addAdmin() {
  if (!/^KU_[A-Za-z0-9]+$/.test(admin.kuid)) {
    ElMessage.warning('KU_ID 格式应为 KU_xxxxxxxx');
    return;
  }
  try {
    await api.addAdmin(admin.clusterId, { kuid: admin.kuid, alias: admin.alias });
    admin.list = await api.admins(admin.clusterId);
    admin.kuid = '';
    admin.alias = '';
    ElMessage.success('已添加');
  } catch {
    /* ignore */
  }
}

async function removeAdmin(row) {
  try {
    await api.removeAdmin(admin.clusterId, row.kuid);
    admin.list = await api.admins(admin.clusterId);
    ElMessage.success('已移除');
  } catch {
    /* ignore */
  }
}

function openReplace(row) {
  replace.clusterId = row.id;
  replace.file = null;
  replace.progress = 0;
  replace.visible = true;
}

function onReplaceFile(file) {
  replace.file = file.raw;
}

async function doReplace() {
  if (!replace.file) {
    ElMessage.warning('请选择 zip 文件');
    return;
  }
  const fd = new FormData();
  fd.append('file', replace.file);
  replace.uploading = true;
  try {
    await api.uploadSave(replace.clusterId, fd, (p) => (replace.progress = p));
    ElMessage.success('存档已覆盖');
    replace.visible = false;
    await refresh();
  } catch {
    /* ignore */
  } finally {
    replace.uploading = false;
  }
}

function openDelete(row) {
  del.target = row;
  del.backup = true;
  del.confirm = '';
  del.visible = true;
}

async function confirmDelete() {
  del.loading = true;
  try {
    const r = await api.deleteCluster(del.target.id, del.backup);
    ElMessage.success(r.backup ? '已删除，并保留了一份备份' : '已删除');
    del.visible = false;
    await refresh();
  } catch {
    /* ignore */
  } finally {
    del.loading = false;
  }
}

function onMore(cmd, row) {
  if (cmd === 'admins') openAdmins(row);
  else if (cmd === 'download') window.open(downloadUrl.cluster(row.id), '_blank');
  else if (cmd === 'replace') openReplace(row);
  else if (cmd === 'deactivate') deactivate(row);
  else if (cmd === 'delete') openDelete(row);
}

onMounted(async () => {
  await refresh();
  timer = setInterval(refresh, 8000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<style scoped>
.save-name .name {
  font-weight: 600;
  margin-bottom: 0.25rem;
}

.shard-tag {
  margin-right: 0.25rem;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 1rem;
}

.form-grid.three {
  grid-template-columns: repeat(3, 1fr);
}

.field-tip {
  font-size: var(--el-font-size-extra-small);
  margin-top: 0.25rem;
  line-height: 1.5;
}

@media (max-width: 760px) {
  .form-grid,
  .form-grid.three {
    grid-template-columns: 1fr;
  }
}
</style>
