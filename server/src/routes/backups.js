import { Router } from 'express';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { getPaths, getSettings, saveSettings, files } from '../config.js';
import { readJson } from '../db/jsonStore.js';
import { HttpError } from '../lib/paths.js';
import { audit } from '../lib/audit.js';
import * as backupSvc from '../services/backup.js';
import * as processSvc from '../services/process.js';

const router = Router();

router.get('/', async (req, res, next) => {
  try {
    const list = await backupSvc.listBackups(req.query.clusterId);
    const data = await readJson(files.backups, { pauseGroups: {}, items: [] });
    res.json({ code: 0, data: { items: list, pauseGroups: data.pauseGroups || {} } });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const clusterId = String(req.body?.clusterId || '');
    if (!clusterId) throw new HttpError(400, 'CLUSTER_REQUIRED', '缺少存档 ID');
    const note = String(req.body?.note || '手动备份').slice(0, 100);
    if (await processSvc.isRunning(clusterId)) {
      await processSvc.sendCommand(clusterId, 'Master', 'c_save()').catch(() => {});
      await new Promise((r) => setTimeout(r, 2000));
    }
    const record = await backupSvc.createBackup(clusterId, 'manual', { note });
    await audit(req, 'backup.create', `${clusterId} ${record.id}`);
    res.json({ code: 0, data: record });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/restore', async (req, res, next) => {
  try {
    const result = await backupSvc.restoreBackup(req.params.id);
    await audit(req, 'backup.restore', `${result.clusterId} ${req.params.id}`);
    res.json({ code: 0, data: result });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', async (req, res, next) => {
  try {
    const items = await backupSvc.listBackups();
    const item = items.find((i) => i.id === req.params.id);
    if (!item) throw new HttpError(404, 'BACKUP_NOT_FOUND', '备份不存在');
    const file = path.join(getPaths().backupDir, item.file);
    await fsp.access(file);
    res.download(file, path.basename(item.file));
    await audit(req, 'backup.download', item.id);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await backupSvc.deleteBackup(req.params.id);
    await audit(req, 'backup.delete', req.params.id);
    res.json({ code: 0, data: true });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', async (req, res, next) => {
  try {
    const patch = req.body || {};
    const backup = { ...getSettings().backup };
    for (const key of ['pauseTrigger', 'pauseWindowMinutes', 'saveBeforeBackup', 'keepCount', 'keepDays']) {
      if (patch[key] !== undefined) backup[key] = patch[key];
    }
    if (patch.cronFallback) backup.cronFallback = { ...backup.cronFallback, ...patch.cronFallback };
    await saveSettings({ backup });
    await audit(req, 'backup.settings', JSON.stringify(backup));
    res.json({ code: 0, data: backup });
  } catch (err) {
    next(err);
  }
});

export default router;
