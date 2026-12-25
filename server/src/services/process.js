import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { IS_MOCK, getPaths } from '../config.js';
import { readJson, writeJson } from '../db/jsonStore.js';
import { files } from '../config.js';
import { mockRuntime } from '../mock/runtime.js';
import { rebuildSetupLua } from './setupLua.js';
import { setLogResolver, startTailer, stopTailer, stopAllTailers } from './logTailer.js';

const exec = promisify(execFile);
const TMUX_ARGS = ['-L', 'dstpanel'];
const SHARDS = ['Master', 'Caves'];

setLogResolver((clusterId, shard) =>
  path.join(getPaths().clusterRoot, clusterId, shard, 'server_log.txt'),
);

function sessionName(clusterId, shard) {
  return `dst-${clusterId}-${shard}`;
}

async function tmuxHasSession(name) {
  try {
    await exec('tmux', [...TMUX_ARGS, 'has-session', '-t', name]);
    return true;
  } catch {
    return false;
  }
}

async function tmuxKillSession(name) {
  try {
    await exec('tmux', [...TMUX_ARGS, 'kill-session', '-t', name]);
  } catch {
    /* ignore */
  }
}

async function runtimeState() {
  return readJson(files.runtime, { current: null });
}

async function setRuntime(current) {
  await writeJson(files.runtime, { current });
}

export function logFileFor(clusterId, shard) {
  return path.join(getPaths().clusterRoot, clusterId, shard, 'server_log.txt');
}

function startTailers(clusterId) {
  for (const shard of SHARDS) {
    const file = logFileFor(clusterId, shard);
    fsp
      .access(file)
      .then(() => startTailer(clusterId, shard, file))
      .catch(() => {});
  }
}

export async function ensureTailersForRunning(clusterId) {
  startTailers(clusterId);
}

export async function shardRunning(clusterId, shard) {
  if (IS_MOCK) return mockRuntime.status(clusterId).shards[shard]?.running === true;
  return tmuxHasSession(sessionName(clusterId, shard));
}

export async function isRunning(clusterId) {
  if (IS_MOCK) return mockRuntime.isRunning(clusterId);
  const [m, c] = await Promise.all([
    tmuxHasSession(sessionName(clusterId, 'Master')),
    tmuxHasSession(sessionName(clusterId, 'Caves')),
  ]);
  return m || c;
}

export async function anyRunning() {
  if (IS_MOCK) return mockRuntime.anyRunning();
  const state = await runtimeState();
  if (state.current?.clusterId) {
    if (await isRunning(state.current.clusterId)) return true;
  }
  return false;
}

export async function runningCluster() {
  if (IS_MOCK) return mockRuntime.currentCluster();
  const state = await runtimeState();
  if (state.current?.clusterId && (await isRunning(state.current.clusterId))) {
    return state.current.clusterId;
  }
  return null;
}

export async function startCluster(clusterId, clusterDir) {
  const paths = getPaths();
  if (IS_MOCK) {
    await mockRuntime.start(clusterId);
    startTailers(clusterId);
    await setRuntime({ clusterId, startedAt: new Date().toISOString() });
    return { started: true };
  }

  await rebuildSetupLua(clusterDir, paths.setupLua);

  const binDir = paths.binDir;
  const bin = path.basename(paths.bin);
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const cmd = `cd ${q(binDir)} && exec ./${bin} -console -cluster ${q(clusterId)} -shard Master`;

  await exec('tmux', [...TMUX_ARGS, 'new-session', '-d', '-s', sessionName(clusterId, 'Master'), cmd]);
  startTailers(clusterId);
  await setRuntime({ clusterId, startedAt: new Date().toISOString() });

  // 洞穴稍后启动，避免连不上主分片
  const cavesDir = path.join(clusterDir, 'Caves');
  fsp
    .access(cavesDir)
    .then(async () => {
      const delay = new Promise((r) => setTimeout(r, 8000));
      if (delay.unref) delay.unref();
      await delay;
      const cmdCaves = `cd ${q(binDir)} && exec ./${bin} -console -cluster ${q(clusterId)} -shard Caves`;
      await exec('tmux', [
        ...TMUX_ARGS,
        'new-session',
        '-d',
        '-s',
        sessionName(clusterId, 'Caves'),
        cmdCaves,
      ]);
    })
    .catch(() => {});

  return { started: true };
}

export async function sendCommand(clusterId, shard, command) {
  if (IS_MOCK) return mockRuntime.send(shard, command);
  await exec('tmux', [...TMUX_ARGS, 'send-keys', '-t', sessionName(clusterId, shard), command, 'Enter']);
  return true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function stopCluster(clusterId) {
  if (IS_MOCK) {
    await mockRuntime.stop();
    stopTailer(clusterId, 'Master');
    stopTailer(clusterId, 'Caves');
    await setRuntime(null);
    return { forced: false };
  }

  const master = sessionName(clusterId, 'Master');
  if (!(await tmuxHasSession(master))) {
    await tmuxKillSession(sessionName(clusterId, 'Caves'));
    await setRuntime(null);
    return { forced: false };
  }

  try {
    await sendCommand(clusterId, 'Master', 'c_shutdown()');
  } catch {
    /* ignore */
  }

  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (!(await tmuxHasSession(master))) {
      await tmuxKillSession(sessionName(clusterId, 'Caves'));
      stopTailer(clusterId, 'Master');
      stopTailer(clusterId, 'Caves');
      await setRuntime(null);
      return { forced: false };
    }
  }

  try {
    await sendCommand(clusterId, 'Master', 'c_shutdown(true)');
  } catch {
    /* ignore */
  }
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (!(await tmuxHasSession(master))) break;
  }

  for (const shard of SHARDS) await tmuxKillSession(sessionName(clusterId, shard));
  stopTailer(clusterId, 'Master');
  stopTailer(clusterId, 'Caves');
  await setRuntime(null);
  return { forced: true };
}

export async function clusterStatus(clusterId) {
  if (IS_MOCK) {
    const st = mockRuntime.status(clusterId);
    return { ...st, online: null };
  }
  const state = await runtimeState();
  const shards = {};
  for (const shard of SHARDS) {
    const running = await tmuxHasSession(sessionName(clusterId, shard));
    shards[shard] = { running };
  }
  const running = shards.Master.running || shards.Caves.running;
  return {
    running,
    startedAt: running ? state.current?.startedAt || null : null,
    shards,
  };
}

export async function shutdownAll() {
  stopAllTailers();
}
