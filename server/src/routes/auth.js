import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { getSettings, saveSettings } from '../config.js';
import { HttpError } from '../lib/paths.js';
import { requireAuth } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';

const router = Router();
const failures = new Map();

router.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const bucket = failures.get(ip) || { count: 0, until: 0 };
    if (bucket.until > now) {
      throw new HttpError(429, 'TOO_MANY_ATTEMPTS', '尝试次数过多，请稍后再试');
    }

    const settings = getSettings();
    if (!settings.auth) throw new HttpError(428, 'NOT_INITIALIZED', '面板尚未初始化');
    const okUser = username === settings.auth.username;
    const okPass = okUser && (await bcrypt.compare(String(password || ''), settings.auth.passwordHash));
    if (!okUser || !okPass) {
      bucket.count += 1;
      if (bucket.count >= 5) {
        bucket.count = 0;
        bucket.until = now + 10 * 60_000;
      }
      failures.set(ip, bucket);
      throw new HttpError(401, 'BAD_CREDENTIALS', '用户名或密码错误');
    }
    failures.delete(ip);

    const token = jwt.sign({ username }, settings.auth.jwtSecret, { expiresIn: '7d' });
    res.cookie('dst_token', token, { httpOnly: true, sameSite: 'lax', maxAge: 7 * 86400_000 });
    await audit({ user: { username }, ip }, 'auth.login');
    res.json({ code: 0, data: { username } });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('dst_token');
  res.json({ code: 0, data: true });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ code: 0, data: req.user });
});

router.post('/password', requireAuth, async (req, res, next) => {
  try {
    const { oldPassword, newPassword } = req.body || {};
    const settings = getSettings();
    const ok = await bcrypt.compare(String(oldPassword || ''), settings.auth.passwordHash);
    if (!ok) throw new HttpError(400, 'BAD_PASSWORD', '原密码不正确');
    if (!newPassword || String(newPassword).length < 8) {
      throw new HttpError(400, 'WEAK_PASSWORD', '新密码至少 8 位');
    }
    const passwordHash = await bcrypt.hash(String(newPassword), 10);
    await saveSettings({ auth: { ...settings.auth, passwordHash } });
    await audit(req, 'auth.password', '修改密码');
    res.json({ code: 0, data: true });
  } catch (err) {
    next(err);
  }
});

export default router;
