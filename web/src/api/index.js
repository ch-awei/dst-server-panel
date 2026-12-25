import { get, post, put, patch, del, upload } from './http.js';

export const api = {
  initStatus: () => get('/init/status'),
  createAccount: (payload) => post('/init/account', payload),

  login: (payload) => post('/auth/login', payload, { silent: true }),
  logout: () => post('/auth/logout'),
  me: () => get('/auth/me', null, { silent: true }),
  changePassword: (payload) => post('/auth/password', payload),

  envCheck: () => get('/system/check'),
  installDst: () => post('/system/install-dst'),
  tasks: () => get('/system/tasks'),
  settings: () => get('/system/settings'),
  saveSettings: (payload) => put('/system/settings', payload),
  audit: () => get('/system/audit'),
  checkUpdate: () => get('/system/update/check', null, { silent: true, timeout: 40000 }),
  applyUpdate: () => post('/system/update'),

  clusters: () => get('/clusters'),
  cluster: (id) => get(`/clusters/${id}`),
  scanClusters: () => get('/clusters/scan'),
  importCluster: (dir) => post('/clusters/import', { dir }),
  uploadCluster: (formData, onProgress) => upload('/clusters/upload', formData, onProgress),
  updateCluster: (id, payload) => patch(`/clusters/${id}`, payload),
  updateClusterConfig: (id, payload) => put(`/clusters/${id}/config`, payload),
  activateCluster: (id) => post(`/clusters/${id}/activate`),
  deactivateCluster: (id) => post(`/clusters/${id}/deactivate`),
  deleteCluster: (id, backup) => del(`/clusters/${id}`, { backup }),
  admins: (id) => get(`/clusters/${id}/admins`),
  addAdmin: (id, payload) => post(`/clusters/${id}/admins`, payload),
  removeAdmin: (id, kuid) => del(`/clusters/${id}/admins/${kuid}`),
  saveInfo: (id) => get(`/clusters/${id}/save/info`),
  uploadSave: (id, formData, onProgress) => upload(`/clusters/${id}/save/upload`, formData, onProgress),

  status: () => get('/server/status'),
  start: () => post('/server/start'),
  stop: () => post('/server/stop'),
  restart: () => post('/server/restart'),
  command: (payload) => post('/server/command', payload),
  logs: (shard, lines = 300) => get('/server/logs', { shard, lines }),

  backups: (clusterId) => get('/backups', { clusterId }),
  createBackup: (payload) => post('/backups', payload),
  restoreBackup: (id) => post(`/backups/${id}/restore`),
  deleteBackup: (id) => del(`/backups/${id}`),
  saveBackupSettings: (payload) => put('/backups/settings', payload),

  mods: (clusterId) => get('/mods', { clusterId }),
  addMod: (payload) => post('/mods', payload),
  updateMod: (id, payload) => patch(`/mods/${id}`, payload),
  removeMod: (id, clusterId, deleteFiles = false) =>
    del(`/mods/${id}`, { clusterId, deleteFiles }),
  updateMods: (clusterId) => post('/mods/update', { clusterId }),
};

export const downloadUrl = {
  cluster: (id) => `/api/clusters/${id}/save/download`,
  backup: (id) => `/api/backups/${id}/download`,
};
