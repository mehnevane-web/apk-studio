require('dotenv').config();
const express = require('express'), helmet = require('helmet'), cookieParser = require('cookie-parser'),
  rateLimit = require('express-rate-limit'), multer = require('multer'), bcrypt = require('bcryptjs'),
  jwt = require('jsonwebtoken'), crypto = require('crypto'), path = require('path'), fs = require('fs'), AdmZip = require('adm-zip');
const db = require('./lib/db'), mail = require('./lib/mail'), { PLANS } = require('./lib/plans');
const builder = require('./lib/builder');
const { enqueue, BUILDS, PROJECTS, ALLOWED_PERMS } = builder;

const PORT = +process.env.PORT || 3000, BASE = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const SECRET = process.env.JWT_SECRET || (console.warn('⚠ JWT_SECRET غير محدد: تم توليد مفتاح مؤقت'), crypto.randomBytes(32).toString('hex'));
const STRIPE = process.env.STRIPE_SECRET_KEY, WHSEC = process.env.STRIPE_WEBHOOK_SECRET;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const id = () => crypto.randomUUID();
const app = express();
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: {
  defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'", 'https:'], styleSrc: ["'self'", "'unsafe-inline'", 'https:'],
  imgSrc: ["'self'", 'data:', 'https:'], connectSrc: ["'self'", 'https:'], frameSrc: ['https:'], fontSrc: ["'self'", 'https:', 'data:']
} } }));
app.use(cookieParser());

// ---------- Stripe webhook (يحتاج raw body) ----------
app.post('/api/stripe/webhook', express.raw({ type: '*/*' }), (req, res) => {
  try {
    const sig = Object.fromEntries((req.headers['stripe-signature'] || '').split(',').map(x => x.split('=')));
    const exp = crypto.createHmac('sha256', WHSEC || '').update(`${sig.t}.${req.body}`).digest('hex');
    if (!WHSEC || !sig.v1 || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(sig.v1))) return res.sendStatus(400);
    const ev = JSON.parse(req.body), o = ev.data.object;
    if (ev.type === 'checkout.session.completed') {
      const u = db.users.find(x => x.id === o.client_reference_id);
      if (u && PLANS[o.metadata?.plan]) { u.plan = o.metadata.plan; u.planExpires = null; u.stripeCustomer = o.customer; db.save(); }
    } else if (ev.type === 'customer.subscription.deleted') {
      const u = db.users.find(x => x.stripeCustomer === o.customer); if (u) { u.plan = 'free'; db.save(); }
    }
    res.json({ received: true });
  } catch { res.sendStatus(400); }
});

app.use(express.json({ limit: '100kb' }));
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'محاولات كثيرة، حاول لاحقاً' } });
const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const err = (res, code, msg) => res.status(code).json({ error: msg });

// ---------- Auth helpers ----------
const pub = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, plan: u.plan, createdAt: u.createdAt, verified: !!u.verified, verifyRequest: !!u.verifyRequest, owner: !!u.owner, planExpires: u.planExpires || null });
function setCookie(res, u) {
  const t = jwt.sign({ id: u.id }, SECRET, { expiresIn: '14d' });
  res.cookie('token', t, { httpOnly: true, sameSite: 'strict', secure: BASE.startsWith('https'), maxAge: 14 * 864e5 });
}
function auth(req, res, next) {
  try {
    const u = db.users.find(x => x.id === jwt.verify(req.cookies.token, SECRET).id);
    if (!u || u.banned) throw 0;
    if (u.planExpires && u.planExpires < Date.now() && u.plan !== 'free') { u.plan = 'free'; u.planExpires = null; db.save(); } // انتهاء الاشتراك
    req.user = u; next();
  } catch { err(res, 401, 'يرجى تسجيل الدخول'); }
}
const admin = (req, res, next) => req.user.role === 'admin' ? next() : err(res, 403, 'غير مصرح');
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length < 255;

