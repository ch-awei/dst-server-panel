import jwt from 'jsonwebtoken';
import { getSettings } from '../config.js';
import { HttpError } from '../lib/paths.js';

export function requireAuth(req, res, next) {
  const settings = getSettings();
  const token = req.cookies?.dst_token;
  if (!token) return next(new HttpError(401, 'UNAUTHORIZED', '请先登录'));
  try {
    const payload = jwt.verify(token, settings.auth?.jwtSecret || 'unset');
    req.user = { username: payload.username };
    next();
  } catch {
    next(new HttpError(401, 'UNAUTHORIZED', '登录已过期'));
  }
}

export function initGate(req, res, next) {
  const settings = getSettings();
  if (settings.initialized) return next();
  const allowed =
    req.path.startsWith('/init/') ||
    req.path === '/health' ||
    req.path === '/auth/me';
  if (allowed) return next();
  next(new HttpError(428, 'NOT_INITIALIZED', '面板尚未初始化'));
}

export function notInitialized(req, res, next) {
  if (!getSettings().initialized) return next(new HttpError(428, 'NOT_INITIALIZED', '面板尚未初始化'));
  next();
}
