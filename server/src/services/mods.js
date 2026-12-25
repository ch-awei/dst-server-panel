import fsp from 'node:fs/promises';
import path from 'node:path';
import { getPaths, files } from '../config.js';
import { pathExists } from '../db/jsonStore.js';
import { HttpError } from '../lib/paths.js';
import { tryParseLuaTable, serializeLuaTable, tryParseModinfo } from '../lib/lua.js';
import { rebuildSetupLua } from './setupLua.js';
import { getModDetails, readLocalModinfo } from './steamApi.js';
import { runTask } from '../lib/tasks.js';
import { updateServerMods } from './installer.js';
import * as processSvc from './process.js';
import { readClusterConfig } from './clusterConfig.js';
import { allClusters } from './clusterStore.js';

const SHARDS = ['Master', 'Caves'];

async function overridesPath(clusterDir, shard) {
  return path.join(clusterDir, shard, 'modoverrides.lua');
}

async function readOverrides(clusterDir, shard) {
  const file = await overridesPath(clusterDir, shard);
  try {
    const src = await fsp.readFile(file, 'utf8');
    const parsed = tryParseLuaTable(src);
    if (!parsed.ok) {
      throw new HttpError(500, 'OVERRIDES_PARSE_FAILED', `${shard}/modoverrides.lua 解析失败：${parsed.error}`);
    }
    return { data: parsed.data, exists: true };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return { data: {}, exists: false };
  }
}

async function writeOverrides(clusterDir, shard, data) {
  const file = await overridesPath(clusterDir, shard);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  if (await pathExists(file)) await fsp.copyFile(file, `${file}.bak`);
  await fsp.writeFile(file, serializeLuaTable(data), 'utf8');
}

function findKey(overrides, id) {
  return Object.keys(overrides).find((k) => new RegExp(`^(workshop-)?${id}$`).test(k));
}

function idsFrom(overrides) {
  return Object.keys(overrides)
    .map((k) => (k.match(/^(?:workshop-)?(\d+)$/) || [])[1])
    .filter(Boolean);
}

function normalizeChoices(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((o) => ({
    label: o?.description ?? String(o?.data ?? ''),
    value: o?.data ?? null,
  }));
}

function normalizeSchema(options) {
  if (!Array.isArray(options)) return [];
  return options
    .filter((o) => o && o.name)
    .map((o) => {
      const choices = normalizeChoices(o.options);
      let type = typeof o.default;
      if (choices.length) type = typeof choices[0].value;
      if (type === 'boolean') type = 'boolean';
      else if (type === 'number') type = 'number';
      else type = 'string';
      return {
        name: o.name,
        label: o.label || o.name,
        hover: o.hover || '',
        default: o.default,
        type,
        choices,
      };
    });
}

export async function listMods(clusterId) {
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const cfg = await readClusterConfig(clusterDir);
  const shards = cfg.shards.length ? cfg.shards : ['Master'];

  const overrides = {};
  for (const shard of shards) overrides[shard] = (await readOverrides(clusterDir, shard)).data;

  const installedIds = [];
  try {
    for (const e of await fsp.readdir(paths.modsDir, { withFileTypes: true })) {
      const m = e.name.match(/^workshop-(\d+)$/);
      if (e.isDirectory() && m) installedIds.push(m[1]);
    }
  } catch {
    /* mods 目录不存在 */
  }

  const ids = new Set(installedIds);
  for (const shard of shards) for (const id of idsFrom(overrides[shard])) ids.add(id);

  const details = await getModDetails([...ids]);
  const clusters = await allClusters();
  const usage = new Map();
  for (const c of clusters) {
    const cdir = path.join(paths.clusterRoot, c.id);
    for (const shard of c.shards || ['Master']) {
      try {
        const o = await readOverrides(cdir, shard);
        for (const id of idsFrom(o.data)) {
          if (!usage.has(id)) usage.set(id, new Set());
          usage.get(id).add(c.id);
        }
      } catch {
        /* 忽略解析失败的其他存档 */
      }
    }
  }

  const out = [];
  for (const id of ids) {
    const dir = path.join(paths.modsDir, `workshop-${id}`);
    const installed = await pathExists(dir);
    let local = {};
    if (installed) {
      const src = await readLocalModinfo(paths.modsDir, id);
      if (src) {
        const parsed = tryParseModinfo(src);
        if (parsed.ok) local = parsed.data;
      }
    }
    const enabled = {};
    const config = {};
    for (const shard of shards) {
      const key = findKey(overrides[shard], id);
      const entry = key ? overrides[shard][key] : null;
      enabled[shard] = Boolean(entry?.enabled);
      config[shard] = entry?.configuration_options || {};
    }
    const meta = details[id] || {};
    out.push({
      id,
      dir: `workshop-${id}`,
      installed,
      title: local.name || meta.title || `MOD ${id}`,
      description: local.description || meta.description || '',
      author: local.author || '',
      version: local.version || '',
      preview: meta.preview || '',
      timeUpdated: meta.timeUpdated || null,
      enabled,
      config,
      schema: normalizeSchema(local.configuration_options),
      usedBy: [...(usage.get(id) || [])],
      anyEnabled: Object.values(enabled).some(Boolean),
    });
  }
  out.sort((a, b) => Number(b.anyEnabled) - Number(a.anyEnabled) || a.title.localeCompare(b.title));
  return out;
}