app.post('/api/register', authLimiter, async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || name.length > 60) return err(res, 400, 'الاسم مطلوب');
  if (!validEmail(email || '')) return err(res, 400, 'بريد غير صالح');
  if (!password || password.length < 8) return err(res, 400, 'كلمة المرور 8 أحرف على الأقل');
  const em = email.toLowerCase();
  if (db.users.some(u => u.email === em)) return err(res, 409, 'البريد مسجل مسبقاً');
  const u = { id: id(), name: name.trim(), email: em, hash: await bcrypt.hash(password, 11), plan: 'free', createdAt: Date.now(),
    role: (!db.users.length || em === (process.env.ADMIN_EMAIL || '').toLowerCase()) ? 'admin' : 'user' };
  db.users.push(u); db.save(); setCookie(res, u); res.json(pub(u));
});
app.post('/api/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  const u = db.users.find(x => x.email === String(email || '').toLowerCase());
  if (!u || !(await bcrypt.compare(String(password || ''), u.hash))) return err(res, 401, 'بيانات الدخول غير صحيحة');
  if (u.banned) return err(res, 403, 'الحساب موقوف');
  setCookie(res, u); res.json(pub(u));
});
app.post('/api/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(pub(req.user)));

app.post('/api/forgot', authLimiter, async (req, res) => {
  const u = db.users.find(x => x.email === String(req.body?.email || '').toLowerCase());
  if (u) {
    const token = crypto.randomBytes(32).toString('hex');
    db.resets = db.resets.filter(r => r.userId !== u.id && r.exp > Date.now());
    db.resets.push({ userId: u.id, hash: sha(token), exp: Date.now() + 3600e3 }); db.save();
    const link = `${BASE}/?reset=${token}`;
    mail.send(u.email, 'استعادة كلمة المرور', `<p>مرحباً ${u.name}،</p><p>اضغط الرابط لتعيين كلمة مرور جديدة (صالح لساعة):</p><p><a href="${link}">${link}</a></p><p>إن لم تطلب ذلك تجاهل الرسالة.</p>`).catch(e => console.error('mail', e.message));
  }
  res.json({ ok: true }); // نفس الرد دائماً لمنع كشف الحسابات
});
app.post('/api/reset', authLimiter, async (req, res) => {
  const { token, password } = req.body || {};
  if (!password || password.length < 8) return err(res, 400, 'كلمة المرور 8 أحرف على الأقل');
  const r = db.resets.find(x => x.hash === sha(String(token || '')) && x.exp > Date.now());
  if (!r) return err(res, 400, 'الرابط غير صالح أو منتهي');
  const u = db.users.find(x => x.id === r.userId); u.hash = await bcrypt.hash(password, 11);
  db.resets = db.resets.filter(x => x !== r); db.save(); res.json({ ok: true });
});
app.post('/api/account', auth, async (req, res) => {
  const { name, oldPassword, newPassword } = req.body || {};
  if (name) req.user.name = String(name).slice(0, 60);
  if (newPassword) {
    if (newPassword.length < 8) return err(res, 400, 'كلمة المرور 8 أحرف على الأقل');
    if (!(await bcrypt.compare(String(oldPassword || ''), req.user.hash))) return err(res, 400, 'كلمة المرور الحالية خاطئة');
    req.user.hash = await bcrypt.hash(newPassword, 11);
  }
  db.save(); res.json(pub(req.user));
});

// ---------- Public ----------
app.get('/api/public', (req, res) => res.json({ plans: PLANS, siteAdCode: db.settings.siteAdCode || '', permissions: ALLOWED_PERMS, stripe: !!STRIPE, bank: !!(db.settings.bank?.accounts || []).some(a => a.active) }));

// ---------- Projects ----------
const DEF = { name: 'My App', packageId: '', version: '1.0.0', versionCode: 1, orientation: 'default', fullscreen: false, themeColor: '#0d6efd', bg: '#ffffff', permissions: [], adsCode: '', cleartext: true };
function saveSource(pid, file) {
  const dir = path.join(PROJECTS, pid, 'www'), tmp = dir + '.new';
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
  const n = file.originalname.toLowerCase();
  if (n.endsWith('.zip')) {
    const entries = new AdmZip(file.buffer).getEntries().filter(e => !e.isDirectory && !e.entryName.startsWith('__MACOSX'));
    const names = entries.map(e => e.entryName.replace(/\\/g, '/'));
    const tops = new Set(names.map(x => x.split('/')[0]));
    const strip = tops.size === 1 && names.every(x => x.includes('/')) ? [...tops][0] + '/' : '';
    let total = 0;
    for (const e of entries) {
      const rel = e.entryName.replace(/\\/g, '/').slice(strip.length), out = path.resolve(tmp, rel);
      if (!out.startsWith(path.resolve(tmp) + path.sep)) continue; // حماية Zip-Slip
      if ((total += e.header.size) > 200 * 1024 * 1024) throw new Error('حجم المشروع بعد الفك كبير جداً');
      fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, e.getData());
    }
  } else if (/\.html?$/.test(n)) fs.writeFileSync(path.join(tmp, 'index.html'), file.buffer);
  else throw new Error('ارفع ملف ZIP أو HTML فقط');
  if (!fs.existsSync(path.join(tmp, 'index.html'))) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('لا يوجد index.html في جذر المشروع'); }
  fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
}
const mine = (req, res) => { const p = db.projects.find(x => x.id === req.params.id && x.userId === req.user.id); if (!p) err(res, 404, 'غير موجود'); return p; };

