// 列出源码里所有 t('...') 用到的英文原文，用来核对中文翻译表有没有漏
const fs = require('fs');
const path = require('path');

function walk(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(fullPath, files);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.startsWith('i18n')) files.push(fullPath);
  }
  return files;
}

function collectKeys(root) {
  const keys = new Set();
  const pattern = /\bt\(\s*'((?:[^'\\]|\\.)*)'/g;
  for (const file of [...walk(path.join(root, 'src')), ...walk(path.join(root, 'webview-ui', 'src'))]) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) keys.add(match[1].replace(/\\'/g, "'"));
  }
  return [...keys].sort();
}

module.exports = { collectKeys };
if (require.main === module) console.log(collectKeys(process.cwd()).join('\n'));
