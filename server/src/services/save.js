import fsp from 'node:fs/promises';
import path from 'node:path';
import { getPaths } from '../config.js';
import { HttpError } from '../lib/paths.js';
import { createZipStream, extractZip } from '../lib/archive.js';
import { dirSize } from '../db/jsonStore.js';
import { validateClusterDir, refreshCluster } from './clusterStore.js';
import * as processSvc from './process.js';
import * as backupSvc from './backup.js';

const SHARDS = ['Master', 'Caves'];

async function latestSaveInfo(shardDir) {
  const sessionRoot = path.join(shardDir, 'save', 'session');
  let sessions = [];
  try {
    sessions = await fsp.readdir(sessionRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  const dirs = [];
  for (const s of sessions) {
    if (!s.isDirectory()) continue;
    const full = path.join(sessionRoot, s.name);
    const stat = await fsp.stat(full);
    dirs.push({ name: s.name, full, mtime: stat.mtimeMs });
  }
  dirs.sort((a, b) => b.mtime - a.mtime);
  const latestSession = dirs[0];
  if (!latestSession) return null;

  const files = await fsp.readdir(latestSession.full);
  const saves = [];
  for (const f of files) {
    if (!/^\d+$/.test(f)) continue;
    const stat = await fsp.stat(path.join(latestSession.full, f));
    saves.push({ name: f, size: stat.size, mtime: stat.mtimeMs });
  }
  saves.sort((a, b) => Number(b.name) - Number(a.name));
  const latest = saves[0];
  let day = null;
  if (latest) {
    try {
      const meta = await fsp.readFile(path.join(latestSession.full, `${latest.name}.meta`), 'utf8');
      const m = meta.match(/cycles[=:]\s*(\d+)/);
      if (m) day = Number(m[1]);
    } catch {
      /* ignore */
    }
  }
  return {
    session: latestSession.name,
    snapshot: latest?.name || null,
    snapshotSize: latest?.size || 0,
    lastModified: latest ? new Date(latest.mtime).toISOString() : null,
    day,
  };
}

export async function saveInfo(clusterId) {
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const shards = [];
  for (const shard of SHARDS) {
    const dir = path.join(clusterDir, shard);
    try {
      await fsp.access(dir);
    } catch {
      continue;
    }
    const info = await latestSaveInfo(dir);
    shards.push({
      name: shard,
      ...(info || { session: null, snapshot: null, snapshotSize: 0, lastModified: null, day: null }),
    });
  }
  return {
    clusterId,
    totalSize: await dirSize(clusterDir),
    shards,
    day: shards.find((s) => s.day)?.day ?? null,
    lastModified:
      shards
        .map((s) => s.lastModified)
        .filter(Boolean)
        .sort()
        .pop() || null,
  };
}

export async function replaceFromZip(clusterId, zipPath) {
  if (await processSvc.isRunning(clusterId)) {
    throw new HttpError(409, 'CLUSTER_NOT_STOPPED', '请先停止存档后再上传覆盖');
  }
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  const tmp = path.join(paths.clusterRoot, `.upload-${Date.now()}`);
  await fsp.mkdir(tmp, { recursive: true });
  try {
    await extractZip(zipPath, tmp);
    const entries = await fsp.readdir(tmp, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    let source = tmp;
    if (dirs.length === 1 && !(await fsp.access(path.join(tmp, 'Master')).then(() => true, () => false))) {
      source = path.join(tmp, dirs[0].name);
    }
    await validateClusterDir(source);
    await backupSvc.createBackup(clusterId, 'pre-restore', { note: '上传覆盖前自动备份' });
    await fsp.rm(clusterDir, { recursive: true, force: true });
    await fsp.rename(source, clusterDir);
    return refreshCluster(clusterId);
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

export function downloadStream(clusterId) {
  const paths = getPaths();
  const clusterDir = path.join(paths.clusterRoot, clusterId);
  return createZipStream(clusterDir);
}
