const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null, PUB = {}, poll = null;
const PLAN_NAMES = { free: 'مجانية', pro: 'احترافية', business: 'أعمال' };
const PERM_AR = { CAMERA: 'الكاميرا', RECORD_AUDIO: 'الميكروفون', ACCESS_FINE_LOCATION: 'الموقع الدقيق', ACCESS_COARSE_LOCATION: 'الموقع التقريبي', READ_EXTERNAL_STORAGE: 'قراءة التخزين', WRITE_EXTERNAL_STORAGE: 'كتابة التخزين', VIBRATE: 'الاهتزاز', ACCESS_NETWORK_STATE: 'حالة الشبكة', POST_NOTIFICATIONS: 'الإشعارات', WAKE_LOCK: 'إبقاء الشاشة', BLUETOOTH: 'البلوتوث' };

async function api(p, o = {}) {
  const init = { method: o.method || (o.body ? 'POST' : 'GET'), headers: {}, credentials: 'same-origin' };
  if (o.body instanceof FormData) init.body = o.body;
  else if (o.body) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(o.body); }
  const r = await fetch('/api' + p, init), j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'حدث خطأ');
  return j;
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(t._t); t._t = setTimeout(() => t.style.display = 'none', 3500); }
const guard = fn => async e => { try { await fn(e); } catch (x) { toast(x.message); } };
const form = f => Object.fromEntries(new FormData(f));
function injectAd(code, el) { // يشغّل سكربتات الإعلان (Adsterra وغيرها)
  if (!code || !el) return; const d = document.createElement('div'); d.innerHTML = code;
  d.querySelectorAll('script').forEach(o => { const n = document.createElement('script'); [...o.attributes].forEach(a => n.setAttribute(a.name, a.value)); n.text = o.text; o.replaceWith(n); });
  el.append(...d.childNodes);
}
const adBox = () => '<div class="ad" id="site-ad"></div>';
const afterRender = () => injectAd(PUB.siteAdCode, $('#site-ad'));

// ---------- Layout ----------
function layout(html, tab) {
  const nav = [['dashboard', 'مشاريعي'], ['store', 'المتجر'], ['plans', 'الخطط'], ['account', 'حسابي']];
  if (me.role === 'admin') nav.push(['admin', 'الإدارة']);
  $('#app').innerHTML = `<nav><b>📱 APK Studio</b>${nav.map(([k, v]) => `<a href="#/${k}" class="${tab === k ? 'on' : ''}">${v}</a>`).join('')}<a href="#" data-act="logout">خروج</a></nav><main>${html}${adBox()}</main>`;
  afterRender();
}

// ---------- Auth screens ----------
function authView(mode = 'login') {
  const t = new URLSearchParams(location.search).get('reset');
  let body;
  if (t) body = `<h2>تعيين كلمة مرور جديدة</h2><form data-form="reset"><input type="hidden" name="token" value="${esc(t)}"><label>كلمة المرور الجديدة</label><input type="password" name="password" minlength="8" required><button>حفظ</button></form>`;
  else if (mode === 'register') body = `<h2>إنشاء حساب</h2><form data-form="register"><label>الاسم</label><input name="name" required maxlength="60"><label>البريد</label><input type="email" name="email" required><label>كلمة المرور (8+ أحرف)</label><input type="password" name="password" minlength="8" required><button>إنشاء الحساب</button></form><p class="muted"><a href="#/login">لدي حساب</a></p>`;
  else if (mode === 'forgot') body = `<h2>نسيت كلمة المرور</h2><form data-form="forgot"><label>بريدك الإلكتروني</label><input type="email" name="email" required><button>أرسل رابط الاستعادة</button></form><p class="muted"><a href="#/login">رجوع</a></p>`;
  else body = `<h2>تسجيل الدخول</h2><form data-form="login"><label>البريد</label><input type="email" name="email" required><label>كلمة المرور</label><input type="password" name="password" required><button>دخول</button></form><p class="muted"><a href="#/forgot">نسيت كلمة المرور؟</a> · <a href="#/register">حساب جديد</a></p>`;
  $('#app').innerHTML = `<main><div class="hero"><h1>📱 APK Studio</h1><p class="muted">ارفع مشروع HTML واحصل على تطبيق أندرويد APK خلال دقائق</p></div><div class="card" style="max-width:420px;margin:auto">${body}</div>${adBox()}</main>`;
  afterRender();
}

// ---------- Dashboard ----------
async function dashboard() {
  const [ps, u] = await Promise.all([api('/projects'), api('/usage')]);
  layout(`<div class="row"><h2>مشاريعي</h2><span class="muted">البناء هذا الشهر: ${u.used}/${u.limit} · الخطة: ${PLAN_NAMES[me.plan]}</span></div>
  <div class="card"><h3>مشروع جديد</h3><form data-form="newproject"><div class="row"><div><label>اسم التطبيق</label><input name="name" required maxlength="50"></div><div><label>ملف ZIP (يحتوي index.html) أو ملف HTML</label><input type="file" name="file" accept=".zip,.html,.htm" required></div></div><button>رفع وإنشاء</button></form></div>
  <div class="grid">${ps.map(p => `<div class="card"><div class="row" style="flex-wrap:nowrap">${p.hasIcon ? `<img class="icon" src="/api/projects/${p.id}/icon">` : '<div class="icon"></div>'}<div><b>${esc(p.settings.name)}</b><div class="muted">${esc(p.settings.packageId)}<br>v${esc(p.settings.version)}</div></div></div><a class="btn" href="#/project/${p.id}">إدارة وبناء</a></div>`).join('') || '<p class="muted">لا توجد مشاريع بعد.</p>'}</div>`, 'dashboard');
}

