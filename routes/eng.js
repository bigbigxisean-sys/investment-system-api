/* ============================================================
   英语听说训练系统 — 同步接口（挂在投资后端 /api/eng）
   不新增任何环境变量：每个同步密钥各自一行，密钥只存哈希。
   ============================================================ */
const { Router } = require('express');
const crypto = require('crypto');
const { db } = require('../db');

const router = Router();

const TABLE = 'eng_sync_state';
const IS_PG = db.mode === 'postgres';

const CAST = IS_PG ? '::jsonb' : '';

const DDL = IS_PG
  ? `CREATE TABLE IF NOT EXISTS ${TABLE} (
       id         TEXT PRIMARY KEY,
       version    INTEGER NOT NULL DEFAULT 0,
       updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
       data       JSONB
     )`
  : `CREATE TABLE IF NOT EXISTS ${TABLE} (
       id         TEXT PRIMARY KEY,
       version    INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT,
       data       TEXT
     )`;

let ensurePromise = null;
function ensureTable() {
  if (!ensurePromise) {
    /* SQLite 适配层的 query 是同步返回，Postgres 是 Promise，统一包一层 */
    ensurePromise = Promise.resolve()
      .then(() => db.query(DDL))
      .catch(e => {
        ensurePromise = null;
        throw e;
      });
  }
  return ensurePromise;
}

function rowId(key) {
  return 'eng_' + crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 40);
}

function parseData(v) {
  if (v == null) return null;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (e) { return null; }
  }
  return v;
}

async function readRow(id) {
  const { rows } = await db.query(`SELECT version, updated_at, data FROM ${TABLE} WHERE id = $1`, [id]);
  if (!rows.length) return null;
  const r = rows[0];
  return { version: Number(r.version), updatedAt: r.updated_at, data: parseData(r.data) };
}

/* 鉴权：同步密钥只做长度校验，具体数据按密钥哈希分区 */
router.use((req, res, next) => {
  if (req.path === '/ping') return next();
  const key = req.headers['x-sync-key'];
  if (!key || String(key).length < 8) {
    return res.status(401).json({ error: '缺少或过短的同步密钥（至少 8 位）' });
  }
  req.engRow = rowId(key);
  next();
});

router.get('/ping', (req, res) => {
  res.json({ ok: true, service: 'eng-sync', storage: db.mode });
});

router.get('/state', async (req, res) => {
  try {
    await ensureTable();
    const row = await readRow(req.engRow);
    if (!row || row.data == null) return res.status(204).end();
    res.json({ version: row.version, updatedAt: row.updatedAt, data: row.data });
  } catch (e) {
    console.error('eng GET /state', e);
    res.status(500).json({ error: e.message });
  }
});

router.put('/state', async (req, res) => {
  try {
    await ensureTable();
    const body = req.body || {};
    const data = body.data;
    const base = Number.isInteger(body.baseVersion) ? body.baseVersion : 0;
    if (!data || typeof data !== 'object' || !data.profile) {
      return res.status(400).json({ error: 'data 缺失或格式不对（需要 profile 字段）' });
    }
    const payload = JSON.stringify(data);
    const now = new Date().toISOString();

    if (base === 0) {
      const created = await insertIfAbsent(req.engRow, payload, now);
      if (!created) {
        const cur = await readRow(req.engRow);
        return res.status(409).json({
          error: 'conflict',
          version: cur ? cur.version : 0,
          updatedAt: cur ? cur.updatedAt : null,
          data: cur ? cur.data : null
        });
      }
      return res.json({ ok: true, version: 1, updatedAt: now });
    }

    const out = await db.query(
      `UPDATE ${TABLE} SET version = version + 1, updated_at = $1, data = $2${CAST} WHERE id = $3 AND version = $4`,
      [now, payload, req.engRow, base]
    );
    const changed = out && (out.rowCount != null ? out.rowCount : 1);
    if (!changed) {
      const cur = await readRow(req.engRow);
      return res.status(409).json({
        error: 'conflict',
        version: cur ? cur.version : 0,
        updatedAt: cur ? cur.updatedAt : null,
        data: cur ? cur.data : null
      });
    }
    return res.json({ ok: true, version: base + 1, updatedAt: now });
  } catch (e) {
    console.error('eng PUT /state', e);
    res.status(500).json({ error: e.message });
  }
});

async function insertIfAbsent(id, payload, now) {
  const existing = await readRow(id);
  if (existing) return false;
  try {
    await db.query(
      `INSERT INTO ${TABLE} (id, version, updated_at, data) VALUES ($1, 1, $2, $3${CAST})`,
      [id, now, payload]
    );
    return true;
  } catch (e) {
    /* 唯一键冲突 = 另一端刚刚插入 */
    return false;
  }
}

module.exports = router;
