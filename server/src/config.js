import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson } from './db/jsonStore.js';

export const SERVER_DIR = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const ROOT_DIR = path.resolve(SERVER_DIR, '..');
export const DATA_DIR = path.join(SERVER_DIR, 'data');
export const MOCK_DIR = path.join(SERVER_DIR, '.mock');
export const WEB_DIST = path.join(ROOT_DIR, 'web', 'dist');

const DST_HOME_DEFAULT =
  "~/.steam/steam/steamapps/common/Don't Starve Together Dedicated Server";

export const DEFAULT_SETTINGS = {
  schemaVersion: 2,
  initialized: false,
  setupCompleted: false,
  auth: null,
  paths: {
    dstHome: DST_HOME_DEFAULT,
    clusterRoot: '~/.klei/DoNotStarveTogether',
    backupDir: '~/dst-backups',
    steamcmd: 'steamcmd',
  },
  backup: {
    pauseTrigger: true,
    pauseWindowMinutes: 120,
    saveBeforeBackup: true,
    keepCount: 30,
    keepDays: 14,
    cronFallback: { enabled: false, expr: '0 5 * * *' },
  },
  autoStart: false,
  playerTracking: 'log',
  runtime: { mode: process.platform === 'linux' ? 'linux' : 'mock' },
};

export function expandHome(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

fs.mkdirSync(DATA_DIR, { recursive: true });

export const settingsFile = path.join(DATA_DIR, 'settings.json');

let settings = await readJson(settingsFile, DEFAULT_SETTINGS);
settings = {
  ...DEFAULT_SETTINGS,
  ...settings,
  paths: { ...DEFAULT_SETTINGS.paths, ...(settings.paths || {}) },
  backup: {
    ...DEFAULT_SETTINGS.backup,
    ...(settings.backup || {}),
    cronFallback: {
      ...DEFAULT_SETTINGS.backup.cronFallback,
      ...((settings.backup || {}).cronFallback || {}),
    },
  },
  runtime: { ...DEFAULT_SETTINGS.runtime, ...(settings.runtime || {}) },
};

export const MODE = process.env.RUNTIME_MODE || settings.runtime.mode || 'linux';
export const IS_MOCK = MODE === 'mock';

if (!settings.runtime.mode) settings.runtime.mode = MODE;

export function getSettings() {
  return settings;
}

export async function saveSettings(patch) {
  settings = { ...settings, ...patch };
  await writeJson(settingsFile, settings);
  return settings;
}

export function getPaths(s = settings) {
  if (IS_MOCK) {
    return {
      dstHome: path.join(MOCK_DIR, 'dst'),
      binDir: path.join(MOCK_DIR, 'dst', 'bin64'),
      bin: path.join(MOCK_DIR, 'dst', 'bin64', 'dontstarve_dedicated_server_nullrenderer_x64'),
      modsDir: path.join(MOCK_DIR, 'dst', 'mods'),
      setupLua: path.join(MOCK_DIR, 'dst', 'mods', 'dedicated_server_mods_setup.lua'),
      clusterRoot: path.join(MOCK_DIR, 'klei', 'DoNotStarveTogether'),
      backupDir: path.join(MOCK_DIR, 'backups'),
    };
  }
  const dstHome = expandHome(s.paths.dstHome);
  return {
    dstHome,
    binDir: path.join(dstHome, 'bin64'),
    bin: path.join(dstHome, 'bin64', 'dontstarve_dedicated_server_nullrenderer_x64'),
    modsDir: path.join(dstHome, 'mods'),
    setupLua: path.join(dstHome, 'mods', 'dedicated_server_mods_setup.lua'),
    clusterRoot: expandHome(s.paths.clusterRoot),
    backupDir: expandHome(s.paths.backupDir),
  };
}

export function dataFile(name) {
  return path.join(DATA_DIR, name);
}

export const files = {
  settings: settingsFile,
  clusters: dataFile('clusters.json'),
  backups: dataFile('backups.json'),
  admins: dataFile('admins.json'),
  modsCache: dataFile('mods-cache.json'),
  tasks: dataFile('tasks.json'),
  runtime: dataFile('runtime.json'),
};
