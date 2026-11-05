// 检查 wb400-guard 与 dsh-workbuddy-cn-fix 同时包装 globalThis.fetch 时的行为。
// 两者都幂等，但需要确认第二层不会破坏第一层的结果、也不会重复改写。
import { pathToFileURL } from 'node:url';

const WB = 'C:\\Users\\罗雨\\Documents\\deepseek-harness\\default-workspace\\wb400-guard-pipeline\\dist\\wb400-guard\\lib\\index.js';
const CN = 'C:\\Users\\罗雨\\Documents\\deepseek-harness\\default-workspace\\dsh-workbuddy-cn-fix\\lib\\core.js';

const wb = await import(pathToFileURL(WB).href);
const cn = await import(pathToFileURL(CN).href);

const kernel =
  'Tokens prefixed with @ are paths the user explicitly referenced. ' +
  'Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. ' +
  'A trailing slash marks a directory: list it when its contents matter. ' +
  'Anything else is a file: use the read tool when its contents are needed, ' +
  'and do not claim to have inspected it before reading. ' +
  '@"..." quotes a path containing spaces.';

const body = JSON.stringify({ messages: [{ role: 'system', content: kernel }] });
const at = (s) => [...s].filter((c) => c === '@').length;

// 第 1 层：wb400-guard
const l1 = wb.rewriteJsonBody(body, 'anchor');
console.log('第一层 wb400-guard    changed=', l1.changed, ' 剩余 @ =', at(l1.body));

// 第 2 层：cn-fix 作用在第一层结果上
const l2 = cn.rewriteJsonBody(l1.body, 'anchor');
console.log('第二层 cn-fix         changed=', l2.changed, ' 剩余 @ =', at(l2.body), '（幂等则应 changed=false）');

// 反向顺序
const r1 = cn.rewriteJsonBody(body, 'anchor');
const r2 = wb.rewriteJsonBody(r1.body, 'anchor');
console.log('反向：cn-fix          changed=', r1.changed, ' 剩余 @ =', at(r1.body));
console.log('反向：wb400-guard     changed=', r2.changed, ' 剩余 @ =', at(r2.body));

// 两层结果是否一致
console.log('');
console.log('两层结果一致:', l2.body === r2.body);
console.log('最终内容 @ 数:', at(l2.body));
console.log('语义完整性（原文其余部分未变）:', (() => {
  const a = JSON.parse(l2.body).messages[0].content;
  // 把 (at) 还原回 @ 后应与原文完全一致
  return a.split('(at)').join('@') === kernel;
})());
