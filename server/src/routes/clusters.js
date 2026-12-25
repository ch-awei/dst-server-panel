import { Router } from 'express';
import multer from 'multer';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, getPaths } from '../config.js';
import { HttpError, maskToken } from '../lib/paths.js';
import { audit } from '../lib/audit.js';
import * as store from '../services/clusterStore.js';
import * as configSvc from '../services/clusterConfig.js';
import * as processSvc from '../services/process.js';
import * as saveSvc from '../services/save.js';
import { getPlayerState } from '../services/playerState.js';
import { findPortConflicts } from '../services/ports.js';

const router = Router();

const tmpDir = path.join(DATA_DIR, 'tmp');
await fsp.mkdir(tmpDir, { recursive: true });

const upload = multer({
  dest: tmpDir,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/\.(zip)$/i.test(file.originalname)) {
      return cb(new HttpError(400, 'INVALID_FILE', '仅支持 .zip 存档包'));
    }
    cb(null, true);
  },
});

async function ensureStopped(id) {
  if (await processSvc.isRunning(id)) {
    throw new HttpError(409, 'CLUSTER_NOT_STOPPED', `存档 ${id} 正在运行，请先停止后再修改`);
  }
}

router.get('/', async (req, res, next) => {
  try {
    const items = await store.allClusters();
    const activeId = await store.activeClusterId();
    const out = [];
    for (const item of items) {
      const status = await processSvc.clusterStatus(item.id);
      const player = getPlayerState(item.id);
      out.push({
        ...item,
        active: item.id === activeId,
        running: status.running,
        shardsStatus: status.shards,
        online: status.running ? player.online : 0,
      });
    }
    res.json({ code: 0, data: { activeId, items: out } });
  } catch (err) {
    next(err);
  }
});

router.get('/scan', async (req, res, next) => {
  try {
    res.json({ code: 0, data: await store.scanExisting() });
  } catch (err) {
    next(err);
  }
});

router.post('/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new HttpError(400, 'NO_FILE', '请选择存档压缩包');
    const desired = req.body?.name ? String(req.body.name) : undefined;
    const record = await store.createFromZip(req.file.path, desired);
    await audit(req, 'cluster.upload', `${record.id} (${req.file.originalname})`);
    res.json({ code: 0, data: record });
  } catch (err) {
    next(err);
  } finally {
    if (req.file?.path) await fsp.rm(req.file.path, { force: true }).catch(() => {});
  }
});

router.post('/import', async (req, res, next) => {
  try {
    const dir = String(req.body?.dir || '');
    const record = await store.importExisting(dir);
    await audit(req, 'cluster.import', dir);
    res.json({ code: 0, data: record });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const paths = getPaths();
    const clusterDir = path.join(paths.clusterRoot, item.id);
    const cfg = await configSvc.readClusterConfig(clusterDir);
    const status = await processSvc.clusterStatus(item.id);
    const aliases = await store.getAdminAliases(item.id);
    const aliasMap = Object.fromEntries(aliases.map((a) => [a.kuid, a.alias]));
    res.json({
      code: 0,
      data: {
        ...item,
        config: {
          ...cfg,
          token: cfg.token,
          tokenMasked: maskToken(cfg.token),
        },
        admins: cfg.admins.map((kuid) => ({ kuid, alias: aliasMap[kuid] || '' })),
        running: status.running,
        shardsStatus: status.shards,
        active: (await store.activeClusterId()) === item.id,
        save: await saveSvc.saveInfo(item.id),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const { name, note } = req.body || {};
    const item = await store.updateCluster(req.params.id, { name, note });
    await audit(req, 'cluster.update', req.params.id);
    res.json({ code: 0, data: item });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/config', async (req, res, next) => {
  try {
    await ensureStopped(req.params.id);
    const { config, ports } = req.body || {};
    const item = await store.updateCluster(req.params.id, {
      config: config || undefined,
      ports: ports || undefined,
    });
    await audit(req, 'cluster.config', req.params.id);
    res.json({ code: 0, data: item });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/activate', async (req, res, next) => {
  try {
    const item = await store.activateCluster(req.params.id);
    await audit(req, 'cluster.activate', req.params.id);
    res.json({ code: 0, data: item });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/deactivate', async (req, res, next) => {
  try {
    await store.deactivateCluster(req.params.id);
    await audit(req, 'cluster.deactivate', req.params.id);
    res.json({ code: 0, data: true });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const backup = String(req.query.backup) === 'true';
    const result = await store.removeCluster(req.params.id, { backup });
    await audit(req, 'cluster.delete', `${req.params.id} backup=${backup}`);
    res.json({ code: 0, data: result });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/admins', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const clusterDir = path.join(getPaths().clusterRoot, item.id);
    const kuids = await configSvc.readAdmins(clusterDir);
    const aliases = await store.getAdminAliases(item.id);
    const aliasMap = Object.fromEntries(aliases.map((a) => [a.kuid, a.alias]));
    res.json({
      code: 0,
      data: kuids.map((kuid) => ({ kuid, alias: aliasMap[kuid] || '' })),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/admins', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const kuid = configSvc.validateKUid(req.body?.kuid);
    const alias = String(req.body?.alias || '').slice(0, 32);
    const clusterDir = path.join(getPaths().clusterRoot, item.id);
    const kuids = await configSvc.readAdmins(clusterDir);
    if (!kuids.includes(kuid)) await configSvc.writeAdmins(clusterDir, [...kuids, kuid]);
    const aliases = await store.getAdminAliases(item.id);
    const next = aliases.filter((a) => a.kuid !== kuid).concat({ kuid, alias });
    await store.saveAdminAliases(item.id, next);
    await audit(req, 'cluster.admins.add', `${item.id} ${kuid}`);
    res.json({ code: 0, data: { kuid, alias } });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/admins/:kuid', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const clusterDir = path.join(getPaths().clusterRoot, item.id);
    const kuids = await configSvc.readAdmins(clusterDir);
    await configSvc.writeAdmins(clusterDir, kuids.filter((k) => k !== req.params.kuid));
    const aliases = await store.getAdminAliases(item.id);
    await store.saveAdminAliases(item.id, aliases.filter((a) => a.kuid !== req.params.kuid));
    await audit(req, 'cluster.admins.remove', `${item.id} ${req.params.kuid}`);
    res.json({ code: 0, data: true });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/save/info', async (req, res, next) => {
  try {
    res.json({ code: 0, data: await saveSvc.saveInfo(req.params.id) });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/save/download', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const fileName = `${item.id}_${new Date().toISOString().slice(0, 10)}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    const stream = saveSvc.downloadStream(item.id);
    stream.on('error', next);
    stream.pipe(res);
    await audit(req, 'cluster.download', item.id);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/save/upload', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new HttpError(400, 'NO_FILE', '请选择存档压缩包');
    await ensureStopped(req.params.id);
    const item = await saveSvc.replaceFromZip(req.params.id, req.file.path);
    await audit(req, 'cluster.save.upload', req.params.id);
    res.json({ code: 0, data: item });
  } catch (err) {
    next(err);
  } finally {
    if (req.file?.path) await fsp.rm(req.file.path, { force: true }).catch(() => {});
  }
});

router.get('/:id/port-check', async (req, res, next) => {
  try {
    const item = await store.getCluster(req.params.id);
    const conflicts = await findPortConflicts([item.ports.master, item.ports.caves, item.ports.shard]);
    res.json({ code: 0, data: { conflicts } });
  } catch (err) {
    next(err);
  }
});

export default router;
