import { Router } from 'express';
import { getSettings, saveSettings, IS_MOCK, getPaths } from '../config.js';
import { envCheck } from '../services/envCheck.js';
import { installOrUpdateDst } from '../services/installer.js';
import { runTask, listTasks, getTask } from '../lib/tasks.js';
import { readAudit, audit } from '../lib/audit.js';
import { HttpError } from '../lib/paths.js';
import * as processSvc from '../services/process.js';
import { checkForUpdates, applyUpdate, isUpdating } from '../services/updater.js';

const router = Router();

router.get('/check', async (req, res, next) => {
  try {
    res.json({ code: 0, data: await envCheck() });
  } catch (err) {
    next(err);
  }
});

router.post('/install-dst', async (req, res, next) => {
  try {
    if (await processSvc.anyRunning()) {
      throw new HttpError(409, 'CLUSTER_RUNNING', '请先停止正在运行的存档');
    }
    const task = runTask('install', '安装 / 更新 DST 服务端', async (t) => {
      await installOrUpdateDst(t);
    });
    await audit(req, 'system.install_dst');
    res.json({ code: 0, data: task });
  } catch (err) {
    next(err);
  }
});

router.get('/update/check', async (req, res, next) => {
  try {
    res.json({ code: 0, data: await checkForUpdates() });
  } catch (err) {
    next(err);
  }
});

router.post('/update', async (req, res, next) => {
  try {
    if (isUpdating()) {
      throw new HttpError(409, 'UPDATE_IN_PROGRESS', '更新正在进行中，请稍候');
    }
    const task = runTask('update', '更新面板程序', async (t) => {
      await applyUpdate(t);
    });
    await audit(req, 'system.update', '检查并应用面板更新');
    res.json({ code: 0, data: task });
  } catch (err) {
    next(err);
  }
});

router.get('/tasks', (req, res) => {
  res.json({ code: 0, data: listTasks() });
});

router.get('/tasks/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const send = () => res.write(`data: ${JSON.stringify(listTasks())}\n\n`);
  send();
  const timer = setInterval(send, 800);
  req.on('close', () => clearInterval(timer));
});

router.get('/tasks/:id', (req, res, next) => {
  const task = getTask(req.params.id);
  if (!task) return next(new HttpError(404, 'TASK_NOT_FOUND', '任务不存在'));
  res.json({ code: 0, data: task });
});

router.get('/settings', (req, res) => {
  const s = getSettings();
  res.json({
    code: 0,
    data: {
      paths: s.paths,
      resolvedPaths: getPaths(),
      backup: s.backup,
      autoStart: s.autoStart,
      mode: IS_MOCK ? 'mock' : 'linux',
      username: s.auth?.username || '',
      version: '2.2.0',
    },
  });
});

router.put('/settings', async (req, res, next) => {
  try {
    if (await processSvc.anyRunning()) {
      throw new HttpError(409, 'CLUSTER_RUNNING', '请先停止正在运行的存档再修改全局设置');
    }
    const { backup, paths, autoStart } = req.body || {};
    const patch = {};
    if (backup) patch.backup = { ...getSettings().backup, ...backup };
    if (paths) patch.paths = { ...getSettings().paths, ...paths };
    if (autoStart !== undefined) patch.autoStart = Boolean(autoStart);
    await saveSettings(patch);
    await audit(req, 'settings.update', JSON.stringify(Object.keys(patch)));
    res.json({ code: 0, data: true });
  } catch (err) {
    next(err);
  }
});

router.get('/audit', async (req, res, next) => {
  try {
    const limit = Math.min(500, Number(req.query.limit) || 100);
    res.json({ code: 0, data: await readAudit(limit) });
  } catch (err) {
    next(err);
  }
});

export default router;
