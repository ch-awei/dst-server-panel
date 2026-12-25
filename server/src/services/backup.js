import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import tar from 'tar-stream';
import { getSettings, getPaths, files } from '../config.js';
import { readJson, writeJson, updateJson } from '../db/jsonStore.js';
import { HttpError } from '../lib/paths.js';
import { playerEvents } from './playerState.js';
import * as processSvc from './process.js';

const SHARDS = ['Master', 'Caves'];
const EXCLUDE = [/server_log\.txt$/, /server_chat_log\.txt$/, /\.log$/, /[\\/]backup[\\/]/];

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function walk(dir, base = dir, out = []) {
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (EXCLUDE.some((re) => re.test(full))) continue;
    if (e.isDirectory()) {
      out.push({ type: 'dir', name: rel });
      await walk(full, base, out);
    } else if (e.isFile()) {
      out.push({ type: 'file', name: rel, full });
    }
  }
  return out;
}

export async function createBackup(clusterId, trigger = 'manual', opts = {}) {
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  try {
    await fsp.access(clusterDir);
  } catch {
    throw new HttpError(404, 'CLUSTER_NOT_FOUND', '存档目录不存在');
  }

  const dir = path.join(paths.backupDir, clusterId);
  await fsp.mkdir(dir, { recursive: true });
  const prefix = trigger === 'sim-paused' ? 'pause' : trigger;
  const fileName = `${prefix}_${stamp()}.tar.gz`;
  const relFile = path.join(clusterId, fileName);
  const absFile = path.join(dir, fileName);

  const pack = tar.pack();
  const gzip = zlib.createGzip({ level: 6 });
  const out = fs.createWriteStream(absFile);
  const done = pipeline(pack, gzip, out);

  const entries = await walk(clusterDir);
  for (const item of entries) {
    if (item.type === 'dir') {
      pack.entry({ name: item.name, type: 'directory' });
    } else {
      const stat = await fsp.stat(item.full);
      const entry = pack.entry({ name: item.name, size: stat.size, mode: stat.mode });
      await pipeline(fs.createReadStream(item.full), entry);
    }
  }
  pack.finalize();
  await done;

  const stat = await fsp.stat(absFile);
  const record = {
    id: `bk_${stamp()}_${Math.random().toString(36).slice(2, 6)}`,
    clusterId,
    file: relFile,
    size: stat.size,
    trigger,
    windowStart: opts.windowStart || null,
    note: opts.note || '',
    createdAt: new Date().toISOString(),
  };
  await updateJson(files.backups, { pauseGroups: {}, items: [] }, (data) => {
    data.items = data.items || [];
    data.items.unshift(record);
    return data;
  });
  await applyRetention(clusterId);
  return record;
}