app.get('/api/projects', auth, (req, res) => res.json(db.projects.filter(p => p.userId === req.user.id).map(p => ({ ...p, hasIcon: fs.existsSync(path.join(PROJECTS, p.id, 'icon.png')) }))));
app.post('/api/projects', auth, up.single('file'), (req, res) => {
  const plan = PLANS[req.user.plan] || PLANS.free;
  if (db.projects.filter(p => p.userId === req.user.id).length >= plan.projects) return err(res, 402, 'وصلت للحد الأقصى للمشاريع في خطتك');
  if (!req.file) return err(res, 400, 'اختر ملفاً');
  const pid = id();
  try { saveSource(pid, req.file); } catch (e) { fs.rmSync(path.join(PROJECTS, pid), { recursive: true, force: true }); return err(res, 400, e.message); }
  const name = String(req.body.name || 'My App').slice(0, 50);
  const p = { id: pid, userId: req.user.id, createdAt: Date.now(), settings: { ...DEF, name, packageId: `com.apkstudio.app${pid.slice(0, 8).replace(/-/g, '')}` } };
  db.projects.push(p); db.save(); res.json(p);
});
app.put('/api/projects/:id', auth, (req, res) => {
  const p = mine(req, res); if (!p) return;
  const b = req.body || {}, s = p.settings;
  if (b.name !== undefined) s.name = String(b.name).trim().slice(0, 50) || s.name;
  if (b.packageId !== undefined) { if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(b.packageId) || b.packageId.length > 80) return err(res, 400, 'Package ID غير صالح مثال: com.mysite.app'); s.packageId = b.packageId; }
  if (b.version !== undefined) { if (!/^\d+(\.\d+){0,3}$/.test(b.version)) return err(res, 400, 'رقم الإصدار غير صالح'); s.version = b.version; }
  if (b.versionCode !== undefined) s.versionCode = Math.max(1, Math.min(2e9, parseInt(b.versionCode) || 1));
  if (b.orientation !== undefined && ['default', 'portrait', 'landscape'].includes(b.orientation)) s.orientation = b.orientation;
  for (const k of ['themeColor', 'bg']) if (b[k] !== undefined && /^#[0-9a-fA-F]{6}$/.test(b[k])) s[k] = b[k];
  for (const k of ['fullscreen', 'cleartext']) if (b[k] !== undefined) s[k] = !!b[k];
  if (Array.isArray(b.permissions)) s.permissions = b.permissions.filter(x => ALLOWED_PERMS.includes(x));
  if (b.adsCode !== undefined) s.adsCode = String(b.adsCode).slice(0, 8000);
  db.save(); res.json(p);
});
app.post('/api/projects/:id/source', auth, up.single('file'), (req, res) => {
  const p = mine(req, res); if (!p) return; if (!req.file) return err(res, 400, 'اختر ملفاً');
  try { saveSource(p.id, req.file); res.json({ ok: true }); } catch (e) { err(res, 400, e.message); }
});
app.post('/api/projects/:id/icon', auth, up.single('file'), (req, res) => {
  const p = mine(req, res); if (!p) return;
  const f = req.file; if (!f || f.size > 2e6 || f.buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return err(res, 400, 'ارفع صورة PNG بحجم أقل من 2MB (يفضل 512×512)');
  fs.writeFileSync(path.join(PROJECTS, p.id, 'icon.png'), f.buffer); res.json({ ok: true });
});
app.get('/api/projects/:id/icon', auth, (req, res) => {
  const p = mine(req, res); if (!p) return; const f = path.join(PROJECTS, p.id, 'icon.png');
  fs.existsSync(f) ? res.sendFile(f) : res.sendStatus(404);
});
app.delete('/api/projects/:id', auth, (req, res) => {
  const p = mine(req, res); if (!p) return;
  for (const b of db.builds.filter(b => b.projectId === p.id)) fs.rmSync(path.join(BUILDS, b.id), { recursive: true, force: true });
  db.builds = db.builds.filter(b => b.projectId !== p.id); db.projects = db.projects.filter(x => x !== p);
  db.likes = db.likes.filter(l => l.projectId !== p.id); db.reports = db.reports.filter(r => r.projectId !== p.id);
  fs.rmSync(path.join(PROJECTS, p.id), { recursive: true, force: true }); db.save(); res.json({ ok: true });
});

// ---------- Builds ----------
const monthUsage = uid => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return db.builds.filter(b => b.userId === uid && b.createdAt >= d.getTime()).length; };
const bpub = b => ({ id: b.id, projectId: b.projectId, status: b.status, createdAt: b.createdAt, finishedAt: b.finishedAt, apk: !!b.apk, sourceZip: !!b.sourceZip, log: b.log, version: b.version });
app.post('/api/projects/:id/build', auth, (req, res) => {
  const p = mine(req, res); if (!p) return;
  const plan = PLANS[req.user.plan] || PLANS.free;
  if (monthUsage(req.user.id) >= plan.builds) return err(res, 402, 'استهلكت حد البناء الشهري، رقِّ خطتك');
  if (db.builds.some(b => b.projectId === p.id && ['queued', 'building'].includes(b.status))) return err(res, 409, 'يوجد بناء قيد التنفيذ');
  const b = { id: id(), projectId: p.id, userId: req.user.id, status: 'queued', log: '', createdAt: Date.now(), version: p.settings.version };
  db.builds.push(b); db.save(); enqueue(b.id); res.json(bpub(b));
});
app.get('/api/projects/:id/builds', auth, (req, res) => {
  const p = mine(req, res); if (!p) return;
  res.json(db.builds.filter(b => b.projectId === p.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 20).map(bpub));
});
app.get('/api/usage', auth, (req, res) => res.json({ used: monthUsage(req.user.id), limit: (PLANS[req.user.plan] || PLANS.free).builds }));
function dl(file, name) {
  return (req, res) => {
    const b = db.builds.find(x => x.id === req.params.id && x.userId === req.user.id);
    const f = b && path.join(BUILDS, b.id, file);
    if (!b || !fs.existsSync(f)) return err(res, 404, 'الملف غير متوفر');
    const p = db.projects.find(x => x.id === b.projectId);
    res.download(f, `${(p?.settings.name || 'app').replace(/[^\w\u0600-\u06FF-]+/g, '_')}-${b.version}${name}`);
  };
}
app.get('/api/builds/:id/apk', auth, dl('app.apk', '.apk'));
app.get('/api/builds/:id/source', auth, dl('cordova-project.zip', '-cordova.zip'));

