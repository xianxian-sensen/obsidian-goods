'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const STYLE_ORDER = ['base.css', 'belongings.css'];
const problems = [];
const notes = [];

function fail(msg) { problems.push(msg); }
function ok(msg) { notes.push(msg); }
function readJSON(rel) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')); }
  catch (err) { fail(`${rel} 读取失败：${err.message}`); return null; }
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const manifest = readJSON('manifest.json');
const pkg = readJSON('package.json');
const versions = readJSON('versions.json');

if (manifest && pkg) {
  if (manifest.version !== pkg.version) fail(`版本号不一致：manifest=${manifest.version}，package=${pkg.version}`);
  else ok(`版本 ${manifest.version}`);
}
if (manifest && versions && manifest.version && !versions[manifest.version]) {
  fail(`versions.json 缺少 ${manifest.version}`);
}
if (manifest) {
  if (manifest.id !== 'goods') fail(`manifest.id 应为 goods，实际为 ${manifest.id}`);
  if (manifest.name !== 'goods') fail(`manifest.name 应为 goods，实际为 ${manifest.name}`);
  if (!manifest.minAppVersion) fail('manifest.json 缺 minAppVersion');
  if (manifest.isDesktopOnly !== false) fail('manifest.json 应设置 isDesktopOnly: false');
}

for (const file of ['main.js', 'styles.css']) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) fail(`${file} 不存在或为空，先跑 npm run build`);
}
const srcFiles = walk(path.join(ROOT, 'src'));
const newestSrc = Math.max(...srcFiles.map((f) => fs.statSync(f).mtimeMs), 0);
for (const file of ['main.js', 'styles.css']) {
  const full = path.join(ROOT, file);
  if (fs.existsSync(full) && fs.statSync(full).mtimeMs < newestSrc) fail(`${file} 比 src/ 旧，需要重新构建`);
}
if (!problems.some((p) => p.includes('比 src/ 旧'))) ok('构建产物与 src/ 同步');

const styleDir = path.join(ROOT, 'src', 'styles');
const cssFiles = fs.existsSync(styleDir) ? fs.readdirSync(styleDir).filter((f) => f.endsWith('.css')) : [];
for (const css of cssFiles) {
  if (!STYLE_ORDER.includes(css)) fail(`样式文件 ${css} 未登记进 scripts/build.js 的 STYLE_ORDER`);
}
for (const css of STYLE_ORDER) {
  if (!cssFiles.includes(css)) fail(`STYLE_ORDER 里的 ${css} 不存在`);
}

const jsFiles = srcFiles.filter((f) => f.endsWith('.js'));
for (const file of jsFiles) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g)) {
    const target = path.resolve(path.dirname(file), m[1]);
    const candidates = [target, target + '.js', target + '.json', path.join(target, 'index.js')];
    if (!candidates.some((c) => fs.existsSync(c))) {
      fail(`${path.relative(ROOT, file)} 引用不存在的模块：${m[1]}`);
    }
  }
}
if (!problems.some((p) => p.includes('引用不存在的模块'))) ok('相对 require 路径均存在');

for (const line of notes) console.log('  ok   ' + line);
for (const line of problems) console.error('  FAIL ' + line);
if (problems.length) {
  console.error(`\n${problems.length} 项检查未通过`);
  process.exit(1);
}
console.log('\ncheck 通过');