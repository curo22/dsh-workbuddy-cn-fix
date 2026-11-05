// 用码点核对真实失败 body 里的 @ 分布（终端把 @ 显示成 (at)，不能看渲染结果）。
import { readFileSync } from 'node:fs';

const path = 'C:\\Users\\罗雨\\AppData\\Local\\Temp\\cn_fail_body.json';
const raw = readFileSync(path, 'utf8');
const body = JSON.parse(raw);

const allAt = (s) => [...s].filter((c) => c === '@').length;

console.log('body 字节:', raw.length);
console.log('整个 body 字符串里 @ 计数:', allAt(raw));

const sys = body.messages.find((m) => m.role === 'system');
const sysText = typeof sys.content === 'string' ? sys.content : JSON.stringify(sys.content);
console.log('system 长度:', sysText.length, ' @ 计数:', allAt(sysText));

// 列出每个 @ 的上下文（码点级）
const hits = [];
for (let i = 0; i < sysText.length; i += 1) {
  if (sysText[i] !== '@') continue;
  hits.push({ index: i, before: sysText.slice(Math.max(0, i - 30), i), after: sysText.slice(i + 1, i + 30) });
}
console.log('\nsystem 内 @ 上下文:');
for (const h of hits) console.log(`  [${h.index}] ...${h.before}[@]${h.after}...`);

// 内核原文是否完整出现
const { FILE_REFERENCE_PROMPT } = await import('../lib/core.js');
console.log('\nsystem 是否含内核完整原文:', sysText.includes(FILE_REFERENCE_PROMPT));
console.log('system 是否含 "Tokens prefixed with" + @:', sysText.includes('Tokens prefixed with @'));
console.log('system 是否含 (at):', sysText.includes('(at)'));

// 其它消息里的 @
console.log('\n各消息 @ 计数:');
for (const [i, m] of body.messages.entries()) {
  const t = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');
  const n = allAt(t);
  if (n > 0) console.log(`  [${i}] role=${m.role} @=${n}`);
}

// tools 里
const toolsText = JSON.stringify(body.tools);
console.log('tools 里 @ 计数:', allAt(toolsText));