// ---------- Payments (Stripe Checkout) ----------
app.post('/api/checkout', auth, async (req, res) => {
  const plan = PLANS[req.body?.plan];
  if (!plan || !plan.price) return err(res, 400, 'خطة غير صالحة');
  if (!STRIPE) return err(res, 501, 'الدفع غير مفعّل: أضف STRIPE_SECRET_KEY أو فعّل الخطة يدوياً من لوحة المدير');
  const f = new URLSearchParams({ mode: 'subscription', client_reference_id: req.user.id, customer_email: req.user.email,
    'metadata[plan]': req.body.plan, success_url: `${BASE}/#/plans?paid=1`, cancel_url: `${BASE}/#/plans`,
    'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': String(plan.price * 100),
    'line_items[0][price_data][recurring][interval]': 'month', 'line_items[0][price_data][product_data][name]': `APK Studio – ${plan.name}` });
  try {
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', { method: 'POST', headers: { Authorization: `Bearer ${STRIPE}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: f });
    const j = await r.json(); if (!r.ok) return err(res, 502, j.error?.message || 'خطأ من Stripe');
    res.json({ url: j.url });
  } catch { err(res, 502, 'تعذر الاتصال بـ Stripe'); }
});

// ---------- Admin ----------
app.get('/api/admin/stats', auth, admin, (req, res) => {
  const paid = db.users.filter(u => u.plan !== 'free');
  res.json({ pending: db.projects.filter(p => p.published && p.status === 'pending').length, users: db.users.length, projects: db.projects.length, builds: db.builds.length, done: db.builds.filter(b => b.status === 'done').length,
    failed: db.builds.filter(b => b.status === 'failed').length, paid: paid.length, mrr: paid.reduce((s, u) => s + (PLANS[u.plan]?.price || 0), 0) });
});
app.get('/api/admin/users', auth, admin, (req, res) => res.json(db.users.map(u => ({ ...pub(u), banned: !!u.banned, projects: db.projects.filter(p => p.userId === u.id).length, builds: db.builds.filter(b => b.userId === u.id).length }))));
app.post('/api/admin/users/:id', auth, admin, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id); if (!u) return err(res, 404, 'غير موجود');
  if (u.owner && (req.body.banned || req.body.role === 'user' || req.body.verified === false)) return err(res, 403, 'حساب المالك محمي');
  if (u.id === req.user.id && (req.body.banned || req.body.role === 'user')) return err(res, 400, 'لا يمكنك تقييد نفسك');
  if (PLANS[req.body.plan]) { u.plan = req.body.plan; u.planExpires = null; }
  if (['user', 'admin'].includes(req.body.role)) u.role = req.body.role;
  if (req.body.banned !== undefined) u.banned = !!req.body.banned;
  if (req.body.verified !== undefined) { u.verified = !!req.body.verified; u.verifyRequest = false; }
  db.save(); res.json({ ok: true });
});
app.get('/api/admin/settings', auth, admin, (req, res) => res.json(db.settings));
app.put('/api/admin/settings', auth, admin, (req, res) => {
  for (const k of ['siteAdCode', 'platformAdCode']) if (req.body[k] !== undefined) db.settings[k] = String(req.body[k]).slice(0, 8000);
  db.save(); res.json(db.settings);
});


