/* ============================================================
   鉴权与限流工具
   - 所有需要登录的接口统一用 requireAuth / requireAdmin
   - 登录失败按 IP+用户名 计数，10 分钟 8 次后 429
   ============================================================ */
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'investment-system-jwt-secret';

function getAuthUser(req) {
  const header = req.headers.authorization || '';
  const raw = header.startsWith('Bearer ') ? header.slice(7) : header;
  if (!raw) return null;
  try {
    return jwt.verify(raw, JWT_SECRET);
  } catch (e) {
    return null;
  }
}

function requireAuth(req, res, next) {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ ok: false, error: '请先登录' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ ok: false, error: '请先登录' });
  if (user.role !== 'admin') return res.status(403).json({ ok: false, error: '仅管理员可用' });
  req.user = user;
  next();
}

/* ---------- 登录失败限流（内存，单实例足够）---------- */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILS = 8;
const fails = new Map();

function keyOf(req) {
  const ip = req.ip || (req.connection && req.connection.remoteAddress) || '?';
  const name = String((req.body && req.body.username) || '').trim().toLowerCase();
  return ip + '|' + name;
}

function prune() {
  const now = Date.now();
  for (const [k, v] of fails) {
    if (now - v.first > WINDOW_MS) fails.delete(k);
  }
}

function loginBlocked(req) {
  prune();
  const rec = fails.get(keyOf(req));
  return !!(rec && rec.count >= MAX_FAILS);
}

function loginFail(req) {
  prune();
  const k = keyOf(req);
  const rec = fails.get(k);
  if (!rec || Date.now() - rec.first > WINDOW_MS) fails.set(k, { count: 1, first: Date.now() });
  else rec.count++;
}

function loginOk(req) {
  fails.delete(keyOf(req));
}

module.exports = { getAuthUser, requireAuth, requireAdmin, loginBlocked, loginFail, loginOk };
