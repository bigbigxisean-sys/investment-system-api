const express = require('express');
const cors = require('cors');
const { requireAdmin } = require('./guard');

const app = express();
const PORT = process.env.PORT || 3000;

/* Render/Cloudflare 在前面，取真实客户端 IP 用于登录限流 */
app.set('trust proxy', true);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));

// Routes
const authRoutes = require('./routes/auth');
const invRoutes = require('./routes/investments');
const adminRoutes = require('./routes/admin');
const engRoutes = require('./routes/eng');

app.use('/api/auth', authRoutes);
app.use('/api/investments', invRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/eng', engRoutes);   // 英语听说训练系统同步（独立密钥分区）

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// Debug: check DB status and reseed if needed —— 仅管理员
app.post('/api/debug/reseed', requireAdmin, async (req, res) => {
  try {
    const { db, initDb } = require('./db');
    // Re-initialize (recreates tables + seeds)
    await initDb();
    res.json({ ok: true, message: 'Database re-initialized and users seeded' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Debug: check DB status —— 仅管理员
app.get('/api/debug/status', requireAdmin, async (req, res) => {
  try {
    const { db } = require('./db');
    const mode = db.mode || 'unknown';
    let userCount = 0, invCount = 0, retCount = 0;
    try {
      const { rows: u } = await db.query('SELECT COUNT(*) as cnt FROM users');
      userCount = u[0].cnt;
    } catch(e) { /* table not exist */ }
    try {
      const { rows: i } = await db.query('SELECT COUNT(*) as cnt FROM investments');
      invCount = i[0].cnt;
    } catch(e) { /* table not exist */ }
    res.json({ ok: true, mode, userCount: Number(userCount), invCount: Number(invCount) });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ ok: false, error: '服务器内部错误' });
});

// Init DB then start
const { initDb } = require('./db');
initDb().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ Investment System API running on port ${PORT}`);
  });
}).catch(err => {
  console.error('Failed to init database:', err);
  process.exit(1);
});