// ---------- Project ----------
async function project(pid, tab = 'info') {
  const ps = await api('/projects'), p = ps.find(x => x.id === pid);
  if (!p) return (location.hash = '#/dashboard');
  const s = p.settings;
  const tabs = [['info', 'المعلومات'], ['look', 'المظهر'], ['perm', 'الصلاحيات'], ['ads', 'الإعلانات'], ['build', 'البناء والتحميل'], ['pub', 'النشر']];
  const fields = {
    info: `<label>اسم التطبيق</label><input name="name" value="${esc(s.name)}"><label>Package ID</label><input name="packageId" value="${esc(s.packageId)}" dir="ltr"><div class="row"><div><label>الإصدار</label><input name="version" value="${esc(s.version)}" dir="ltr"></div><div><label>Version Code</label><input type="number" name="versionCode" value="${s.versionCode}" min="1"></div></div>`,
    look: `<div class="row"><div><label>لون الشريط</label><input type="color" name="themeColor" value="${s.themeColor}"></div><div><label>لون الخلفية/السبلاش</label><input type="color" name="bg" value="${s.bg}"></div></div><label>اتجاه الشاشة</label><select name="orientation">${[['default', 'تلقائي'], ['portrait', 'عمودي'], ['landscape', 'أفقي']].map(([v, l]) => `<option value="${v}" ${s.orientation === v ? 'selected' : ''}>${l}</option>`).join('')}</select><label><input type="checkbox" name="fullscreen" ${s.fullscreen ? 'checked' : ''}> ملء الشاشة</label><label><input type="checkbox" name="cleartext" ${s.cleartext ? 'checked' : ''}> السماح بروابط http غير المشفرة</label>`,
    perm: `<div class="perms">${PUB.permissions.map(x => `<label><input type="checkbox" name="perm_${x}" ${s.permissions.includes(x) ? 'checked' : ''}> ${PERM_AR[x] || x}</label>`).join('')}</div>`,
    ads: `<p class="muted">الصق كود Adsterra (Banner / Social Bar / Popunder / Native) وسيُحقن في صفحة تطبيقك قبل &lt;/body&gt;. التزم بسياسات Adsterra وGoogle Play.</p><label>كود الإعلان</label><textarea name="adsCode" placeholder="&lt;script type='text/javascript' src='//pl00000.profitablecpmrate.com/....js'&gt;&lt;/script&gt;">${esc(s.adsCode)}</textarea>`
  };
  const head = `<div class="row"><h2>${esc(s.name)}</h2><a href="#/dashboard">← رجوع</a></div><div class="tabs">${tabs.map(([k, v]) => `<button class="${tab === k ? '' : 'sec'}" data-act="tab" data-tab="${k}" data-id="${pid}">${v}</button>`).join('')}</div>`;
  if (tab === 'pub') {
    const bs = await api(`/projects/${pid}/builds`), ok = bs.some(b => b.apk);
    layout(`${head}<div class="card"><h3>النشر في المتجر ${p.published ? `<span class="badge ${ST_CLS[p.status || 'approved']}">${ST_AR[p.status || 'approved']}</span>` : ''}</h3>${p.status === 'rejected' ? `<p class="muted">سبب الرفض: ${esc(p.rejectReason || '—')}</p>` : ''}${me.role === 'admin' ? '' : '<p class="muted">تُراجَع التطبيقات من الإدارة قبل ظهورها في المتجر.</p>'}${ok ? '' : '<p class="muted">⚠ ابنِ APK بنجاح أولاً (تبويب البناء) ليمكنك النشر.</p>'}<form data-form="publish" data-id="${pid}"><label>وصف التطبيق (10 أحرف على الأقل)</label><textarea class="rtl" name="description" maxlength="300" required>${esc(p.description || '')}</textarea><label>التصنيف</label><select name="category">${opts(CAT_AR, p.category || 'other')}</select><button value="on">${p.published ? 'تحديث وإعادة الإرسال' : me.role === 'admin' ? '🌍 نشر في المتجر' : '📨 إرسال للمراجعة'}</button> ${p.published ? '<button class="sec" value="off">إلغاء النشر</button>' : ''}</form></div>`, 'dashboard');
    return;
  }
  if (tab !== 'build') {
    layout(`${head}<div class="card"><form data-form="saveproject" data-id="${pid}" data-tab="${tab}">${fields[tab]}<button>حفظ</button></form></div>
    ${tab === 'info' ? `<div class="card"><h3>الأيقونة والملفات</h3><form data-form="icon" data-id="${pid}"><label>أيقونة PNG (512×512)</label><input type="file" name="file" accept="image/png" required><button>رفع الأيقونة</button></form><form data-form="source" data-id="${pid}"><label>استبدال ملفات المشروع (ZIP/HTML)</label><input type="file" name="file" accept=".zip,.html,.htm" required><button class="sec">استبدال</button></form></div><button class="bad" data-act="delproject" data-id="${pid}">حذف المشروع</button>` : ''}`, 'dashboard');
    return;
  }
  const bs = await api(`/projects/${pid}/builds`);
  layout(`${head}<div class="card"><button data-act="build" data-id="${pid}">🚀 ابدأ بناء APK</button></div>
  ${bs.map(b => `<div class="card"><div class="row"><span class="badge s-${b.status}">${({ queued: 'في الانتظار', building: 'جاري البناء…', done: 'اكتمل', failed: 'فشل', 'source-only': 'مشروع Cordova فقط' })[b.status]}</span><span class="muted">${new Date(b.createdAt).toLocaleString('ar')} · v${esc(b.version)}</span></div>
  <div class="row">${b.apk ? `<a class="btn" href="/api/builds/${b.id}/apk">⬇ تحميل APK</a>` : ''}${b.sourceZip ? `<a class="btn" style="background:transparent;color:var(--tx);border:1px solid var(--bd)" href="/api/builds/${b.id}/source">⬇ مشروع Cordova</a>` : ''}</div><details><summary class="muted">السجل</summary><pre>${esc(b.log)}</pre></details></div>`).join('') || '<p class="muted">لا توجد عمليات بناء.</p>'}`, 'dashboard');
  if (bs.some(b => ['queued', 'building'].includes(b.status))) poll = setTimeout(route, 3000);
}

