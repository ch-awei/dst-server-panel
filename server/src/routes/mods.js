import { Router } from 'express';
import { HttpError } from '../lib/paths.js';
import { audit } from '../lib/audit.js';
import * as modsSvc from '../services/mods.js';
import * as store from '../services/clusterStore.js';

const router = Router();

async function resolveClusterId(req) {
  const id = req.query.clusterId || req.body?.clusterId || (await store.activeClusterId());
  if (!id) throw new HttpError(409, 'NO_ACTIVE_CLUSTER', '请先启用一个存档');
  return String(id);
}

router.get('/', async (req, res, next) => {
  try {
    const clusterId = await resolveClusterId(req);
    res.json({ code: 0, data: { clusterId, items: await modsSvc.listMods(clusterId) } });
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const clusterId = await resolveClusterId(req);
    const id = String(req.body?.id || '').match(/(\d+)/)?.[1];
    if (!id) throw new HttpError(400, 'INVALID_MOD_ID', '请输入创意工坊 ID 或链接');
    const result = await modsSvc.addMod(clusterId, id);
    await audit(req, 'mods.add', `${clusterId} ${id}`);
    res.json({ code: 0, data: result });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', async (req, res, next) => {
  try {
    const clusterId = await resolveClusterId(req);
    const items = await modsSvc.setMod(clusterId, req.params.id, req.body || {});
    await audit(req, 'mods.update', `${clusterId} ${req.params.id} ${JSON.stringify(req.body || {})}`);
    res.json({ code: 0, data: items });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const clusterId = await resolveClusterId(req);
    const deleteFiles = String(req.query.deleteFiles) === 'true';
    const items = await modsSvc.removeMod(clusterId, req.params.id, { deleteFiles });
    await audit(req, 'mods.remove', `${clusterId} ${req.params.id} deleteFiles=${deleteFiles}`);
    res.json({ code: 0, data: items });
  } catch (err) {
    next(err);
  }
});

router.post('/update', async (req, res, next) => {
  try {
    const clusterId = await resolveClusterId(req);
    const result = await modsSvc.updateMods(clusterId);
    await audit(req, 'mods.update_all', clusterId);
    res.json({ code: 0, data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
