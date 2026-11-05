// 真实网关 e2e：证明插件改写能让国内网关从 400/11128 变成 200。
// 用真实失败 body 做样本，用 profile 里的真实凭证发请求。
//
// 跑法（必须在 profile 目录下，才能解析 @deepseek-ai/* 依赖）：
//   $env:WORKBUDDY_ELECTRON_BIN='D:\wkbd cn\WorkBuddy\WorkBuddyAI.exe'
//   node <此文件>
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { rewriteJsonBody } from '../lib/core.js';

/* 凭证仓库与它的依赖只存在于 DSH profile 里，必须从 profile 绝对路径动态载入。 */
const profileDir = process.env.DSH_PROFILE_DIR ?? 'C:\\Users\\罗雨\\.dsh\\profiles\\desktop';
const hbPath = `${profileDir}\\node_modules\\dsh-workbuddy-connect\\lib\\host-heartbeat-vU86u9aU.js`;
const { m: WorkBuddyCredentialStore, S: CN_VARIANT } = await import(pathToFileURL(hbPath).href);

const CN_ENDPOINT = 'https://copilot.tencent.com/v2/chat/completions';
const BODY_PATH = 'C:\\Users\\罗雨\\AppData\\Local\\Temp\\cn_fail_body.json';

const raw = readFileSync(BODY_PATH, 'utf8');
const original = JSON.parse(raw);
const systemText = original.messages.find((m) => m.role === 'system').content;

/* 最小触发片段：b21 实测这一段的原样必 11128 */
const minimalSystem = systemText.slice(0, 1000) + systemText.slice(24865, 25865);

function buildBody(system, extra = {}) {
  return {
    model: 'deepseek-v4.1-flash',
    stream: true,
    max_tokens: 16,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: 'reply with the single word: ok' },
    ],
    ...extra,
  };
}

const store = new WorkBuddyCredentialStore({ variant: CN_VARIANT });
const credential = await store.resolve();

async function post(bodyObj) {
  const res = await fetch(CN_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${credential.accessToken}`,
      'Content-Type': 'application/json',
      'X-User-Id': credential.uid,
      'X-Domain': credential.domain,
      'X-IDE-Type': 'WorkBuddy',
      'X-IDE-Name': 'WorkBuddy',
      'X-IDE-Version': '1.0.0',
      'X-Product': 'SaaS',
      'User-Agent': 'WorkBuddy/1.0.0 WorkBuddy/1.0.0',
    },
    body: JSON.stringify(bodyObj),
  });
  const text = await res.text();
  return { status: res.status, text };
}

function summarize(label, result, note) {
  const ok = result.status === 200;
  const blocked = result.text.includes('11128');
  console.log(
    `${label.padEnd(34)} ${String(result.status).padEnd(4)} ${ok ? 'PASS' : blocked ? 'BLOCKED(11128)' : 'OTHER'}  ${note ?? ''}`,
  );
  if (!ok && !blocked) console.log('     body:', result.text.slice(0, 200));
  return ok;
}

console.log('=== 样本 ===');
console.log('原始 system 长度:', systemText.length);
console.log('最小触发片段长度:', minimalSystem.length);
console.log('');

const results = [];

const r1 = await post(buildBody(minimalSystem));
results.push(['最小片段·原样', summarize('最小片段·原样', r1, '(预期 BLOCKED)'), r1.status]);

const rewritten = rewriteJsonBody(JSON.stringify(buildBody(minimalSystem)));
const r2 = await post(JSON.parse(rewritten.body));
results.push(['最小片段·插件改写后', summarize('最小片段·插件改写后', r2, '(预期 PASS)'), r2.status]);

const r3 = await post(buildBody(systemText.slice(0, 20000)));
results.push(['前 2 万字符·原样', summarize('前 2 万字符·原样', r3, '(预期 PASS，对照)'), r3.status]);

const r4 = await post(buildBody(systemText));
results.push(['完整 42619 字符·原样', summarize('完整 42619 字符·原样', r4, '(预期 BLOCKED)'), r4.status]);

const rw4 = rewriteJsonBody(JSON.stringify(buildBody(systemText)));
const r5 = await post(JSON.parse(rw4.body));
results.push(['完整 42619 字符·改写后', summarize('完整 42619 字符·改写后', r5, '(预期 PASS)'), r5.status]);

console.log('');
console.log('=== 结论 ===');
const minimalBlocked = results[0][2] === 400;
const minimalFixed = results[1][2] === 200;
const fullBlocked = results[3][2] === 400;
const fullFixed = results[4][2] === 200;
if (minimalBlocked && minimalFixed && fullBlocked && fullFixed) {
  console.log('插件改写有效：原样被拦、改写后通过（最小片段与完整 system 均复现）。');
  process.exit(0);
} else {
  console.log('未完全复现预期组合，见上表。');
  process.exit(1);
}
