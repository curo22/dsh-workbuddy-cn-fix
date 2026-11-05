// 校验 core.js 常量里的真实码点。注意：DSH 工具输出会把 @ 渲染成 (at)，
// 所以不能用终端/read 的显示结果判断，必须读码点。
import { readFileSync } from 'node:fs';

const raw = readFileSync(new URL('../lib/core.js', import.meta.url), 'utf8');
const m = /export const FILE_REFERENCE_PROMPT =\s*([\s\S]*?);\n/.exec(raw);
const loose = /export const LOOSE_ANCHOR = '([^']*)'/.exec(raw);

function atCount(s) {
  return [...s].filter((c) => c === '@').length;
}

console.log('FILE_REFERENCE_PROMPT 字面量源码片段:');
console.log(m[1].trim());
console.log('');
console.log('源码片段里 @ 出现次数:', atCount(m[1]));
console.log('源码片段里 (at) 出现次数:', (m[1].match(/\(at\)/g) || []).length);
console.log('');
console.log('LOOSE_ANCHOR 码点:', [...loose[1]].map((c) => c.charCodeAt(0)).join(','));
console.log('LOOSE_ANCHOR 文本:', loose[1]);
console.log('');
const mod = await import('../lib/core.js');
console.log('运行时 FILE_REFERENCE_PROMPT 的 @ 数:', atCount(mod.FILE_REFERENCE_PROMPT));
console.log('运行时首 40 字符:', mod.FILE_REFERENCE_PROMPT.slice(0, 40));
console.log('运行时末 50 字符:', mod.FILE_REFERENCE_PROMPT.slice(-50));
