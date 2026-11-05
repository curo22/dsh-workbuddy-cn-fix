// 核对 wb400-guard 源码里的常量是否含真实 @（终端会把 @ 显示成 (at)，必须读码点）。
import { readFileSync } from 'node:fs';

const p = 'C:\\Users\\罗雨\\Documents\\deepseek-harness\\default-workspace\\wb400-guard-pipeline\\dist\\wb400-guard\\lib\\index.js';
const raw = readFileSync(p, 'utf8');
const at = (s) => [...s].filter((c) => c === '@').length;

const full = /export const FILE_REFERENCE_PROMPT =\s*([\s\S]*?);\n/.exec(raw);
const loose = /const LOOSE_ANCHOR = '([^']*)'/.exec(raw);

console.log('磁盘源码 @ 总数:', at(raw));
console.log('FILE_REFERENCE_PROMPT 片段里 @:', at(full[1]));
console.log('LOOSE_ANCHOR 码点:', [...loose[1]].map((c) => c.charCodeAt(0)).join(','));
console.log('LOOSE_ANCHOR 文本:', loose[1]);
console.log('LOOSE_ANCHOR 以 @ 结尾吗:', loose[1].endsWith('@'));
console.log('LOOSE_ANCHOR 以 "(at)" 结尾吗:', loose[1].endsWith('(at)'));

const mod = await import('file:///' + p.replace(/\\/g, '/'));
console.log('');
console.log('运行时 FILE_REFERENCE_PROMPT @ 数:', at(mod.FILE_REFERENCE_PROMPT));
console.log('运行时首 30 字符:', mod.FILE_REFERENCE_PROMPT.slice(0, 30));
console.log('运行时末 45 字符:', mod.FILE_REFERENCE_PROMPT.slice(-45));

// 用真实内核文本测它的改写是否有效
const kernel =
  'Tokens prefixed with @ are paths the user explicitly referenced. ' +
  'Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. ' +
  'A trailing slash marks a directory: list it when its contents matter. ' +
  'Anything else is a file: use the read tool when its contents are needed, ' +
  'and do not claim to have inspected it before reading. ' +
  '@"..." quotes a path containing spaces.';
const out = mod.rewriteJsonBody(JSON.stringify({ messages: [{ role: 'system', content: kernel }] }));
console.log('');
console.log('对真实内核文本 rewriteJsonBody.changed =', out.changed);
console.log('改写后 @ 数 =', at(JSON.parse(out.body).messages[0].content));
