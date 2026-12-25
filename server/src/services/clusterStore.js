import fsp from 'node:fs/promises';
import path from 'node:path';
import { getPaths, files } from '../config.js';
import { readJson, updateJson, dirSize, pathExists } from '../db/jsonStore.js';
import { HttpError, validName, assertInside } from '../lib/paths.js';
import * as configSvc from './clusterConfig.js';
import * as processSvc from './process.js';
import * as backupSvc from './backup.js';
import { extractZip } from '../lib/archive.js';
import { resetCluster } from './playerState.js';

const EMPTY = { activeId: null, items: [] };

export async function allClusters() {
  const data = await readJson(files.clusters, EMPTY);
  return data.items || [];
}

export async function getCluster(id) {
  const items = await allClusters();
  const item = items.find((c) => c.id === id);
  if (!item) throw new HttpError(404, 'CLUSTER_NOT_FOUND', '存档不存在');
  return item;
}

export async function activeClusterId() {
  const data = await readJson(files.clusters, EMPTY);
  return data.activeId || null;
}

export async function uniqueName(base) {
  const items = await allClusters();
  const names = new Set(items.map((c) => c.id));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base}${i}`)) i++;
  return `${base}${i}`;
}

async function saveItems(items, activeId) {
  const current = await readJson(files.clusters, EMPTY);
  await updateJson(files.clusters, EMPTY, (data) => {
    data.items = items;
    data.activeId = activeId !== undefined ? activeId : data.activeId;
    return data;
  });
  return current;
}

async function makeRecord(dir) {
  const paths = getPaths();
  const clusterDir = assertInside(paths.clusterRoot, path.join(paths.clusterRoot, dir));
  const cfg = await configSvc.readClusterConfig(clusterDir);
  return {
    id: dir,
    dir,
    name: cfg.clusterName,
    enabled: false,
    shards: cfg.shards,
    ports: cfg.ports,
    portsFrom: 'server.ini',
    sizeBytes: await dirSize(clusterDir),
    createdAt: new Date().toISOString(),
    lastStartedAt: null,
    lastBackupAt: null,
    note: '',
  };
}

export async function refreshCluster(id) {
  const item = await getCluster(id);
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, id);
  const cfg = await configSvc.readClusterConfig(clusterDir);
  const merged = {
    ...item,
    name: cfg.clusterName,
    shards: cfg.shards,
    ports: cfg.ports,
    sizeBytes: await dirSize(clusterDir),
  };
  await updateJson(files.clusters, EMPTY, (data) => {
    const idx = (data.items || []).findIndex((c) => c.id === id);
    if (idx >= 0) data.items[idx] = merged;
    return data;
  });
  return merged;
}

export async function validateClusterDir(dir) {
  const hasMaster = await pathExists(path.join(dir, 'Master'));
  if (!hasMaster) {
    throw new HttpError(400, 'INVALID_SAVE', '存档包内未找到 Master 目录');
  }
  const hasSaveOrIni =
    (await pathExists(path.join(dir, 'Master', 'save'))) ||
    (await pathExists(path.join(dir, 'Master', 'server.ini')));
  if (!hasSaveOrIni) {
    throw new HttpError(400, 'INVALID_SAVE', 'Master 目录缺少 save 或 server.ini');
  }
}

export async function createFromZip(zipPath, desiredName) {
  const paths = getPaths();
  await fsp.mkdir(paths.clusterRoot, { recursive: true });
  const tmpRoot = path.join(paths.clusterRoot, `.tmp-${Date.now()}`);
  await fsp.mkdir(tmpRoot, { recursive: true });

  try {
    await extractZip(zipPath, tmpRoot);
    const entries = await fsp.readdir(tmpRoot, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    let source = tmpRoot;
    if (dirs.length === 1 && !(await pathExists(path.join(tmpRoot, 'Master')))) {
      source = path.join(tmpRoot, dirs[0].name);
    }
    await validateClusterDir(source);

    const fallback = path.basename(source) === path.basename(tmpRoot) ? 'cluster' : path.basename(source);
    const requested = desiredName || fallback;
    if (!validName(requested)) {
      throw new HttpError(400, 'INVALID_NAME', '存档名只能包含字母、数字、下划线、短横线');
    }
    const dirName = await uniqueName(requested);
    const target = path.join(paths.clusterRoot, dirName);
    await fsp.rename(source, target).catch(async () => {
      await fsp.cp(source, target, { recursive: true });
    });

    if (!(await pathExists(path.join(target, 'cluster_token.txt')))) {
      await fsp.writeFile(path.join(target, 'cluster_token.txt'), '', { mode: 0o600 });
    }
    if (!(await pathExists(path.join(target, 'adminlist.txt')))) {
      await fsp.writeFile(path.join(target, 'adminlist.txt'), '', { mode: 0o600 });
    }

    const record = await makeRecord(dirName);
    await updateJson(files.clusters, EMPTY, (data) => {
      data.items = data.items || [];
      data.items.push(record);
      return data;
    });
    return record;
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
}

export async function importExisting(dirName) {
  if (!validName(dirName)) throw new HttpError(400, 'INVALID_NAME', '目录名不合法');
  const paths = getPaths();
  const dir = path.join(paths.clusterRoot, dirName);
  await validateClusterDir(dir);
  const existing = await allClusters();
  if (existing.some((c) => c.id === dirName)) {
    throw new HttpError(409, 'CLUSTER_EXISTS', '该存档已导入');
  }
  const record = await makeRecord(dirName);
  await updateJson(files.clusters, EMPTY, (data) => {
    data.items = data.items || [];
    data.items.push(record);
    return data;
  });
  return record;
}

export async function scanExisting() {
  const paths = getPaths();
  try {
    const entries = await fsp.readdir(paths.clusterRoot, { withFileTypes: true });
    const imported = new Set((await allClusters()).map((c) => c.id));
    const out = [];
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      if (!(await pathExists(path.join(paths.clusterRoot, e.name, 'Master')))) continue;
      out.push({ dir: e.name, imported: imported.has(e.name) });
    }
    return out;
  } catch {
    return [];
  }
}

export async function updateCluster(id, patch) {
  const item = await getCluster(id);
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, id);
  if (patch.name !== undefined || patch.note !== undefined) {
    await updateJson(files.clusters, EMPTY, (data) => {
      const idx = (data.items || []).findIndex((c) => c.id === id);
      if (idx >= 0) {
        if (patch.name !== undefined) data.items[idx].name = patch.name;
        if (patch.note !== undefined) data.items[idx].note = patch.note;
      }
      return data;
    });
  }
  if (patch.ports) {
    await configSvc.writePorts(clusterDir, patch.ports);
  }
  if (patch.config) {
    await configSvc.writeClusterConfig(clusterDir, patch.config);
  }
  return refreshCluster(id);
}

export async function activateCluster(id) {
  const item = await getCluster(id);
  if (await processSvc.anyRunning()) {
    const running = await processSvc.runningCluster();
    if (running && running !== id) {
      throw new HttpError(409, 'CLUSTER_RUNNING', `请先停止存档 ${running}`, { runningCluster: running });
    }
  }
  const paths = getPaths();
  const ports = await configSvc.readPorts(path.join(paths.clusterRoot, id));
  await updateJson(files.clusters, EMPTY, (data) => {
    data.items = (data.items || []).map((c) => ({ ...c, enabled: c.id === id }));
    data.activeId = id;
    return data;
  });
  return { ...item, enabled: true, ports };
}

export async function deactivateCluster(id) {
  if (await processSvc.isRunning(id)) {
    throw new HttpError(409, 'CLUSTER_RUNNING', '请先停止该存档');
  }
  await updateJson(files.clusters, EMPTY, (data) => {
    data.items = (data.items || []).map((c) => (c.id === id ? { ...c, enabled: false } : c));
    if (data.activeId === id) data.activeId = null;
    return data;
  });
  resetCluster(id);
  return true;
}

export async function removeCluster(id, { backup = false } = {}) {
  const item = await getCluster(id);
  if (await processSvc.isRunning(id)) {
    throw new HttpError(409, 'CLUSTER_RUNNING', '请先停止该存档');
  }
  const paths = getPaths();
  const clusterDir = assertInside(paths.clusterRoot, path.join(paths.clusterRoot, id));
  let backupRecord = null;
  if (backup) {
    backupRecord = await backupSvc.createBackup(id, 'pre-delete', { note: '删除前备份' });
  }
  await fsp.rm(clusterDir, { recursive: true, force: true });
  await updateJson(files.clusters, EMPTY, (data) => {
    data.items = (data.items || []).filter((c) => c.id !== id);
    if (data.activeId === id) data.activeId = null;
    return data;
  });
  await updateJson(files.admins, {}, (data) => {
    delete data[id];
    return data;
  });
  return { removed: true, backup: backupRecord, name: item.name };
}

export async function saveAdminAliases(clusterId, list) {
  await updateJson(files.admins, {}, (data) => {
    data[clusterId] = list;
    return data;
  });
}

export async function getAdminAliases(clusterId) {
  const data = await readJson(files.admins, {});
  return data[clusterId] || [];
}
