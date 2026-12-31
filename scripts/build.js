'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const STYLE_ORDER = ['base.css', 'belongings.css'];

async function build() {
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'main.js')],
    bundle: true,
    external: ['obsidian'],
    format: 'cjs',
    platform: 'browser',
    target: 'es2018',
    outfile: path.join(ROOT, 'main.js'),
    logLevel: 'info',
  });

  const cssParts = STYLE_ORDER.map((name) => {
    const file = path.join(ROOT, 'src', 'styles', name);
    if (!fs.existsSync(file)) throw new Error('缺少样式文件：' + file);
    return fs.readFileSync(file, 'utf8').trimEnd();
  });
  fs.writeFileSync(path.join(ROOT, 'styles.css'), cssParts.join('\n\n') + '\n', 'utf8');
  console.log('styles.css ← ' + STYLE_ORDER.join(' + '));
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});