export async function applyRetention(clusterId) {
  const settings = getSettings();
  const keepCount = Math.max(1, Number(settings.backup.keepCount) || 30);
  const keepDays = Number(settings.backup.keepDays) || 0;
  const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
  const mine = (data.items || [])
    .filter((i) => i.clusterId === clusterId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cutoff = keepDays ? Date.now() - keepDays * 86400_000 : 0;
  const removeIds = new Set();
  mine.forEach((item, idx) => {
    if (idx === 0) return;
    const tooMany = idx >= keepCount;
    const tooOld = cutoff && new Date(item.createdAt).getTime() < cutoff;
    if (tooMany && item.trigger !== 'pre-restore') removeIds.add(item.id);
    else if (tooOld && item.trigger !== 'pre-restore') removeIds.add(item.id);
  });
  if (!removeIds.size) return;
  for (const id of removeIds) {
    const item = data.items.find((i) => i.id === id);
    if (item) await fsp.rm(path.join(getPaths().backupDir, item.file), { force: true }).catch(() => {});
  }
  await updateJson(files.backups, { pauseGroups: {}, items: [] }, (d) => {
    d.items = (d.items || []).filter((i) => !removeIds.has(i.id));
    return d;
  });
}

export async function listBackups(clusterId) {
  const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
  const items = (data.items || []).filter((i) => !clusterId || i.clusterId === clusterId);
  return items.map((i) => ({ ...i, exists: true }));
}

export async function deleteBackup(id) {
  const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
  const item = (data.items || []).find((i) => i.id === id);
  if (!item) throw new HttpError(404, 'BACKUP_NOT_FOUND', '备份不存在');
  await fsp.rm(path.join(getPaths().backupDir, item.file), { force: true }).catch(() => {});
  await writeJson(files.backups, {
    ...data,
    items: (data.items || []).filter((i) => i.id !== id),
  });
  return true;
}

export async function restoreBackup(id) {
  const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
  const item = (data.items || []).find((i) => i.id === id);
  if (!item) throw new HttpError(404, 'BACKUP_NOT_FOUND', '备份不存在');
  if (await processSvc.isRunning(item.clusterId)) {
    throw new HttpError(409, 'CLUSTER_RUNNING', '请先停止存档再还原');
  }

  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, item.clusterId);
  await createBackup(item.clusterId, 'pre-restore', { note: `还原 ${item.id} 前自动备份` });

  for (const shard of SHARDS) {
    await fsp.rm(path.join(clusterDir, shard, 'save'), { recursive: true, force: true });
  }

  const file = path.join(paths.backupDir, item.file);
  await new Promise((resolve, reject) => {
    const extract = tar.extract();
    extract.on('entry', (header, stream, next) => {
      const target = path.resolve(clusterDir, header.name);
      if (!target.startsWith(path.resolve(clusterDir) + path.sep)) {
        stream.resume();
        return next();
      }
      if (header.type === 'directory') {
        fsp.mkdir(target, { recursive: true }).then(next, next);
        return;
      }
      fsp
        .mkdir(path.dirname(target), { recursive: true })
        .then(() => {
          stream
            .pipe(fs.createWriteStream(target))
            .on('finish', () => next())
            .on('error', reject);
        })
        .catch(reject);
    });
    extract.on('finish', resolve);
    extract.on('error', reject);
    fs.createReadStream(file).pipe(zlib.createGunzip()).pipe(extract);
  });

  return { restored: true, clusterId: item.clusterId, backupId: id };
}

/** Sim paused 触发：2 小时窗口内只保留最后一次 */
export async function pauseBackup(clusterId) {
  const settings = getSettings();
  if (!settings.backup.pauseTrigger) return null;
  if (!(await processSvc.isRunning(clusterId))) return null;

  if (settings.backup.saveBeforeBackup) {
    try {
      await processSvc.sendCommand(clusterId, 'Master', 'c_save()');
      await new Promise((r) => setTimeout(r, 2000));
    } catch {
      /* ignore */
    }
  }

  const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
  data.pauseGroups = data.pauseGroups || {};
  const group = data.pauseGroups[clusterId];
  const windowMs = Math.max(1, Number(settings.backup.pauseWindowMinutes) || 120) * 60_000;
  const inWindow = group && Date.now() - new Date(group.anchorAt).getTime() < windowMs;

  if (inWindow && group.backupId) {
    await deleteBackup(group.backupId).catch(() => {});
  }

  const anchorAt = inWindow ? group.anchorAt : new Date().toISOString();
  const record = await createBackup(clusterId, 'sim-paused', {
    windowStart: anchorAt,
    note: '全员退出自动备份',
  });

  await updateJson(files.backups, { pauseGroups: {}, items: [] }, (d) => {
    d.pauseGroups = d.pauseGroups || {};
    d.pauseGroups[clusterId] = { anchorAt, backupId: record.id };
    return d;
  });
  return record;
}

playerEvents.on('allPlayersLeft', ({ clusterId }) => {
  pauseBackup(clusterId).catch((err) => console.error('[backup] pause backup failed:', err.message));
});
