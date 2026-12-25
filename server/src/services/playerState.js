import { EventEmitter } from 'node:events';
import { logBus } from './logTailer.js';

export const playerEvents = new EventEmitter();
playerEvents.setMaxListeners(50);

const states = new Map();

function getState(clusterId) {
  if (!states.has(clusterId)) {
    states.set(clusterId, {
      online: new Set(),
      hadPlayers: false,
      startedAt: 0,
      paused: false,
      lastPauseAt: 0,
      lastEventAt: 0,
      lastJoin: null,
      lastLeave: null,
    });
  }
  return states.get(clusterId);
}

export function markStarted(clusterId) {
  const s = getState(clusterId);
  s.online.clear();
  s.hadPlayers = false;
  s.startedAt = Date.now();
  s.paused = false;
  s.lastPauseAt = 0;
}

export function resetCluster(clusterId) {
  states.delete(clusterId);
}

export function getPlayerState(clusterId) {
  const s = states.get(clusterId);
  if (!s) return { online: 0, players: [], hadPlayers: false, paused: false };
  return {
    online: s.online.size,
    players: [...s.online],
    hadPlayers: s.hadPlayers,
    paused: s.paused,
    lastJoin: s.lastJoin,
    lastLeave: s.lastLeave,
  };
}

const RE_JOIN = [/\[Join Announcement\]\s*(.+?)\s*$/, /Client authenticated:?\s*(?:\(KU_[A-Za-z0-9]+\))?\s*(.+?)\s*$/];
const RE_LEAVE = [/\[Leave Announcement\]\s*(.+?)\s*$/, /Player\s+(.+?)\s+disconnected/];

logBus.on('line', ({ clusterId, shard, line }) => {
  if (!line) return;
  if (shard !== 'Master') return;

  const s = getState(clusterId);
  const now = Date.now();

  for (const re of RE_JOIN) {
    const m = line.match(re);
    if (m && m[1] && !m[1].startsWith('(')) {
      s.online.add(m[1].trim());
      s.hadPlayers = true;
      s.lastJoin = { name: m[1].trim(), at: new Date(now).toISOString() };
      s.lastEventAt = now;
      playerEvents.emit('changed', { clusterId, online: s.online.size });
      return;
    }
  }

  for (const re of RE_LEAVE) {
    const m = line.match(re);
    if (m && m[1]) {
      s.online.delete(m[1].trim());
      s.lastLeave = { name: m[1].trim(), at: new Date(now).toISOString() };
      s.lastEventAt = now;
      playerEvents.emit('changed', { clusterId, online: s.online.size });
      return;
    }
  }

  if (/Sim paused/.test(line)) {
    s.paused = true;
    const startupTooEarly = now - s.startedAt < 10_000;
    if (startupTooEarly || !s.hadPlayers || s.online.size > 0) return;
    if (now - s.lastPauseAt < 30_000) return;
    s.lastPauseAt = now;
    playerEvents.emit('allPlayersLeft', { clusterId, at: new Date(now).toISOString() });
  }

  if (/Sim unpaused/.test(line)) s.paused = false;
});
