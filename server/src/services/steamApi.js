import fs from 'node:fs/promises';
import { getSettings, files } from '../config.js';
import { readJson, writeJson } from '../db/jsonStore.js';

const API = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';
const TTL = 24 * 3600 * 1000;

export async function getModDetails(ids) {
  const settings = getSettings();
  const cache = await readJson(files.modsCache, {});
  const now = Date.now();
  const missing = ids.filter((id) => !cache[id] || now - new Date(cache[id].fetchedAt).getTime() > TTL);

  if (missing.length && settings.runtime.mode !== 'mock') {
    try {
      const body = new URLSearchParams();
      body.set('itemcount', String(missing.length));
      missing.forEach((id, i) => body.set(`publishedfileids[${i}]`, id));
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(6000),
      });
      const json = await res.json();
      for (const d of json?.response?.publishedfiledetails || []) {
        if (!d.publishedfileid) continue;
        cache[d.publishedfileid] = {
          fetchedAt: new Date().toISOString(),
          title: d.title,
          description: d.short_description || d.description || '',
          preview: d.preview_url,
          timeUpdated: d.time_updated ? new Date(d.time_updated * 1000).toISOString() : null,
          fileSize: d.file_size ? Number(d.file_size) : null,
        };
      }
    } catch {
      /* 网络失败时回退本地 modinfo */
    }
  }

  if (missing.length) {
    for (const id of missing) {
      if (!cache[id]) {
        cache[id] = {
          fetchedAt: new Date().toISOString(),
          title: `MOD ${id}`,
          description: '',
          preview: '',
          timeUpdated: null,
          fileSize: null,
        };
      }
    }
  }
  if (missing.length) await writeJson(files.modsCache, cache);

  const out = {};
  for (const id of ids) out[id] = cache[id] || null;
  return out;
}

export async function readLocalModinfo(modsDir, id) {
  try {
    return await fs.readFile(`${modsDir}/workshop-${id}/modinfo.lua`, 'utf8');
  } catch {
    return null;
  }
}
