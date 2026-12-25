import fs from 'node:fs/promises';
import path from 'node:path';
import { MOCK_DIR } from '../config.js';

const CLUSTERS = [
  {
    dir: 'awei-world',
    name: "awei's world",
    password: '404',
    masterPort: 10999,
    cavesPort: 11000,
    shardPort: 10888,
    mods: ['1185229307', '1916988643', '378160973'],
    admins: ['KU_9f2c41aa', 'KU_77d0b3e1'],
  },
  {
    dir: 'awei-world2',
    name: '洞穴生存',
    password: '123',
    masterPort: 11001,
    cavesPort: 0,
    shardPort: 10889,
    mods: ['1185229307'],
    admins: ['KU_51ab90cd'],
  },
];

const LOG_LINES = [
  '[00:00:00]: Starting Up',
  '[00:00:00]: Version: 616730',
  '[00:00:00]: Don\'t Starve Together: 616730 LINUX',
  '[00:00:00]: Build Date: 1234567',
  '[00:00:00]: Mode: 64-bit',
  '[00:00:01]: Parsing command line',
  '[00:00:01]: Loading settings for shard: Master',
  '[00:00:02]: World Sim: 123456789',
  '[00:00:03]: Sim paused',
];

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function clusterIni(c) {
  return `[GAMEPLAY]
game_mode = survival
max_players = 6
pvp = false
pause_when_empty = true


[NETWORK]
lan_only_cluster = false
cluster_password = ${c.password}
cluster_description = 
cluster_name = ${c.name}
offline_cluster = false
cluster_language = zh


[MISC]
console_enabled = true


[SHARD]
shard_enabled = true
bind_ip = 127.0.0.1
master_ip = 127.0.0.1
master_port = ${c.shardPort}
cluster_key = defaultPass
`;
}

function serverIni(port, isMaster) {
  return `[NETWORK]
server_port = ${port}


[SHARD]
is_master = ${isMaster}


[ACCOUNT]
encode_user_path = true
`;
}

function overrides(mods, withConfig = true) {
  if (!mods.length) return 'return {\n}\n';
  const body = mods
    .map((id) => {
      const cfg = withConfig && id === '1185229307'
        ? `    configuration_options = {\n      DAMAGE_NUMBERS = true,\n      WETNESS_METER = true,\n    },\n`
        : withConfig
          ? '    configuration_options = {\n    },\n'
          : '';
      return `  ["workshop-${id}"] = {\n${cfg}    enabled = true,\n  },`;
    })
    .join('\n');
  return `return {\n${body}\n}\n`;
}

function modinfo(name, desc, options) {
  const opts = options
    ? `configuration_options = {\n${options}\n}\n`
    : 'configuration_options = {\n}\n';
  return `name = "${name}"
description = "${desc}"
author = "mock"
version = "1.0.0"
api_version = 10
dst_compatible = true
all_clients_require_mod = true
${opts}`;
}

export async function ensureMockRuntime() {
  const marker = path.join(MOCK_DIR, '.ready-v3');
  try {
    await fs.access(marker);
    return;
  } catch {
    /* build */
  }

  await fs.mkdir(path.join(MOCK_DIR, 'dst', 'bin64'), { recursive: true });
  await write(path.join(MOCK_DIR, 'dst', 'bin64', 'dontstarve_dedicated_server_nullrenderer_x64'), '#!/bin/sh\n# mock binary\n');
  await fs.chmod(path.join(MOCK_DIR, 'dst', 'bin64', 'dontstarve_dedicated_server_nullrenderer_x64'), 0o755);
  await write(path.join(MOCK_DIR, 'dst', 'version.txt'), '616730\n');

  const modDefs = {
    '1185229307': modinfo(
      'Show Me',
      '显示更多数值信息：伤害数字、潮湿、温度等。',
      `  { name = "DAMAGE_NUMBERS", label = "伤害数字", default = true, options = { { description = "开启", data = true }, { description = "关闭", data = false } } },
  { name = "WETNESS_METER", label = "潮湿计", default = true, options = { { description = "开启", data = true }, { description = "关闭", data = false } } },
  { name = "TAG", label = "标签样式", default = "EPIC", options = { { description = "经典", data = "CLASSIC" }, { description = "史诗", data = "EPIC" } } },`,
    ),
    '1916988643': modinfo('Global Positions', '在小地图上显示队友位置与共享地图探索。', ''),
    '378160973': modinfo('Combined Status', '在屏幕角落显示季节、温度、月相与时间。', ''),
  };
  for (const [id, content] of Object.entries(modDefs)) {
    await write(path.join(MOCK_DIR, 'dst', 'mods', `workshop-${id}`, 'modinfo.lua'), content);
    await write(path.join(MOCK_DIR, 'dst', 'mods', `workshop-${id}`, 'modmain.lua'), '-- mock mod\n');
  }
  await write(path.join(MOCK_DIR, 'dst', 'mods', 'dedicated_server_mods_setup.lua'), '-- mock\n');

  for (const c of CLUSTERS) {
    const dir = path.join(MOCK_DIR, 'klei', 'DoNotStarveTogether', c.dir);
    await write(path.join(dir, 'cluster.ini'), clusterIni(c));
    await write(path.join(dir, 'cluster_token.txt'), 'pds-g^KU_mocktoken0000000000000000000000000000000000000000000000000000');
    await write(path.join(dir, 'adminlist.txt'), `${c.admins.join('\n')}\n`);
    for (const shard of ['Master', 'Caves']) {
      const port = shard === 'Master' ? c.masterPort : c.cavesPort;
      if (!port) continue;
      const sdir = path.join(dir, shard);
      await write(path.join(sdir, 'server.ini'), serverIni(port, shard === 'Master'));
      await write(path.join(sdir, 'modoverrides.lua'), overrides(c.mods));
      await write(
        path.join(sdir, 'leveldataoverride.lua'),
        'return {\n  ["worldgen"] = {\n    id = "SURVIVAL_TOGETHER",\n  },\n}\n',
      );
      await write(path.join(sdir, 'save', 'session', '191E48B6DDC24E80', '0000000488'), Buffer.alloc(2048, 1));
      await write(path.join(sdir, 'save', 'session', '191E48B6DDC24E80', '0000000488.meta'), 'return {clock={cycles=128,phase="day"}}');
      await write(path.join(sdir, 'save', 'modindex'), 'KLEI     1DAQAAABAAAAB');
      await write(path.join(sdir, 'server_log.txt'), LOG_LINES.join('\n').concat('\n'));
    }
  }

  await fs.mkdir(path.join(MOCK_DIR, 'backups'), { recursive: true });
  await write(marker, new Date().toISOString());
}