// ---------- Plans / Account / Admin ----------
async function plans() {
  const mine = PUB.bank ? await api('/bank/mine') : [], bopts = BK.plan ? await api('/bank/options') : [];
  layout(`<h2>الخطط</h2>${bankBox(bopts)}${mine.some(m => ['awaiting', 'submitted'].includes(m.status)) ? '<h3>طلبات التحويل البنكي المفتوحة</h3>' + mine.filter(m => ['awaiting', 'submitted'].includes(m.status)).map(bankCard).join('') : ''}<div class="grid">${Object.entries(PUB.plans).map(([k, p]) => `<div class="card"><h3>${p.name}</h3><div class="price">${p.price ? '$' + p.price + ' <small>/ 30 يوم</small>' : 'مجاناً'}</div><ul><li>${p.builds} عملية بناء شهرياً</li><li>${p.projects} مشروع</li><li>${p.platformAd ? 'يحتوي إعلان المنصة' : 'بدون إعلانات المنصة'}</li></ul>${me.plan === k ? `<span class="badge s-done">خطتك الحالية</span>${me.planExpires ? `<div class="muted">ينتهي ${new Date(me.planExpires).toLocaleDateString('ar')}</div>` : ''}` : ''}${p.price && PUB.stripe ? ` <button class="sec" data-act="checkout" data-plan="${k}">بطاقة (Stripe)</button>` : ''}${p.price && PUB.bank ? ` <button class="sec" data-act="bankplan" data-plan="${k}">🏦 تحويل بنكي</button>` : ''}</div>`).join('')}</div>${mine.some(m => ['paid', 'rejected'].includes(m.status)) ? '<h3>سجل التحويلات</h3>' + mine.filter(m => ['paid', 'rejected'].includes(m.status)).map(bankCard).join('') : ''}${PUB.stripe || PUB.bank ? '' : '<p class="muted">الدفع الإلكتروني غير مفعّل؛ يمكن للمدير تفعيل الخطط يدوياً.</p>'}`, 'plans');
}
async function account() {
  layout(`<h2>حسابي</h2><div class="card"><p>${esc(me.email)}</p><form data-form="account"><label>الاسم</label><input name="name" value="${esc(me.name)}"><label>كلمة المرور الحالية</label><input type="password" name="oldPassword"><label>كلمة مرور جديدة (اتركها فارغة لعدم التغيير)</label><input type="password" name="newPassword" minlength="8"><button>حفظ</button></form></div><div class="card"><h3>التوثيق والملف العام</h3><p>${me.verified ? 'حسابك موثّق ' + vb(1, me.owner) : me.verifyRequest ? '⏳ طلب التوثيق قيد المراجعة' : 'احصل على علامة التوثيق بعد نشر تطبيق واحد على الأقل.'}</p>${!me.verified && !me.verifyRequest ? '<button data-act="verifyreq">اطلب التوثيق</button> ' : ''}<a class="btn sec" style="background:transparent;color:var(--tx);border:1px solid var(--bd)" href="#/u/${me.id}">ملفي العام</a></div>`, 'account');
}
async function adminView() {
  if (me.role !== 'admin') return (location.hash = '#/dashboard');
  const [st, us, se, rp, ap] = await Promise.all([api('/admin/stats'), api('/admin/users'), api('/admin/settings'), api('/admin/reports'), api('/admin/apps?status=' + AF)]);
  const pays = await api('/admin/payments').catch(() => []);
  const [bank, bkp] = await Promise.all([api('/admin/bank'), api('/admin/bank-payments')]);
  layout(`<h2>لوحة الإدارة</h2><div class="grid">${[['بانتظار المراجعة', st.pending], ['المستخدمون', st.users], ['المشاريع', st.projects], ['عمليات البناء', st.builds], ['ناجحة', st.done], ['فاشلة', st.failed], ['مشتركون', st.paid], ['الدخل الشهري', '$' + st.mrr]].map(([k, v]) => `<div class="card"><div class="muted">${k}</div><div class="price">${v}</div></div>`).join('')}</div>
  <div class="card"><h3>🛡 مراجعة التطبيقات</h3><div class="tabs">${[['pending', 'قيد الانتظار'], ['approved', 'مقبولة'], ['rejected', 'مرفوضة'], ['all', 'الكل']].map(([k, v]) => `<button class="${AF === k ? '' : 'sec'}" data-act="aflt" data-s="${k}">${v}</button>`).join('')}</div>${ap.map(a => `<div class="card"><div class="row" style="flex-wrap:nowrap">${a.hasIcon ? `<img class="icon" src="/api/store/${a.id}/icon">` : '<div class="icon"></div>'}<div><b>${esc(a.name)}</b> <span class="badge ${ST_CLS[a.status]}">${ST_AR[a.status]}</span><div class="muted"><a href="#/u/${a.author.id}">${esc(a.author.name)}</a>${vb(a.author.verified, a.author.gold)} · v${esc(a.version)} · ${CAT_AR[a.category] || ''}${a.reports ? ` · ⚑ ${a.reports}` : ''}</div></div></div><p>${esc(a.description)}</p>${a.rejectReason ? `<p class="muted">سبب الرفض: ${esc(a.rejectReason)}</p>` : ''}<div class="row">${a.hasApk ? `<a class="btn" style="background:transparent;color:var(--tx);border:1px solid var(--bd)" href="/api/admin/apps/${a.id}/apk">⬇ فحص APK</a>` : ''}${a.status !== 'approved' ? `<button data-act="approve" data-id="${a.id}">✔ قبول ونشر</button>` : ''}${a.status !== 'rejected' ? `<button class="sec" data-act="rejectapp" data-id="${a.id}">✖ رفض</button>` : ''}<button class="bad" data-act="admindel" data-id="${a.id}">🗑 حذف</button></div></div>`).join('') || '<p class="muted">لا توجد تطبيقات في هذا القسم.</p>'}</div>
  <div class="card"><h3>🏦 تحويلات بنكية بانتظار التأكيد (${bkp.length})</h3>${bkp.map(x => `<div class="card"><div class="row"><b>${esc(x.email)} — ${esc(PLAN_NAMES[x.plan])} — ${esc(x.amount)} ${esc(x.currency)}</b><span class="badge ${BST_CLS[x.status]}">${BST_AR[x.status]}</span></div><p class="muted" dir="ltr" style="text-align:start">REF: ${esc(x.ref)}${x.transferRef ? ' · Transfer: ' + esc(x.transferRef) : ''}${x.senderName ? ' · ' + esc(x.senderName) : ''}${x.note ? ' · ' + esc(x.note) : ''}</p><div class="row">${x.hasProof ? `<a class="btn" style="background:transparent;color:var(--tx);border:1px solid var(--bd)" target="_blank" href="/api/admin/bank-payments/${x.id}/proof">📎 الإيصال</a>` : ''}<button data-act="bkapprove" data-id="${x.id}">✔ وصل المبلغ — فعّل</button><button class="sec" data-act="bkreject" data-id="${x.id}">✖ رفض</button></div></div>`).join('') || '<p class="muted">لا توجد تحويلات معلّقة.</p>'}</div>
  <div class="card"><h3>🏦 حساباتك البنكية لاستقبال الأموال</h3><p class="muted">أضف حساباً لكل عملة (IBAN، SWIFT، البنك الوسيط…). يراها العميل عند اختيار «تحويل بنكي». يتم التحقق من صحة IBAN تلقائياً.</p>${bank.accounts.map(a => `<details class="card"><summary><b>${esc(a.currency)}</b> — ${esc(a.label || a.beneficiary)} ${a.active ? '' : '(معطّل)'}</summary>${acctForm(a)}</details>`).join('')}<details class="card"><summary><b>➕ إضافة حساب جديد</b></summary>${acctForm()}</details><h4>أسعار الصرف (عدد الوحدات مقابل 1 دولار)</h4><form data-form="bankrates"><textarea name="text" placeholder="EUR=0.92&#10;GBP=0.79&#10;IQD=1310&#10;AED=3.67">${esc(Object.entries(bank.rates).filter(([k]) => k !== 'USD').map(([k, v]) => k + '=' + v).join('\n'))}</textarea><p class="muted">لا تظهر العملة للعميل إلا إذا وُجد لها حساب وسعر صرف. الدولار = 1 دائماً. حدّث الأسعار دورياً.</p><button>حفظ الأسعار</button></form></div>
  <div class="card" style="overflow:auto"><h3>💳 آخر المدفوعات</h3><table><tr><th>البريد</th><th>الخطة</th><th>المبلغ</th><th>الحالة</th></tr>${pays.map(x => `<tr><td>${esc(x.email)}</td><td>${esc(PLAN_NAMES[x.plan] || x.plan)}</td><td>${Number(x.amount).toLocaleString('ar')} د.ع</td><td>${esc(x.status)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">لا توجد مدفوعات.</td></tr>'}</table></div>
  <div class="card"><h3>بلاغات المتجر</h3>${rp.map(r => `<div class="row"><span><b>${esc(r.name)}</b> — ${esc(r.author)} · ${r.count} بلاغ<br><span class="muted">${r.reasons.map(esc).join(' | ')}</span></span><button class="bad" data-act="unpub" data-id="${r.id}">إزالة من المتجر</button></div>`).join('<hr>') || '<p class="muted">لا توجد بلاغات.</p>'}</div>
  <div class="card"><h3>الإعلانات (Adsterra)</h3><form data-form="adminsettings"><label>إعلان موقع المنصة (يظهر في هذه الواجهة)</label><textarea name="siteAdCode">${esc(se.siteAdCode)}</textarea><label>إعلان المنصة داخل تطبيقات الخطة المجانية</label><textarea name="platformAdCode">${esc(se.platformAdCode)}</textarea><button>حفظ</button></form></div>
  <div class="card" style="overflow:auto"><h3>المستخدمون</h3><table><tr><th>الاسم</th><th>البريد</th><th>الخطة</th><th>مشاريع</th><th>توثيق</th><th>حالة</th></tr>${us.map(u => `<tr><td>${esc(u.name)}${u.role === 'admin' ? ' 👑' : ''} ${vb(u.verified, u.owner)}</td><td>${esc(u.email)}</td><td><select data-act="setplan" data-id="${u.id}">${Object.keys(PUB.plans).map(k => `<option ${u.plan === k ? 'selected' : ''} value="${k}">${PLAN_NAMES[k]}</option>`).join('')}</select></td><td>${u.projects}</td><td><button class="sec" data-act="verify" data-id="${u.id}" data-v="${u.verified ? 0 : 1}">${u.verified ? 'سحب' : u.verifyRequest ? '⏳ توثيق' : 'توثيق'}</button></td><td><button class="sec" data-act="ban" data-id="${u.id}" data-ban="${u.banned ? 0 : 1}">${u.banned ? 'فك الحظر' : 'حظر'}</button></td></tr>`).join('')}</table></div>`, 'admin');
}


// ---------- التحويل البنكي ----------
let BK = {};
const BST_AR = { awaiting: 'بانتظار التحويل', submitted: 'قيد المراجعة', paid: 'مؤكد ✔', rejected: 'مرفوض' }, BST_CLS = { awaiting: 's-queued', submitted: 's-source-only', paid: 's-done', rejected: 's-failed' };
const row2 = (k, v, copy) => v ? `<tr><td class="muted">${k}</td><td dir="ltr" style="text-align:start">${esc(v)}${copy ? ` <button type="button" class="sec" style="margin:0;padding:.1rem .5rem" data-act="copy" data-v="${esc(v)}">نسخ</button>` : ''}</td></tr>` : '';
const bankDetails = (a, ref, amount, cur) => `<div style="overflow:auto"><table>${ref ? row2('المبلغ المطلوب', `${amount} ${cur}`, 1) + row2('كود المرجع (اكتبه في ملاحظة الحوالة)', ref, 1) : ''}${row2('المستفيد', a.beneficiary, 1)}${row2('IBAN', a.iban, 1)}${row2('رقم الحساب', a.accountNumber, 1)}${row2('Routing / Sort', a.routing, 1)}${row2('SWIFT / BIC', a.swift, 1)}${row2('البنك', a.bankName)}${row2('عنوان البنك', a.bankAddress)}${row2('الدولة', a.country)}</table></div>${a.intermediary && (a.intermediary.name || a.intermediary.swift) ? `<h4>🏦 البنك الوسيط (Intermediary / Correspondent)</h4><div style="overflow:auto"><table>${row2('الاسم', a.intermediary.name)}${row2('SWIFT', a.intermediary.swift, 1)}${row2('الحساب لدى الوسيط', a.intermediary.account, 1)}${row2('العنوان', a.intermediary.address)}</table></div>` : ''}${a.instructions ? `<p class="muted">${esc(a.instructions)}</p>` : ''}`;
const bankCard = m => `<div class="card"><div class="row"><b>${esc(PLAN_NAMES[m.plan])} — ${esc(m.amount)} ${esc(m.currency)}</b><span class="badge ${BST_CLS[m.status]}">${BST_AR[m.status]}</span></div>${['awaiting', 'submitted'].includes(m.status) ? `<p class="muted">حوّل المبلغ بالضبط واذكر كود المرجع، ثم أرسل الإثبات. تُفعَّل الخطة بعد تأكيد الإدارة وصول المبلغ.</p>${bankDetails(m.account, m.ref, m.amount, m.currency)}<form data-form="bankproof" data-id="${m.id}"><label>اسم المحوِّل</label><input name="senderName" value="${esc(m.senderName || '')}"><label>مرجع الحوالة (من الإيصال)</label><input name="transferRef" value="${esc(m.transferRef || '')}" dir="ltr"><label>ملاحظة</label><input name="note" value="${esc(m.note || '')}"><label>صورة/PDF للإيصال (اختياري، حتى 3MB)</label><input type="file" name="file" accept="image/png,image/jpeg,application/pdf"><button>إرسال الإثبات</button></form>` : ''}${m.status === 'rejected' ? `<p class="muted">سبب الرفض: ${esc(m.rejectReason || '—')}</p>` : ''}</div>`;
const bankBox = opts => BK.plan ? `<div class="card"><h3>تحويل بنكي — خطة ${esc(PLAN_NAMES[BK.plan])}</h3>${opts.length ? `<form data-form="bankrequest"><label>اختر عملة التحويل</label><select name="accountId">${opts.map(a => `<option value="${a.id}">${esc(a.currency)} — ${esc(a.prices[BK.plan])} ${esc(a.currency)}${a.label ? ' · ' + esc(a.label) : ''}</option>`).join('')}</select><p class="muted">بعد إنشاء الطلب ستظهر بيانات IBAN والبنك والبنك الوسيط وكود مرجع فريد.</p><button>إنشاء طلب التحويل</button> <button type="button" class="sec" data-act="bankclose">إلغاء</button></form>` : '<p class="muted">لا توجد حسابات بنكية مفعّلة حالياً.</p>'}</div>` : '';
const acctForm = (a = {}) => { const im = a.intermediary || {}, f = (n, l, v, ph = '') => `<div><label>${l}</label><input name="${n}" value="${esc(v || '')}" placeholder="${ph}" dir="auto"></div>`; return `<form data-form="bankaccount" data-id="${esc(a.id || '')}"><div class="row">${f('currency', 'العملة (3 أحرف)', a.currency, 'USD')}${f('label', 'وصف', a.label, 'حساب الدولار')}</div>${f('beneficiary', 'اسم المستفيد', a.beneficiary)}${f('iban', 'IBAN', a.iban)}<div class="row">${f('accountNumber', 'رقم الحساب', a.accountNumber)}${f('routing', 'Routing / Sort code', a.routing)}</div><div class="row">${f('swift', 'SWIFT / BIC', a.swift)}${f('country', 'الدولة', a.country)}</div>${f('bankName', 'اسم البنك', a.bankName)}${f('bankAddress', 'عنوان البنك', a.bankAddress)}<h4>البنك الوسيط (اختياري)</h4>${f('imName', 'اسم البنك الوسيط', im.name)}<div class="row">${f('imSwift', 'SWIFT الوسيط', im.swift)}${f('imAccount', 'حسابنا لدى الوسيط', im.account)}</div>${f('imAddress', 'عنوان الوسيط', im.address)}<label>تعليمات للمحوِّل</label><textarea class="rtl" name="instructions">${esc(a.instructions || '')}</textarea><label><input type="checkbox" name="active" ${a.id ? (a.active ? 'checked' : '') : 'checked'}> مفعّل (يظهر للعملاء)</label><button>${a.id ? 'حفظ' : 'إضافة الحساب'}</button>${a.id ? ` <button type="button" class="bad" data-act="bankdel" data-id="${a.id}">حذف</button>` : ''}</form>`; };

// ---------- Store / Social ----------
const CAT_AR = { games: 'ألعاب', tools: 'أدوات', education: 'تعليم', shopping: 'تسوق', social: 'تواصل', entertainment: 'ترفيه', other: 'أخرى' };
const vb = (v, g) => g ? '<span class="vf gold" title="المالك – توثيق خاص">★</span>' : v ? '<span class="vf" title="حساب موثّق">✔</span>' : '';
const ST_AR = { pending: 'قيد الانتظار', approved: 'مقبول', rejected: 'مرفوض' }, ST_CLS = { pending: 's-queued', approved: 's-done', rejected: 's-failed' };
let AF = 'pending';
let SF = { q: '', sort: 'new', cat: '', following: false };
const opts = (m, cur) => Object.entries(m).map(([k, v]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${v}</option>`).join('');
const appCard = a => `<div class="card"><div class="row" style="flex-wrap:nowrap">${a.hasIcon ? `<img class="icon" src="/api/store/${a.id}/icon">` : '<div class="icon"></div>'}<div><b>${esc(a.name)}</b> <span class="muted">v${esc(a.version)}</span><div class="muted"><a href="#/u/${a.author.id}">${esc(a.author.name)}</a>${vb(a.author.verified, a.author.gold)} · ${CAT_AR[a.category] || ''}</div></div></div><p>${esc(a.description)}</p><div class="row"><button class="sec" data-act="like" data-id="${a.id}">${a.liked ? '❤️' : '🤍'} ${a.likes}</button><span class="muted">⬇ ${a.downloads}</span><a class="btn" href="/api/store/${a.id}/download">تحميل</a><button class="sec" data-act="report" data-id="${a.id}" title="إبلاغ">⚑</button>${me.role === 'admin' ? `<button class="bad" data-act="admindel" data-id="${a.id}">🗑</button>` : ''}</div></div>`;
async function store() {
  const list = await api('/store?' + new URLSearchParams({ q: SF.q, sort: SF.sort, cat: SF.cat, following: SF.following ? '1' : '' }));
  layout(`<h2>🛍 متجر التطبيقات</h2><div class="card"><form data-form="storefilter"><input name="q" placeholder="ابحث عن تطبيق…" value="${esc(SF.q)}"><div class="row"><select name="sort" data-act="sf">${opts({ new: 'الأحدث', likes: 'الأكثر إعجاباً', downloads: 'الأكثر تحميلاً' }, SF.sort)}</select><select name="cat" data-act="sf"><option value="">كل التصنيفات</option>${opts(CAT_AR, SF.cat)}</select></div><label><input type="checkbox" name="following" data-act="sf" ${SF.following ? 'checked' : ''}> من أتابعهم فقط</label><button>بحث</button></form></div><div class="grid">${list.map(appCard).join('') || '<p class="muted">لا توجد تطبيقات منشورة بعد.</p>'}</div>`, 'store');
}
async function profile(uid) {
  const u = await api('/users/' + uid);
  layout(`<div class="card"><h2>${esc(u.name)} ${vb(u.verified, u.gold)}</h2><p class="muted">انضم في ${new Date(u.joined).toLocaleDateString('ar')}</p><div class="row"><span><b>${u.followers}</b> متابِع</span><span><b>${u.following}</b> يتابع</span><span><b>${u.likes}</b> إعجاب</span></div>${u.isMe ? '' : `<button class="${u.isFollowing ? 'sec' : ''}" data-act="follow" data-id="${u.id}">${u.isFollowing ? 'إلغاء المتابعة' : '+ متابعة'}</button>`}</div><h3>التطبيقات المنشورة</h3><div class="grid">${u.apps.map(appCard).join('') || '<p class="muted">لا توجد تطبيقات منشورة.</p>'}</div>`, 'store');
}

// ---------- Router ----------
async function route() {
  clearTimeout(poll);
  const h = location.hash.replace(/^#\/?/, '').split('/'), [page, arg] = h;
  try {
    if (!me) return authView(['register', 'forgot'].includes(page) ? page : 'login');
    if (page === 'project') return await project(arg, sessionStorage['tab' + arg] || 'info');
    if (page === 'store') return await store();
    if (page === 'u') return await profile(arg);
    if (page === 'plans') return await plans();
    if (page === 'account') return await account();
    if (page === 'admin') return await adminView();
    return await dashboard();
  } catch (e) { toast(e.message); }
}

// ---------- Events ----------
document.addEventListener('submit', guard(async e => {
  const f = e.target, k = f.dataset.form; if (!k) return; e.preventDefault(); const sub = e.submitter?.value;
  const d = form(f), id = f.dataset.id, btn = f.querySelector('button'); btn && (btn.disabled = true);
  try {
    if (k === 'login' || k === 'register') { me = await api('/' + k, { body: d }); history.replaceState(null, '', '/#/dashboard'); route(); }
    else if (k === 'forgot') { await api('/forgot', { body: d }); toast('إن كان البريد مسجلاً فقد أرسلنا رابط الاستعادة'); }
    else if (k === 'reset') { await api('/reset', { body: d }); history.replaceState(null, '', '/#/login'); toast('تم تغيير كلمة المرور، سجّل الدخول'); route(); }
    else if (k === 'newproject') { const p = await api('/projects', { body: new FormData(f) }); location.hash = '#/project/' + p.id; }
    else if (k === 'saveproject') {
      const body = { ...d }, tab = f.dataset.tab;
      if (tab === 'look') { body.fullscreen = !!d.fullscreen; body.cleartext = !!d.cleartext; }
      if (tab === 'perm') { body.permissions = [...f.querySelectorAll('input:checked')].map(i => i.name.slice(5)); }
      await api('/projects/' + id, { method: 'PUT', body }); toast('✔ تم الحفظ'); route();
    }
    else if (k === 'icon' || k === 'source') { await api(`/projects/${id}/${k}`, { body: new FormData(f) }); toast('✔ تم الرفع'); route(); }
    else if (k === 'storefilter') { SF = { q: d.q || '', sort: d.sort, cat: d.cat, following: !!d.following }; route(); }
    else if (k === 'publish') { await api(`/projects/${id}/publish`, { method: 'PUT', body: { ...d, published: sub !== 'off' } }); toast(sub === 'off' ? 'تم إلغاء النشر' : (me.role === 'admin' ? '✔ تم النشر في المتجر' : '✔ أُرسل للمراجعة، سيظهر بعد قبول الإدارة')); route(); }
    else if (k === 'bankrequest') { await api('/bank/request', { body: { plan: BK.plan, accountId: d.accountId } }); BK = {}; toast('✔ تم إنشاء الطلب، ستجد بيانات التحويل أدناه'); route(); }
    else if (k === 'bankproof') { await api(`/bank/${id}/proof`, { body: new FormData(f) }); toast('✔ أُرسل الإثبات، بانتظار تأكيد الإدارة'); route(); }
    else if (k === 'bankaccount') { await api('/admin/bank/accounts', { body: { ...d, id: id || undefined, active: !!d.active } }); toast('✔ تم الحفظ'); adminView(); }
    else if (k === 'bankrates') { await api('/admin/bank/rates', { method: 'PUT', body: d }); toast('✔ تم حفظ الأسعار'); adminView(); }
    else if (k === 'account') { me = await api('/account', { body: d }); toast('✔ تم الحفظ'); f.reset(); }
    else if (k === 'adminsettings') { await api('/admin/settings', { method: 'PUT', body: d }); toast('✔ تم الحفظ'); }
  } finally { btn && (btn.disabled = false); }
}));
document.addEventListener('click', guard(async e => {
  const a = e.target.closest('[data-act]'); if (!a) return; const act = a.dataset.act;
  if (act === 'logout') { e.preventDefault(); await api('/logout', { method: 'POST' }); me = null; location.hash = '#/login'; route(); }
  else if (act === 'tab') { sessionStorage['tab' + a.dataset.id] = a.dataset.tab; route(); }
  else if (act === 'build') { await api(`/projects/${a.dataset.id}/build`, { method: 'POST' }); toast('أُضيف للطابور'); route(); }
  else if (act === 'delproject') { if (confirm('حذف المشروع نهائياً؟')) { await api('/projects/' + a.dataset.id, { method: 'DELETE' }); location.hash = '#/dashboard'; } }
  else if (act === 'bankplan') { BK = { plan: a.dataset.plan }; route(); }
  else if (act === 'bankclose') { BK = {}; route(); }
  else if (act === 'copy') { await navigator.clipboard.writeText(a.dataset.v); toast('تم النسخ'); }
  else if (act === 'bankdel') { if (confirm('حذف هذا الحساب؟')) { await api('/admin/bank/accounts/' + a.dataset.id, { method: 'DELETE' }); adminView(); } }
  else if (act === 'bkapprove') { await api(`/admin/bank-payments/${a.dataset.id}/approve`, { method: 'POST' }); toast('✔ تم التأكيد وتفعيل الخطة'); adminView(); }
  else if (act === 'bkreject') { const r = prompt('سبب الرفض'); if (r !== null) { await api(`/admin/bank-payments/${a.dataset.id}/reject`, { body: { reason: r } }); adminView(); } }
  else if (act === 'checkout') { const r = await api('/checkout', { body: { plan: a.dataset.plan } }); location.href = r.url; }
  else if (act === 'like') { await api(`/store/${a.dataset.id}/like`, { method: 'POST' }); route(); }
  else if (act === 'follow') { await api(`/users/${a.dataset.id}/follow`, { method: 'POST' }); route(); }
  else if (act === 'report') { const r = prompt('سبب البلاغ؟'); if (r) { await api(`/store/${a.dataset.id}/report`, { body: { reason: r } }); toast('تم إرسال البلاغ'); } }
  else if (act === 'verifyreq') { await api('/verify-request', { method: 'POST' }); me = await api('/me'); toast('تم إرسال طلب التوثيق'); route(); }
  else if (act === 'verify') { await api('/admin/users/' + a.dataset.id, { body: { verified: a.dataset.v === '1' } }); adminView(); }
  else if (act === 'unpub') { await api(`/admin/projects/${a.dataset.id}/unpublish`, { method: 'POST' }); adminView(); }
  else if (act === 'aflt') { AF = a.dataset.s; adminView(); }
  else if (act === 'approve') { await api(`/admin/apps/${a.dataset.id}/approve`, { method: 'POST' }); toast('✔ تم القبول والنشر'); adminView(); }
  else if (act === 'rejectapp') { const r = prompt('سبب الرفض (يظهر لصاحب التطبيق)'); if (r !== null) { await api(`/admin/apps/${a.dataset.id}/reject`, { body: { reason: r } }); toast('تم الرفض'); adminView(); } }
  else if (act === 'admindel') { if (confirm('حذف التطبيق نهائياً مع ملفاته؟')) { await api('/admin/apps/' + a.dataset.id, { method: 'DELETE' }); toast('تم الحذف'); route(); } }
  else if (act === 'ban') { await api('/admin/users/' + a.dataset.id, { body: { banned: a.dataset.ban === '1' } }); adminView(); }
}));
document.addEventListener('change', guard(async e => {
  const sf = e.target.closest('[data-act=sf]');
  if (sf) { const x = sf.closest('form').elements; SF = { q: x.q.value, sort: x.sort.value, cat: x.cat.value, following: x.following.checked }; return route(); }
  const a = e.target.closest('[data-act=setplan]'); if (a) { await api('/admin/users/' + a.dataset.id, { body: { plan: a.value } }); toast('✔ تم'); }
}));
window.addEventListener('hashchange', route);
(async () => {
  PUB = await api('/public').catch(() => ({ plans: {}, permissions: [] }));
  me = await api('/me').catch(() => null);
  route();
})();
