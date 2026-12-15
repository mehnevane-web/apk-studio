const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const db = require('./db'), { PLANS } = require('./plans');
const BUILDS = path.join(db.DATA, 'builds'), PROJECTS = path.join(db.DATA, 'projects');
fs.mkdirSync(BUILDS, { recursive: true });
const CORDOVA = process.env.CORDOVA_BIN || 'cordova';
const ALLOWED_PERMS = ['CAMERA', 'RECORD_AUDIO', 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'VIBRATE', 'ACCESS_NETWORK_STATE', 'POST_NOTIFICATIONS', 'WAKE_LOCK', 'BLUETOOTH'];
exports.ALLOWED_PERMS = ALLOWED_PERMS;

const xml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const color = c => /^#[0-9a-fA-F]{6}$/.test(c) ? c : '#ffffff';

function run(cmd, args, cwd, log) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { cwd, shell: false, env: process.env });
    p.stdout.on('data', d => log(d.toString())); p.stderr.on('data', d => log(d.toString()));
    p.on('error', fail);
    p.on('close', c => c === 0 ? ok() : fail(new Error(`${cmd} ${args[0] || ''} exited with ${c}`)));
  });
}
const has = cmd => new Promise(r => { const p = spawn(cmd, ['--version']); p.on('error', () => r(false)); p.on('close', c => r(c === 0)); });

function copyDir(a, b) { fs.cpSync(a, b, { recursive: true }); }

function inject(html, s, snippets) {
  const head = [];
  if (!/name=["']viewport["']/i.test(html)) head.push('<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
  head.push(`<meta name="theme-color" content="${color(s.themeColor)}">`);
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + head.join(''));
  else html = head.join('') + html;
  const tail = snippets.filter(Boolean).join('\n');
  if (!tail) return html;
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tail + '</body>') : html + tail;
}

function injectAll(dir, s, snippets) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) injectAll(p, s, snippets);
    else if (f.name === 'index.html' && dir.endsWith('www')) fs.writeFileSync(p, inject(fs.readFileSync(p, 'utf8'), s, snippets));
  }
}

function configXml(s, hasIcon) {
  const perms = (s.permissions || []).filter(p => ALLOWED_PERMS.includes(p))
    .map(p => `    <config-file target="AndroidManifest.xml" parent="/manifest"><uses-permission android:name="android.permission.${p}" /></config-file>`).join('\n');
  return `<?xml version='1.0' encoding='utf-8'?>
<widget id="${xml(s.packageId)}" version="${xml(s.version)}" android-versionCode="${+s.versionCode || 1}" xmlns="http://www.w3.org/ns/widgets" xmlns:android="http://schemas.android.com/apk/res/android" xmlns:cdv="http://cordova.apache.org/ns/1.0">
  <name>${xml(s.name)}</name>
  <description>${xml(s.name)}</description>
  <content src="index.html" />
  <access origin="*" />
  <allow-intent href="http://*/*" /><allow-intent href="https://*/*" />
  <allow-intent href="tel:*" /><allow-intent href="mailto:*" /><allow-intent href="market:*" />
  <allow-navigation href="*" />
  <preference name="Orientation" value="${['portrait', 'landscape', 'default'].includes(s.orientation) ? s.orientation : 'default'}" />
  <preference name="Fullscreen" value="${s.fullscreen ? 'true' : 'false'}" />
  <preference name="BackgroundColor" value="0xff${color(s.bg).slice(1)}" />
  <preference name="AndroidWindowSplashScreenBackground" value="${color(s.bg)}" />
  <preference name="android-minSdkVersion" value="24" />
  <preference name="android-targetSdkVersion" value="34" />
  <platform name="android">
${hasIcon ? '    <icon src="res/icon.png" />\n' : ''}    <edit-config file="app/src/main/AndroidManifest.xml" mode="merge" target="/manifest/application" xmlns:android="http://schemas.android.com/apk/res/android">
      <application android:usesCleartextTraffic="${s.cleartext === false ? 'false' : 'true'}" />
    </edit-config>
${perms}
  </platform>
</widget>
`;
}

async function doBuild(b) {
  const project = db.projects.find(p => p.id === b.projectId), user = db.users.find(u => u.id === b.userId);
  const s = project.settings;
  const log = t => { b.log = (b.log + t).slice(-120000); db.save(); };
  const dir = path.join(BUILDS, b.id), app = path.join(dir, 'app');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(app, 'res'), { recursive: true });
  copyDir(path.join(PROJECTS, project.id, 'www'), path.join(app, 'www'));
  const plan = PLANS[user.plan] || PLANS.free;
  injectAll(path.join(app, 'www'), s, [s.adsCode, plan.platformAd ? db.settings.platformAdCode : '']);
  const iconSrc = path.join(PROJECTS, project.id, 'icon.png'), hasIcon = fs.existsSync(iconSrc);
  if (hasIcon) fs.copyFileSync(iconSrc, path.join(app, 'res', 'icon.png'));
  fs.writeFileSync(path.join(app, 'config.xml'), configXml(s, hasIcon));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: s.packageId, displayName: s.name, version: s.version, cordova: { platforms: [] } }, null, 2));
  const z = new AdmZip(); z.addLocalFolder(app); z.writeZip(path.join(dir, 'cordova-project.zip'));
  b.sourceZip = true; log('✔ تم تجهيز مشروع Cordova\n');

  if (!(await has(CORDOVA))) {
    b.status = 'source-only';
    log('⚠ أداة Cordova غير مثبتة على السيرفر؛ حمّل مشروع Cordova وابنِه بـ Android Studio (راجع README).\n');
    return;
  }
  b.status = 'building'; db.save();
  const release = !!process.env.KEYSTORE_PATH;
  await run(CORDOVA, ['platform', 'add', 'android'], app, log);
  const args = ['build', 'android', release ? '--release' : '--debug'];
  if (release) args.push('--', `--keystore=${process.env.KEYSTORE_PATH}`, `--storePassword=${process.env.KEYSTORE_PASSWORD}`, `--alias=${process.env.KEY_ALIAS}`, `--password=${process.env.KEY_PASSWORD}`, '--packageType=apk');
  await run(CORDOVA, args, app, log);
  const outDir = path.join(app, 'platforms/android/app/build/outputs/apk', release ? 'release' : 'debug');
  const apk = fs.readdirSync(outDir).find(f => f.endsWith('.apk'));
  if (!apk) throw new Error('لم يتم العثور على ملف APK');
  fs.copyFileSync(path.join(outDir, apk), path.join(dir, 'app.apk'));
  b.apk = true; b.status = 'done'; log('✔ اكتمل البناء\n');
  fs.rmSync(path.join(app, 'platforms'), { recursive: true, force: true });
}

const queue = []; let active = 0; const LIMIT = +process.env.BUILD_CONCURRENCY || 1;
async function pump() {
  while (active < LIMIT && queue.length) {
    const b = db.builds.find(x => x.id === queue.shift()); if (!b) continue;
    active++; b.status = 'building'; b.startedAt = Date.now();
    doBuild(b).catch(e => { b.status = 'failed'; b.log += `\n✖ ${e.message}\n`; })
      .finally(() => { b.finishedAt = Date.now(); active--; db.save(); pump(); });
  }
}
exports.enqueue = id => { queue.push(id); pump(); };
exports.resume = () => { for (const b of db.builds) if (['queued', 'building'].includes(b.status)) { b.status = 'queued'; queue.push(b.id); } pump(); };
exports.BUILDS = BUILDS; exports.PROJECTS = PROJECTS;
