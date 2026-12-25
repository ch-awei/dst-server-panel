import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export const logBus = new EventEmitter();
logBus.setMaxListeners(200);

const tailers = new Map();
const BUFFER_LIMIT = 2000;

function key(clusterId, shard) {
  return `${clusterId}:${shard}`;
}

async function readLastLines(file, lines) {
  try {
    const stat = await fsp.stat(file);
    const maxBytes = 512 * 1024;
    const start = Math.max(0, stat.size - maxBytes);
    const fh = await fsp.open(file, 'r');
    try {
      const buf = Buffer.alloc(stat.size - start);
      await fh.read(buf, 0, buf.length, start);
      return buf.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-lines);
    } finally {
      await fh.close();
    }
  } catch {
    return [];
  }
}

export function getBuffer(clusterId, shard, lines = 300) {
  const t = tailers.get(key(clusterId, shard));
  if (!t) return [];
  return t.buffer.slice(-lines);
}

export async function getLog(clusterId, shard, lines = 300) {
  const fromFile = await readLastLines(logFile(clusterId, shard), lines);
  if (fromFile.length) return fromFile;
  return getBuffer(clusterId, shard, lines);
}

let resolveLogFile = null;
export function setLogResolver(fn) {
  resolveLogFile = fn;
}
function logFile(clusterId, shard) {
  return resolveLogFile ? resolveLogFile(clusterId, shard) : '';
}

export function startTailer(clusterId, shard, file) {
  const k = key(clusterId, shard);
  if (tailers.has(k)) return tailers.get(k);
  const t = {
    clusterId,
    shard,
    file,
    offset: -1,
    buffer: [],
    timer: null,
    pending: '',
    reading: false,
  };
  tailers.set(k, t);

  const tick = async () => {
    if (t.reading) return;
    t.reading = true;
    try {
      const stat = await fsp.stat(file).catch(() => null);
      if (!stat) return;
      if (t.offset < 0) {
        // 附着到已在运行的服务器：只跟新产生的行，历史通过 getLog 读取
        t.offset = stat.size;
        return;
      }
      if (stat.size < t.offset) {
        t.offset = 0;
        t.buffer = [];
      }
      if (stat.size === t.offset) return;
      const fh = await fsp.open(file, 'r');
      try {
        const len = stat.size - t.offset;
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, t.offset);
        t.offset = stat.size;
        const text = t.pending + buf.toString('utf8');
        const parts = text.split(/\r?\n/);
        t.pending = parts.pop() || '';
        for (const line of parts) {
          if (!line) continue;
          t.buffer.push(line);
          if (t.buffer.length > BUFFER_LIMIT) t.buffer.shift();
          logBus.emit('line', { clusterId, shard, line });
        }
      } finally {
        await fh.close();
      }
    } catch {
      /* 文件暂不可读时忽略 */
    } finally {
      t.reading = false;
    }
  };

  tick();
  t.timer = setInterval(tick, 900);
  if (t.timer.unref) t.timer.unref();
  return t;
}

export function stopTailer(clusterId, shard) {
  const k = key(clusterId, shard);
  const t = tailers.get(k);
  if (!t) return;
  clearInterval(t.timer);
  tailers.delete(k);
}

export function stopAllTailers() {
  for (const t of tailers.values()) clearInterval(t.timer);
  tailers.clear();
}

export function listTailers() {
  return [...tailers.values()].map((t) => ({ clusterId: t.clusterId, shard: t.shard, file: t.file }));
}

export function logPathFor(clusterRoot, clusterId, shard) {
  return path.join(clusterRoot, clusterId, shard, 'server_log.txt');
}
