import express from 'express';
import cookieParser from 'cookie-parser';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { WEB_DIST, IS_MOCK, getPaths, files, DATA_DIR, getSettings } from './config.js';
import { readJson, writeJson } from './db/jsonStore.js';
import { initGate, requireAuth } from './middleware/auth.js';
import initRoutes from './routes/init.js';
import authRoutes from './routes/auth.js';
import systemRoutes from './routes/system.js';
import clusterRoutes from './routes/clusters.js';
import serverRoutes from './routes/server.js';
import backupRoutes from './routes/backups.js';
import modRoutes from './routes/mods.js';
import { ensureMockRuntime } from './mock/fixtures.js';
import * as processSvc from './services/process.js';
import { ensureTailersForRunning } from './services/process.js';
import { allClusters, activeClusterId, getCluster } from './services/clusterStore.js';
import { markStarted } from './services/playerState.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', true);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.get('/api/health', (req, res) => res.json({ code: 0, data: { ok: true, mode: IS_MOCK ? 'mock' : 'linux' } }));

app.use('/api', initGate);
app.use('/api/init', initRoutes);
app.use('/api/auth', authRoutes);
app.use('/api', requireAuth);
app.use('/api/system', systemRoutes);
app.use('/api/clusters', clusterRoutes);
app.use('/api/server', serverRoutes);
app.use('/api/backups', backupRoutes);
app.use('/api/mods', modRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ code: 404, message: '接口不存在' });
});

try {
  await fsp.access(WEB_DIST);
  app.use(express.static(WEB_DIST, { index: false }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(WEB_DIST, 'index.html'));
  });
} catch {
  app.get('/', (req, res) => {
    res.type('text/plain').send('DST Panel API 已启动。开发模式请访问 http://localhost:5173');
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', err);
  res.status(status).json({
    code: err.code || status,
    message: err.message || '服务器错误',
    ...(err.extra || {}),
  });
});

async function reconcile() {
  const state = await readJson(files.runtime, { current: null });
  if (state.current?.clusterId) {
    const running = await processSvc.isRunning(state.current.clusterId);
    if (running) {
      await ensureTailersForRunning(state.current.clusterId);
    } else {
      await writeJson(files.runtime, { current: null });
    }
    return;
  }
  // 面板重启后 tmux 会话可能仍在，找回正在运行的存档
  const clusters = await allClusters();
  for (const c of clusters) {
    if (await processSvc.isRunning(c.id)) {
      await writeJson(files.runtime, {
        current: { clusterId: c.id, startedAt: new Date().toISOString() },
      });
      await ensureTailersForRunning(c.id);
      return;
    }
  }
}

async function boot() {
  if (IS_MOCK) await ensureMockRuntime();
  await fsp.mkdir(getPaths().clusterRoot, { recursive: true }).catch(() => {});
  await fsp.mkdir(getPaths().backupDir, { recursive: true }).catch(() => {});
  await fsp.mkdir(path.join(DATA_DIR, 'tmp'), { recursive: true }).catch(() => {});
  await reconcile();

  const settings = getSettings();
  if (settings.initialized && settings.autoStart) {
    const id = await activeClusterId();
    if (id && !(await processSvc.isRunning(id))) {
      try {
        const cluster = await getCluster(id);
        markStarted(id);
        await processSvc.startCluster(cluster.id, path.join(getPaths().clusterRoot, cluster.id));
        console.log(`[dst-panel] auto started cluster ${id}`);
      } catch (err) {
        console.error('[dst-panel] auto start failed:', err.message);
      }
    }
  }

  app.listen(PORT, () => {
    console.log(`[dst-panel] listening on http://0.0.0.0:${PORT} mode=${IS_MOCK ? 'mock' : 'linux'}`);
  });
}

boot().catch((err) => {
  console.error('启动失败', err);
  process.exit(1);
});
