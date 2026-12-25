import { Router } from 'express';
import path from 'node:path';
import { getPaths, files } from '../config.js';
import { HttpError } from '../lib/paths.js';
import { audit } from '../lib/audit.js';
import * as store from '../services/clusterStore.js';
import * as processSvc from '../services/process.js';
import * as saveSvc from '../services/save.js';
import { getLog, logBus } from '../services/logTailer.js';
import { getPlayerState, markStarted, resetCluster } from '../services/playerState.js';
import { findPortConflicts } from '../services/ports.js';
import { updateJson } from '../db/jsonStore.js';

const router = Router();
const dayCache = new Map();

async function activeCluster() {
  const id = await store.activeClusterId();
  if (!id) throw new HttpError(409, 'NO_ACTIVE_CLUSTER', '请先在存档管理中启用一个存档');
  return store.getCluster(id);
}

async function statusPayload(cluster) {
  const status = await processSvc.clusterStatus(cluster.id);
  const player = getPlayerState(cluster.id);
  let day = dayCache.get(cluster.id);
  if (!day || Date.now() - day.at > 15000) {
    try {
      const info = await saveSvc.saveInfo(cluster.id);
      day = { at: Date.now(), value: info.day, size: info.totalSize };
      dayCache.set(cluster.id, day);
    } catch {
      day = { at: Date.now(), value: null, size: cluster.sizeBytes };
    }
  }
  return {
    cluster: { id: cluster.id, name: cluster.name, ports: cluster.ports, shards: cluster.shards },
    running: status.running,
    startedAt: status.startedAt,
    shards: status.shards,
    online: status.running ? player.online : 0,
    players: status.running ? player.players : [],
    paused: status.running ? player.paused : false,
    day: day.value,
    saveSize: day.size,
  };
}

router.get('/status', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    res.json({ code: 0, data: await statusPayload(cluster) });
  } catch (err) {
    if (err.code === 'NO_ACTIVE_CLUSTER') {
      return res.json({ code: 0, data: { cluster: null, running: false, online: 0 } });
    }
    next(err);
  }
});

router.post('/start', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    if (await processSvc.isRunning(cluster.id)) {
      throw new HttpError(409, 'ALREADY_RUNNING', '该存档已在运行');
    }
    const running = await processSvc.runningCluster();
    if (running && running !== cluster.id) {
      throw new HttpError(409, 'CLUSTER_RUNNING', `请先停止存档 ${running}`, { runningCluster: running });
    }
    const conflicts = await findPortConflicts([
      cluster.ports.master,
      cluster.ports.caves,
      cluster.ports.shard,
    ]);
    if (conflicts.length) {
      throw new HttpError(409, 'PORT_IN_USE', `端口 ${conflicts.join(', ')} 已被占用`, { ports: conflicts });
    }
    if (!cluster.ports.master) {
      throw new HttpError(409, 'PORT_MISSING', '地面端口未设置，请先停止后填写端口');
    }

    markStarted(cluster.id);
    await processSvc.startCluster(cluster.id, path.join(getPaths().clusterRoot, cluster.id));
    await updateJson(files.clusters, { activeId: null, items: [] }, (data) => {
      const idx = (data.items || []).findIndex((c) => c.id === cluster.id);
      if (idx >= 0) data.items[idx].lastStartedAt = new Date().toISOString();
      return data;
    });
    await audit(req, 'server.start', cluster.id);
    res.json({ code: 0, data: await statusPayload(cluster) });
  } catch (err) {
    next(err);
  }
});

router.post('/stop', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    if (!(await processSvc.isRunning(cluster.id))) {
      throw new HttpError(409, 'NOT_RUNNING', '该存档未在运行');
    }
    const result = await processSvc.stopCluster(cluster.id);
    resetCluster(cluster.id);
    await audit(req, 'server.stop', `${cluster.id} forced=${result.forced}`);
    res.json({ code: 0, data: { stopped: true, forced: result.forced } });
  } catch (err) {
    next(err);
  }
});

router.post('/restart', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    await processSvc.stopCluster(cluster.id).catch(() => {});
    resetCluster(cluster.id);
    await new Promise((r) => setTimeout(r, 1500));
    markStarted(cluster.id);
    await processSvc.startCluster(cluster.id, path.join(getPaths().clusterRoot, cluster.id));
    await audit(req, 'server.restart', cluster.id);
    res.json({ code: 0, data: await statusPayload(cluster) });
  } catch (err) {
    next(err);
  }
});

router.post('/command', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    if (!(await processSvc.isRunning(cluster.id))) {
      throw new HttpError(409, 'NOT_RUNNING', '存档未运行');
    }
    const shard = req.body?.shard === 'Caves' ? 'Caves' : 'Master';
    const command = String(req.body?.command || '').trim();
    if (!command || command.length > 200) throw new HttpError(400, 'INVALID_COMMAND', '命令为空或过长');
    if (/[\r\n]/.test(command)) throw new HttpError(400, 'INVALID_COMMAND', '命令不能包含换行');
    if (/c_regenerateworld/i.test(command)) {
      throw new HttpError(403, 'COMMAND_BLOCKED', '面板不提供重生成世界命令');
    }
    if (shard === 'Caves' && !(await processSvc.shardRunning(cluster.id, 'Caves'))) {
      throw new HttpError(409, 'SHARD_NOT_RUNNING', '洞穴分片未运行');
    }
    await processSvc.sendCommand(cluster.id, shard, command);
    await audit(req, 'server.command', `${shard}: ${command}`);
    res.json({ code: 0, data: { sent: true, shard, command } });
  } catch (err) {
    next(err);
  }
});

router.get('/logs', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    const shard = req.query.shard === 'Caves' ? 'Caves' : 'Master';
    const lines = Math.min(1000, Number(req.query.lines) || 300);
    res.json({ code: 0, data: await getLog(cluster.id, shard, lines) });
  } catch (err) {
    next(err);
  }
});

router.get('/logs/stream', async (req, res, next) => {
  try {
    const cluster = await activeCluster();
    const shard = req.query.shard === 'Caves' ? 'Caves' : 'Master';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 3000\n\n`);
    const onLine = (payload) => {
      if (payload.clusterId !== cluster.id || payload.shard !== shard) return;
      res.write(`data: ${JSON.stringify({ line: payload.line })}\n\n`);
    };
    logBus.on('line', onLine);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      logBus.off('line', onLine);
      clearInterval(heartbeat);
    });
  } catch (err) {
    next(err);
  }
});

export default router;