// ---------- المتجر والتواصل (نشر، إعجابات، متابعة، توثيق) ----------
const CATS = ['games', 'tools', 'education', 'shopping', 'social', 'entertainment', 'other'];
const optAuth = (req, res, next) => { try { const u = db.users.find(x => x.id === jwt.verify(req.cookies.token, SECRET).id); if (u && !u.banned) req.user = u; } catch {} next(); };
const latestApk = pid => db.builds.filter(b => b.projectId === pid && b.apk).sort((a, b) => b.createdAt - a.createdAt)[0];
const modBuild = p => db.builds.find(b => b.id === p.approvedBuildId && b.apk) || latestApk(p.id);
const visible = p => { const u = db.users.find(x => x.id === p.userId); return p.published && (p.status || 'approved') === 'approved' && u && !u.banned && modBuild(p); };
const likesOf = pid => db.likes.filter(l => l.projectId === pid).length;
function card(p, me) {
  const u = db.users.find(x => x.id === p.userId), b = modBuild(p);
  return { id: p.id, name: p.settings.name, version: b?.version || p.settings.version, description: p.description || '', category: p.category || 'other',
    author: { id: u.id, name: u.name, verified: !!u.verified, gold: !!u.owner }, likes: likesOf(p.id), liked: !!me && db.likes.some(l => l.projectId === p.id && l.userId === me.id),
    downloads: p.downloads || 0, publishedAt: p.publishedAt || 0, hasIcon: fs.existsSync(path.join(PROJECTS, p.id, 'icon.png')) };
}
app.put('/api/projects/:id/publish', auth, (req, res) => {
  const p = mine(req, res); if (!p) return;
  if (req.body?.published === false) { p.published = false; p.status = null; db.save(); return res.json(p); }
  const desc = String(req.body?.description || '').trim().slice(0, 300);
  if (desc.length < 10) return err(res, 400, 'اكتب وصفاً لا يقل عن 10 أحرف');
  if (!latestApk(p.id)) return err(res, 400, 'ابنِ APK بنجاح أولاً قبل النشر');
  p.description = desc; p.category = CATS.includes(req.body.category) ? req.body.category : 'other';
  p.published = true; p.publishedAt = p.publishedAt || Date.now(); p.rejectReason = '';
  if (req.user.role === 'admin') { p.status = 'approved'; p.approvedBuildId = latestApk(p.id).id; } else p.status = 'pending';
  db.save(); res.json(p);
});
app.get('/api/store', optAuth, (req, res) => {
  const q = String(req.query.q || '').toLowerCase().slice(0, 60), cat = req.query.cat, sort = req.query.sort;
  const fol = req.user && req.query.following === '1' ? new Set(db.follows.filter(f => f.followerId === req.user.id).map(f => f.followingId)) : null;
  const list = db.projects.filter(visible)
    .filter(p => (!q || `${p.settings.name} ${p.description || ''}`.toLowerCase().includes(q)) && (!cat || p.category === cat) && (!fol || fol.has(p.userId)))
    .map(p => card(p, req.user));
  list.sort(sort === 'likes' ? (a, b) => b.likes - a.likes : sort === 'downloads' ? (a, b) => b.downloads - a.downloads : (a, b) => b.publishedAt - a.publishedAt);
  res.json(list.slice(0, 60));
});
const pubApp = (req, res) => { const p = db.projects.find(x => x.id === req.params.id); if (!p || !visible(p)) { err(res, 404, 'غير موجود'); return null; } return p; };
app.get('/api/store/:id/icon', (req, res) => { const p = pubApp(req, res); if (!p) return; const f = path.join(PROJECTS, p.id, 'icon.png'); fs.existsSync(f) ? res.sendFile(f) : res.sendStatus(404); });
app.get('/api/store/:id/download', rateLimit({ windowMs: 60e3, limit: 30 }), (req, res) => {
  const p = pubApp(req, res); if (!p) return; const b = modBuild(p), f = path.join(BUILDS, b.id, 'app.apk');
  if (!fs.existsSync(f)) return err(res, 404, 'الملف غير متوفر');
  p.downloads = (p.downloads || 0) + 1; db.save();
  res.download(f, `${p.settings.name.replace(/[^\w\u0600-\u06FF-]+/g, '_')}-${b.version}.apk`);
});
app.post('/api/store/:id/like', auth, (req, res) => {
  const p = pubApp(req, res); if (!p) return;
  const i = db.likes.findIndex(l => l.projectId === p.id && l.userId === req.user.id);
  i >= 0 ? db.likes.splice(i, 1) : db.likes.push({ projectId: p.id, userId: req.user.id, at: Date.now() });
  db.save(); res.json({ liked: i < 0, likes: likesOf(p.id) });
});
app.post('/api/store/:id/report', auth, (req, res) => {
  const p = pubApp(req, res); if (!p) return;
  if (!db.reports.some(r => r.projectId === p.id && r.userId === req.user.id))
    db.reports.push({ projectId: p.id, userId: req.user.id, reason: String(req.body?.reason || '').slice(0, 300), at: Date.now() });
  db.save(); res.json({ ok: true });
});
app.get('/api/users/:id', optAuth, (req, res) => {
  const u = db.users.find(x => x.id === req.params.id); if (!u || u.banned) return err(res, 404, 'غير موجود');
  const apps = db.projects.filter(p => p.userId === u.id && visible(p)).map(p => card(p, req.user));
  res.json({ id: u.id, name: u.name, verified: !!u.verified, gold: !!u.owner, joined: u.createdAt,
    followers: db.follows.filter(f => f.followingId === u.id).length, following: db.follows.filter(f => f.followerId === u.id).length,
    likes: apps.reduce((s, a) => s + a.likes, 0), isMe: req.user?.id === u.id,
    isFollowing: !!req.user && db.follows.some(f => f.followerId === req.user.id && f.followingId === u.id), apps });
});
app.post('/api/users/:id/follow', auth, (req, res) => {
  const t = db.users.find(x => x.id === req.params.id); if (!t) return err(res, 404, 'غير موجود');
  if (t.id === req.user.id) return err(res, 400, 'لا يمكنك متابعة نفسك');
  const i = db.follows.findIndex(f => f.followerId === req.user.id && f.followingId === t.id);
  i >= 0 ? db.follows.splice(i, 1) : db.follows.push({ followerId: req.user.id, followingId: t.id, at: Date.now() });
  db.save(); res.json({ following: i < 0 });
});
app.post('/api/verify-request', auth, (req, res) => {
  if (req.user.verified) return err(res, 400, 'حسابك موثّق بالفعل');
  if (!db.projects.some(p => p.userId === req.user.id && visible(p))) return err(res, 400, 'انشر تطبيقاً واحداً على الأقل قبل طلب التوثيق');
  req.user.verifyRequest = true; db.save(); res.json({ ok: true });
});
app.get('/api/admin/reports', auth, admin, (req, res) => {
  const out = db.projects.filter(p => p.published).map(p => ({ p, r: db.reports.filter(x => x.projectId === p.id) })).filter(x => x.r.length)
    .map(({ p, r }) => ({ id: p.id, name: p.settings.name, author: db.users.find(u => u.id === p.userId)?.name, count: r.length, reasons: r.slice(-3).map(x => x.reason) }));
  res.json(out.sort((a, b) => b.count - a.count));
});
app.post('/api/admin/projects/:id/unpublish', auth, admin, (req, res) => {
  const p = db.projects.find(x => x.id === req.params.id); if (!p) return err(res, 404, 'غير موجود');
  p.published = false; db.reports = db.reports.filter(r => r.projectId !== p.id); db.save(); res.json({ ok: true });
});


