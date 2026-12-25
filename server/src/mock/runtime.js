import fsp from 'node:fs/promises';
import path from 'node:path';
import { getPaths } from '../config.js';

const state = {
  clusterId: null,
  shards: new Set(),
  startedAt: null,
  timers: [],
};

function logFile(clusterId, shard) {
  return path.join(getPaths().clusterRoot, clusterId, shard, 'server_log.txt');
}

async function append(clusterId, shard, line) {
  const stamp = new Date();
  const hh = String(stamp.getHours()).padStart(2, '0');
  const mm = String(stamp.getMinutes()).padStart(2, '0');
  const ss = String(stamp.getSeconds()).padStart(2, '0');
  const text = line.startsWith('[') ? line : `[${hh}:${mm}:${ss}]: ${line}`;
  try {
    await fsp.appendFile(logFile(clusterId, shard), `${text}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

function later(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t.unref) t.unref();
  state.timers.push(t);
  return t;
}

export const mockRuntime = {
  isRunning(clusterId) {
    return state.clusterId === clusterId && state.shards.size > 0;
  },
  anyRunning() {
    return state.shards.size > 0;
  },
  currentCluster() {
    return state.shards.size ? state.clusterId : null;
  },
  async start(clusterId) {
    state.clusterId = clusterId;
    state.shards = new Set(['Master']);
    state.startedAt = Date.now();
    await append(clusterId, 'Master', 'Starting Up');
    await append(clusterId, 'Master', "Don't Starve Together: 616730 LINUX");
    await append(clusterId, 'Master', 'Loading settings for shard: Master');
    later(() => append(clusterId, 'Master', 'World Sim: 191E48B6DDC24E80'), 1200);
    later(() => append(clusterId, 'Master', 'Sim paused'), 3500);
    later(() => append(clusterId, 'Master', '[Join Announcement] 阿伟'), 7000);
    later(() => append(clusterId, 'Master', 'Client authenticated: (KU_9f2c41aa) 阿伟'), 7200);
    later(() => append(clusterId, 'Master', '[Leave Announcement] 阿伟'), 16000);
    later(() => append(clusterId, 'Master', 'Sim paused'), 17000);

    const cavesDir = path.join(getPaths().clusterRoot, clusterId, 'Caves');
    try {
      await fsp.access(cavesDir);
      later(async () => {
        if (!state.shards.size) return;
        state.shards.add('Caves');
        await append(clusterId, 'Caves', 'Starting Up');
        await append(clusterId, 'Caves', 'Loading settings for shard: Caves');
        await append(clusterId, 'Caves', 'Sim paused');
      }, 2500);
    } catch {
      /* 无洞穴 */
    }
    return { shards: ['Master'] };
  },
  async stop() {
    const clusterId = state.clusterId;
    for (const t of state.timers) clearTimeout(t);
    state.timers = [];
    if (!clusterId) return;
    for (const shard of state.shards) {
      await append(clusterId, shard, 'Received c_shutdown()');
      await append(clusterId, shard, 'Saving...');
      await append(clusterId, shard, 'Shutdown complete');
    }
    state.shards.clear();
    state.clusterId = null;
    state.startedAt = null;
  },
  async send(shard, cmd) {
    if (!state.shards.has(shard)) throw new Error('分片未运行');
    await append(state.clusterId, shard, `> ${cmd}`);
    if (cmd.includes('c_save')) await append(state.clusterId, shard, 'Saving...');
    if (cmd.includes('c_shutdown')) {
      await append(state.clusterId, shard, 'Received c_shutdown()');
      await append(state.clusterId, shard, 'Saving...');
      state.shards.delete(shard);
    }
  },
  status(clusterId) {
    const running = state.clusterId === clusterId && state.shards.size > 0;
    return {
      running,
      startedAt: running ? new Date(state.startedAt).toISOString() : null,
      shards: {
        Master: { running: running && state.shards.has('Master') },
        Caves: { running: running && state.shards.has('Caves') },
      },
    };
  },
};