async function assertStopped(clusterId) {
  if (await processSvc.isRunning(clusterId)) {
    throw new HttpError(409, 'CLUSTER_NOT_STOPPED', '存档正在运行，请先停止后再修改 MOD');
  }
}

export async function setMod(clusterId, id, patch) {
  await assertStopped(clusterId);
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const cfg = await readClusterConfig(clusterDir);
  const targets = patch.shards && patch.shards.length ? patch.shards : cfg.shards;

  for (const shard of targets) {
    const current = await readOverrides(clusterDir, shard);
    const key = findKey(current.data, id) || `workshop-${id}`;
    const entry = { ...(current.data[key] || {}) };
    if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
    if (patch.configuration_options) {
      entry.configuration_options = {
        ...(entry.configuration_options || {}),
        ...patch.configuration_options,
      };
    }
    current.data[key] = entry;
    await writeOverrides(clusterDir, shard, current.data);
  }
  await rebuildSetupLua(clusterDir, paths.setupLua);
  return listMods(clusterId);
}

export async function addMod(clusterId, id, opts = {}) {
  if (!/^\d+$/.test(String(id))) throw new HttpError(400, 'INVALID_MOD_ID', 'MOD ID 必须是纯数字');
  await assertStopped(clusterId);
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const cfg = await readClusterConfig(clusterDir);

  for (const shard of cfg.shards) {
    const current = await readOverrides(clusterDir, shard);
    const key = findKey(current.data, id) || `workshop-${id}`;
    current.data[key] = { ...(current.data[key] || {}), enabled: true };
    await writeOverrides(clusterDir, shard, current.data);
  }
  await rebuildSetupLua(clusterDir, paths.setupLua);

  const task = runTask('mods', `安装 MOD ${id}`, async (t) => {
    await updateServerMods(t, clusterDir);
  });
  return { task, mods: await listMods(clusterId) };
}

export async function removeMod(clusterId, id, { deleteFiles = false } = {}) {
  await assertStopped(clusterId);
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const cfg = await readClusterConfig(clusterDir);
  const usage = (await allClusters()).filter((c) => c.id !== clusterId && (c.shards || []).includes('Master'));

  for (const shard of cfg.shards) {
    const current = await readOverrides(clusterDir, shard);
    const key = findKey(current.data, id);
    if (key) delete current.data[key];
    await writeOverrides(clusterDir, shard, current.data);
  }
  await rebuildSetupLua(clusterDir, paths.setupLua);

  if (deleteFiles) {
    for (const c of usage) {
      const cdir = path.join(paths.clusterRoot, c.id);
      for (const shard of c.shards || []) {
        const o = await readOverrides(cdir, shard).catch(() => ({ data: {} }));
        if (idsFrom(o.data).includes(String(id))) {
          throw new HttpError(409, 'MOD_IN_USE', `MOD 仍被存档 ${c.id} 引用，未删除文件`);
        }
      }
    }
    await fsp.rm(path.join(paths.modsDir, `workshop-${id}`), { recursive: true, force: true });
  }
  return listMods(clusterId);
}

export async function updateMods(clusterId) {
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const task = runTask('mods', '更新所有 MOD', async (t) => {
    await rebuildSetupLua(clusterDir, paths.setupLua);
    await updateServerMods(t, clusterDir);
  });
  return { task };
}