// ---------- مراجعة التطبيقات (للمدير/المالك) ----------
function wipeProject(p) {
  for (const b of db.builds.filter(b => b.projectId === p.id)) fs.rmSync(path.join(BUILDS, b.id), { recursive: true, force: true });
  db.builds = db.builds.filter(b => b.projectId !== p.id); db.likes = db.likes.filter(l => l.projectId !== p.id);
  db.reports = db.reports.filter(r => r.projectId !== p.id); db.projects = db.projects.filter(x => x !== p);
  fs.rmSync(path.join(PROJECTS, p.id), { recursive: true, force: true }); db.save();
}
const appRow = p => {
  const u = db.users.find(x => x.id === p.userId) || {}, b = latestApk(p.id);
  return { id: p.id, name: p.settings.name, description: p.description || '', category: p.category || 'other', status: p.status || 'approved', rejectReason: p.rejectReason || '',
    author: { id: u.id, name: u.name, verified: !!u.verified, gold: !!u.owner }, version: b?.version || p.settings.version, hasApk: !!b, likes: likesOf(p.id), downloads: p.downloads || 0,
    reports: db.reports.filter(r => r.projectId === p.id).length, publishedAt: p.publishedAt || 0, hasIcon: fs.existsSync(path.join(PROJECTS, p.id, 'icon.png')) };
};
const appById = (req, res) => { const p = db.projects.find(x => x.id === req.params.id); if (!p) err(res, 404, 'غير موجود'); return p; };
app.get('/api/admin/apps', auth, admin, (req, res) => {
  const st = req.query.status; let l = db.projects.filter(p => p.published);
  if (st && st !== 'all') l = l.filter(p => (p.status || 'approved') === st);
  res.json(l.sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)).map(appRow));
});
app.get('/api/admin/apps/:id/apk', auth, admin, (req, res) => {
  const p = appById(req, res); if (!p) return; const b = latestApk(p.id), f = b && path.join(BUILDS, b.id, 'app.apk');
  f && fs.existsSync(f) ? res.download(f, `${p.id}.apk`) : err(res, 404, 'لا يوجد APK');
});
app.post('/api/admin/apps/:id/approve', auth, admin, (req, res) => {
  const p = appById(req, res); if (!p) return; const b = latestApk(p.id); if (!b) return err(res, 400, 'لا يوجد APK');
  p.status = 'approved'; p.approvedBuildId = b.id; p.rejectReason = ''; db.save(); res.json({ ok: true });
});
app.post('/api/admin/apps/:id/reject', auth, admin, (req, res) => {
  const p = appById(req, res); if (!p) return;
  p.status = 'rejected'; p.rejectReason = String(req.body?.reason || '').slice(0, 300); db.save(); res.json({ ok: true });
});
app.delete('/api/admin/apps/:id', auth, admin, (req, res) => { const p = appById(req, res); if (!p) return; wipeProject(p); res.json({ ok: true }); });

async function seedOwner() { // يُنشأ حساب المالك من .env (لا توجد كلمات مرور داخل الكود)
  const em = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(), pw = process.env.ADMIN_PASSWORD;
  if (!em) return;
  let u = db.users.find(x => x.email === em);
  if (!u) {
    if (!pw || pw.length < 8) return console.warn('⚠ ضع ADMIN_PASSWORD (8 أحرف+) في .env لإنشاء حساب المالك');
    u = { id: id(), name: 'المالك', email: em, hash: await bcrypt.hash(pw, 11), createdAt: Date.now() }; db.users.push(u);
    console.log('✔ تم إنشاء حساب المالك:', em);
  }
  Object.assign(u, { role: 'admin', owner: true, verified: true, verifyRequest: false, banned: false, plan: 'business' }); db.save();
}


// ---------- تفعيل الخطة بعد تأكيد الدفع ----------
function grantPlan(pay) {
  const u = db.users.find(x => x.id === pay.userId); pay.status = 'paid'; pay.paidAt = Date.now();
  if (u && !u.owner) { const base = u.plan === pay.plan && u.planExpires > Date.now() ? u.planExpires : Date.now(); u.plan = pay.plan; u.planExpires = base + 30 * 864e5; }
  db.save();
}
app.get('/api/admin/payments', auth, admin, (req, res) => res.json(db.payments.slice(-50).reverse().map(p => ({ id: p.id, email: db.users.find(u => u.id === p.userId)?.email, plan: p.plan, amount: p.amount, status: p.status, createdAt: p.createdAt }))));


