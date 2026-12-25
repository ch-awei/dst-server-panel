import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { getSettings, saveSettings, IS_MOCK } from '../config.js';
import { HttpError } from '../lib/paths.js';
import { allClusters } from '../services/clusterStore.js';
import { audit } from '../lib/audit.js';

const router = Router();

router.get('/status', async (req, res) => {
  const settings = getSettings();
  const clusters = await allClusters();
  res.json({
    code: 0,
    data: {
      initialized: settings.initialized,
      // 初始化只有两步（建账号 + 环境检查），账号建好即视为完成；存档由用户进面板后自行导入
      setupCompleted: settings.setupCompleted || settings.initialized || clusters.length > 0,
      clusterCount: clusters.length,
      mode: IS_MOCK ? 'mock' : 'linux',
    },
  });
});

router.post('/account', async (req, res, next) => {
  try {
    const settings = getSettings();
    if (settings.initialized) throw new HttpError(409, 'ALREADY_INITIALIZED', '面板已初始化');
    const { username, password } = req.body || {};
    if (!username || String(username).length < 3) {
      throw new HttpError(400, 'INVALID_USERNAME', '用户名至少 3 个字符');
    }
    if (!password || String(password).length < 8) {
      throw new HttpError(400, 'WEAK_PASSWORD', '密码至少 8 位');
    }
    const passwordHash = await bcrypt.hash(String(password), 10);
    const jwtSecret = crypto.randomBytes(32).toString('hex');
    await saveSettings({
      initialized: true,
      auth: { username: String(username), passwordHash, jwtSecret },
    });
    const token = jwt.sign({ username }, jwtSecret, { expiresIn: '7d' });
    res.cookie('dst_token', token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 86400_000,
      secure: false,
    });
    await audit({ user: { username } }, 'init.account', `创建管理员 ${username}`);
    res.json({ code: 0, data: { username } });
  } catch (err) {
    next(err);
  }
});

export default router;
