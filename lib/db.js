// قاعدة بيانات JSON بسيطة بلا اعتماديات native. للإنتاج الكبير بدّلها بـ PostgreSQL/MongoDB.
const fs = require('fs'), path = require('path');
const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'db.json');
fs.mkdirSync(DATA, { recursive: true });
let data = { users: [], projects: [], builds: [], resets: [], likes: [], follows: [], reports: [], payments: [], settings: { siteAdCode: '', platformAdCode: '' } };
try { data = { ...data, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch {}
let timer;
function flush() { fs.writeFileSync(FILE + '.tmp', JSON.stringify(data)); fs.renameSync(FILE + '.tmp', FILE); }
data.save = () => { clearTimeout(timer); timer = setTimeout(flush, 150); };
Object.defineProperty(data, 'save', { enumerable: false });
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { flush(); process.exit(0); });
module.exports = data;
module.exports.DATA = DATA;