// ---------- التحويل البنكي الدولي (IBAN / SWIFT / بنك وسيط) بأي عملة ----------
const PROOFS = path.join(db.DATA, 'proofs'); fs.mkdirSync(PROOFS, { recursive: true });
const ZERO_DEC = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XOF', 'XAF', 'PYG', 'RWF']);
const bankCfg = () => (db.settings.bank ||= { accounts: [], rates: { USD: 1 } });
const T = (v, n = 200) => String(v ?? '').trim().slice(0, n);
function priceIn(cur, usd) {
  const r = bankCfg().rates[cur]; if (!(r > 0)) return null; const v = usd * r;
  if (cur === 'IQD') return Math.ceil(v / 250) * 250;
  return ZERO_DEC.has(cur) ? Math.ceil(v) : Math.ceil(v * 100) / 100;
}
function ibanOk(s) {
  s = String(s).replace(/\s+/g, '').toUpperCase(); if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  let r = 0; for (const ch of (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => c.charCodeAt(0) - 55)) r = (r * 10 + +ch) % 97; return r === 1;
}
function cleanAccount(b, old = {}) {
  const cur = T(b.currency, 3).toUpperCase(); if (!/^[A-Z]{3}$/.test(cur)) throw new Error('رمز العملة 3 أحرف مثل USD');
  const iban = T(b.iban, 40).replace(/\s+/g, '').toUpperCase();
  if (iban && !ibanOk(iban)) throw new Error('رقم IBAN غير صحيح (فشل التحقق من الرقم)');
  if (!T(b.beneficiary)) throw new Error('اسم المستفيد مطلوب');
  if (!iban && !T(b.accountNumber)) throw new Error('أدخل IBAN أو رقم الحساب');
  const sw = v => T(v, 11).toUpperCase().replace(/\s/g, '');
  return { id: old.id || id(), currency: cur, label: T(b.label, 60), beneficiary: T(b.beneficiary), iban, accountNumber: T(b.accountNumber, 40), routing: T(b.routing, 30),
    swift: sw(b.swift), bankName: T(b.bankName), bankAddress: T(b.bankAddress, 300), country: T(b.country, 60),
    intermediary: { name: T(b.imName), swift: sw(b.imSwift), account: T(b.imAccount, 40), address: T(b.imAddress, 300) }, instructions: T(b.instructions, 500), active: b.active !== false };
}
const planPrices = cur => Object.fromEntries(Object.entries(PLANS).filter(([, p]) => p.price).map(([k, p]) => [k, priceIn(cur, p.price)]));
app.get('/api/bank/options', auth, (req, res) => res.json(bankCfg().accounts.filter(a => a.active).map(a => ({ ...a, prices: planPrices(a.currency) })).filter(a => Object.values(a.prices).every(v => v !== null))));
const bview = p => ({ id: p.id, plan: p.plan, amount: p.amount, currency: p.currency, ref: p.ref, status: p.status, createdAt: p.createdAt, account: p.account,
  senderName: p.senderName, transferRef: p.transferRef, note: p.note, rejectReason: p.rejectReason, hasProof: !!p.proofFile });
