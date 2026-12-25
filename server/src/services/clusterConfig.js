import fs from 'node:fs/promises';
import path from 'node:path';
import ini from 'ini';
import { pathExists } from '../db/jsonStore.js';
import { HttpError } from '../lib/paths.js';

const CLUSTER_KEYS = {
  GAMEPLAY: ['game_mode', 'max_players', 'pvp', 'pause_when_empty'],
  NETWORK: [
    'cluster_name',
    'cluster_password',
    'cluster_description',
    'cluster_language',
    'offline_cluster',
    'lan_only_cluster',
  ],
  MISC: ['console_enabled'],
  SHARD: ['shard_enabled', 'bind_ip', 'master_ip', 'master_port', 'cluster_key'],
};

async function readIniFile(file) {
  try {
    return ini.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return {};
  }
}

async function writeIniFile(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (await pathExists(file)) await fs.copyFile(file, `${file}.bak`);
  await fs.writeFile(file, ini.stringify(data, { whitespace: true }), 'utf8');
}

export async function readClusterConfig(clusterDir) {
  const clusterIni = await readIniFile(path.join(clusterDir, 'cluster.ini'));
  let token = '';
  try {
    token = (await fs.readFile(path.join(clusterDir, 'cluster_token.txt'), 'utf8')).trim();
  } catch {
    token = '';
  }
  const shards = [];
  for (const shard of ['Master', 'Caves']) {
    if (await pathExists(path.join(clusterDir, shard, 'server.ini'))) shards.push(shard);
    else if (await pathExists(path.join(clusterDir, shard))) shards.push(shard);
  }
  const ports = await readPorts(clusterDir, shards);
  const admins = await readAdmins(clusterDir);
  return {
    clusterName: clusterIni.NETWORK?.cluster_name || path.basename(clusterDir),
    password: clusterIni.NETWORK?.cluster_password || '',
    description: clusterIni.NETWORK?.cluster_description || '',
    language: clusterIni.NETWORK?.cluster_language || 'zh',
    gameMode: clusterIni.GAMEPLAY?.game_mode || 'survival',
    maxPlayers: Number(clusterIni.GAMEPLAY?.max_players ?? 6),
    pvp: clusterIni.GAMEPLAY?.pvp === true || clusterIni.GAMEPLAY?.pvp === 'true',
    pauseWhenEmpty: clusterIni.GAMEPLAY?.pause_when_empty !== false,
    consoleEnabled: clusterIni.MISC?.console_enabled !== false,
    shardEnabled: clusterIni.SHARD?.shard_enabled !== false,
    shardPort: Number(clusterIni.SHARD?.master_port ?? 0),
    token,
    tokenMasked: token ? `${token.slice(0, 6)}${'*'.repeat(10)}${token.slice(-4)}` : '',
    shards,
    ports,
    admins,
  };
}

export async function readPorts(clusterDir, shards) {
  const list = shards || (await guessShards(clusterDir));
  const ports = { master: 0, caves: 0, shard: 0 };
  const clusterIni = await readIniFile(path.join(clusterDir, 'cluster.ini'));
  ports.shard = Number(clusterIni.SHARD?.master_port ?? 0);
  for (const shard of list) {
    const data = await readIniFile(path.join(clusterDir, shard, 'server.ini'));
    const port = Number(data.NETWORK?.server_port ?? 0);
    if (shard === 'Master') ports.master = port;
    if (shard === 'Caves') ports.caves = port;
  }
  return ports;
}

export async function guessShards(clusterDir) {
  const out = [];
  for (const name of ['Master', 'Caves']) {
    if (await pathExists(path.join(clusterDir, name))) out.push(name);
  }
  return out;
}

export async function writeClusterConfig(clusterDir, patch) {
  const file = path.join(clusterDir, 'cluster.ini');
  const data = await readIniFile(file);
  data.GAMEPLAY = data.GAMEPLAY || {};
  data.NETWORK = data.NETWORK || {};
  data.MISC = data.MISC || {};
  data.SHARD = data.SHARD || {};

  const map = [
    ['clusterName', 'NETWORK', 'cluster_name'],
    ['password', 'NETWORK', 'cluster_password'],
    ['description', 'NETWORK', 'cluster_description'],
    ['language', 'NETWORK', 'cluster_language'],
    ['gameMode', 'GAMEPLAY', 'game_mode'],
    ['maxPlayers', 'GAMEPLAY', 'max_players'],
    ['pvp', 'GAMEPLAY', 'pvp'],
    ['pauseWhenEmpty', 'GAMEPLAY', 'pause_when_empty'],
    ['consoleEnabled', 'MISC', 'console_enabled'],
    ['shardEnabled', 'SHARD', 'shard_enabled'],
  ];
  for (const [from, section, key] of map) {
    if (patch[from] !== undefined) data[section][key] = patch[from];
  }
  if (patch.shardPort !== undefined) data.SHARD.master_port = Number(patch.shardPort);
  if (patch.token !== undefined && patch.token !== '') {
    await fs.writeFile(path.join(clusterDir, 'cluster_token.txt'), String(patch.token).trim(), {
      mode: 0o600,
    });
  }
  await writeIniFile(file, data);
  return readClusterConfig(clusterDir);
}

export async function writePorts(clusterDir, ports, shards) {
  const list = shards || (await guessShards(clusterDir));
  const clusterIniPath = path.join(clusterDir, 'cluster.ini');
  const clusterIni = await readIniFile(clusterIniPath);
  clusterIni.SHARD = clusterIni.SHARD || {};
  if (ports.shard !== undefined) clusterIni.SHARD.master_port = Number(ports.shard);
  await writeIniFile(clusterIniPath, clusterIni);

  for (const shard of list) {
    const isMaster = shard === 'Master';
    const port = isMaster ? ports.master : ports.caves;
    if (port === undefined) continue;
    const file = path.join(clusterDir, shard, 'server.ini');
    const data = await readIniFile(file);
    data.NETWORK = data.NETWORK || {};
    data.NETWORK.server_port = Number(port);
    data.SHARD = data.SHARD || {};
    data.SHARD.is_master = isMaster;
    data.ACCOUNT = data.ACCOUNT || { encode_user_path: true };
    await writeIniFile(file, data);
  }
  return readPorts(clusterDir, list);
}

export async function readAdmins(clusterDir) {
  try {
    const raw = await fs.readFile(path.join(clusterDir, 'adminlist.txt'), 'utf8');
    return raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^KU_[A-Za-z0-9]+$/.test(l));
  } catch {
    return [];
  }
}

export async function writeAdmins(clusterDir, list) {
  const uniq = [...new Set(list.filter((l) => /^KU_[A-Za-z0-9]+$/.test(l)))];
  await fs.writeFile(path.join(clusterDir, 'adminlist.txt'), `${uniq.join('\n')}${uniq.length ? '\n' : ''}`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  return uniq;
}

export function validateKUid(kuid) {
  if (!/^KU_[A-Za-z0-9]+$/.test(String(kuid || ''))) {
    throw new HttpError(400, 'INVALID_KUID', 'KU_ID 格式应为 KU_xxxxxxxx');
  }
  return kuid;
}