app.get('/api/bank/mine', auth, (req, res) => res.json(db.payments.filter(p => p.method === 'bank' && p.userId === req.user.id).sort((a, b) => b.createdAt - a.createdAt).slice(0, 10).map(bview)));
app.post('/api/bank/request', auth, (req, res) => {
  const plan = PLANS[req.body?.plan], acc = bankCfg().accounts.find(a => a.id === req.body?.accountId && a.active);
  if (!plan || !plan.price || !acc) return err(res, 400, 'بيانات الطلب غير صالحة');
  const amount = priceIn(acc.currency, plan.price); if (amount === null) return err(res, 400, 'لا يوجد سعر صرف لهذه العملة');
  if (db.payments.filter(p => p.method === 'bank' && p.userId === req.user.id && ['awaiting', 'submitted'].includes(p.status) && Date.now() - p.createdAt < 864e5).length >= 5) return err(res, 429, 'لديك طلبات تحويل مفتوحة كثيرة');
  const pay = { id: id(), userId: req.user.id, method: 'bank', plan: req.body.plan, accountId: acc.id, account: acc, amount, currency: acc.currency, ref: 'APK-' + crypto.randomBytes(3).toString('hex').toUpperCase(), status: 'awaiting', createdAt: Date.now() };
  db.payments.push(pay); db.save(); res.json(bview(pay));
});
app.post('/api/bank/:id/proof', auth, up.single('file'), (req, res) => {
  const pay = db.payments.find(p => p.id === req.params.id && p.userId === req.user.id && p.method === 'bank');
  if (!pay || !['awaiting', 'submitted'].includes(pay.status)) return err(res, 404, 'الطلب غير موجود أو مغلق');
  const f = req.file; let ext = null;
  if (f) {
    const h = f.buffer.subarray(0, 4).toString('hex');
    ext = h === '89504e47' ? 'png' : h.startsWith('ffd8ff') ? 'jpg' : h === '25504446' ? 'pdf' : null;
    if (!ext || f.size > 3e6) return err(res, 400, 'الإيصال: PNG أو JPG أو PDF بحجم أقل من 3MB');
  }
  const transferRef = T(req.body.transferRef, 80);
  if (!f && !transferRef) return err(res, 400, 'أدخل مرجع الحوالة أو أرفق الإيصال');
  if (f) { if (pay.proofFile) fs.rmSync(path.join(PROOFS, pay.proofFile), { force: true }); pay.proofFile = `${pay.id}.${ext}`; fs.writeFileSync(path.join(PROOFS, pay.proofFile), f.buffer); }
  Object.assign(pay, { senderName: T(req.body.senderName, 80), transferRef, note: T(req.body.note, 300), status: 'submitted', submittedAt: Date.now() });
  db.save(); res.json(bview(pay));
});
function seedBank() { // يضيف الحسابات من seed/bank.json مرة واحدة فقط (يمكنك تعديلها/حذفها بعدها من لوحة الإدارة)
  try {
    const c = bankCfg(), f = path.join(__dirname, 'seed', 'bank.json'); if (c.seedDone || !fs.existsSync(f)) return;
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const a of s.accounts || []) { c.accounts.push(cleanAccount(a)); console.log('✔ أُضيف الحساب البنكي:', a.currency); }
    for (const [k, v] of Object.entries(s.rates || {})) if (!(c.rates[k] > 0)) c.rates[k] = v;
    c.seedDone = true; db.save();
  } catch (e) { console.warn('⚠ seed/bank.json:', e.message); }
}
// إدارة: الحسابات وأسعار الصرف وتأكيد الحوالات
app.get('/api/admin/bank', auth, admin, (req, res) => res.json(bankCfg()));
app.post('/api/admin/bank/accounts', auth, admin, (req, res) => {
  try {
    const c = bankCfg(), i = c.accounts.findIndex(a => a.id === req.body?.id), acc = cleanAccount(req.body || {}, i >= 0 ? c.accounts[i] : {});
    i >= 0 ? c.accounts[i] = acc : c.accounts.push(acc); db.save(); res.json(acc);
  } catch (e) { err(res, 400, e.message); }
});
app.delete('/api/admin/bank/accounts/:id', auth, admin, (req, res) => { const c = bankCfg(); c.accounts = c.accounts.filter(a => a.id !== req.params.id); db.save(); res.json({ ok: true }); });
app.put('/api/admin/bank/rates', auth, admin, (req, res) => { // أسطر: EUR=0.92  (عدد الوحدات مقابل 1 دولار)
  const rates = { USD: 1 };
  for (const line of String(req.body?.text || '').split(/[\n,;]+/)) {
    const m = line.trim().match(/^([A-Za-z]{3})\s*[=: ]\s*([\d.]+)$/); if (!m) { if (line.trim()) return err(res, 400, 'سطر غير صالح: ' + line.trim().slice(0, 30)); continue; }
    const v = parseFloat(m[2]); if (!(v > 0) || !isFinite(v)) return err(res, 400, 'سعر غير صالح للعملة ' + m[1]); if (m[1].toUpperCase() !== 'USD') rates[m[1].toUpperCase()] = v;
  }
  bankCfg().rates = rates; db.save(); res.json(rates);
});
app.get('/api/admin/bank-payments', auth, admin, (req, res) => {
  let l = db.payments.filter(p => p.method === 'bank'); if (req.query.status !== 'all') l = l.filter(p => ['awaiting', 'submitted'].includes(p.status));
  res.json(l.sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(p => ({ ...bview(p), email: db.users.find(u => u.id === p.userId)?.email })));
});
app.get('/api/admin/bank-payments/:id/proof', auth, admin, (req, res) => {
  const p = db.payments.find(x => x.id === req.params.id && x.proofFile); p ? res.sendFile(path.join(PROOFS, p.proofFile)) : err(res, 404, 'لا يوجد إيصال');
});
app.post('/api/admin/bank-payments/:id/approve', auth, admin, (req, res) => {
  const p = db.payments.find(x => x.id === req.params.id && x.method === 'bank'); if (!p || !['awaiting', 'submitted'].includes(p.status)) return err(res, 404, 'غير متاح');
  grantPlan(p); res.json({ ok: true });
});
app.post('/api/admin/bank-payments/:id/reject', auth, admin, (req, res) => {
  const p = db.payments.find(x => x.id === req.params.id && x.method === 'bank'); if (!p || !['awaiting', 'submitted'].includes(p.status)) return err(res, 404, 'غير متاح');
  p.status = 'rejected'; p.rejectReason = T(req.body?.reason, 300); db.save(); res.json({ ok: true });
});

app.use(express.static(path.join(__dirname, 'public')));
app.use((e, req, res, next) => { console.error(e); err(res, e.code === 'LIMIT_FILE_SIZE' ? 413 : 500, e.code === 'LIMIT_FILE_SIZE' ? 'الملف كبير (الحد 50MB)' : 'خطأ في السيرفر'); });
seedOwner().then(() => { seedBank(); builder.resume(); app.listen(PORT, () => console.log(`✔ APK Studio يعمل على ${BASE}`)); });
