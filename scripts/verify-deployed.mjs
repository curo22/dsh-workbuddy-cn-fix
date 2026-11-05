// 验证「已部署进 profile 的 wb400-guard」这条代码路径对真实国内网关有效。
// 不碰宿主进程，只 import 已部署的 dist 模块，用真实凭证打真实网关。
//
//   $env:WORKBUDDY_ELECTRON_BIN='D:\wkbd cn\WorkBuddy\WorkBuddyAI.exe'
//   node scripts/verify-deployed.mjs
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEPLOYED = 'C:\\Users\\罗雨\\Documents\\deepseek-harness\\default-workspace\\wb400-guard-pipeline\\dist\\wb400-guard\\lib\\index.js';
const PROFILE = process.env.DSH_PROFILE_DIR ?? 'C:\\Users\\罗雨\\.dsh\\profiles\\desktop';
const HB = `${PROFILE}\\node_modules\\dsh-workbuddy-connect\\lib\\host-heartbeat-vU86u9aU.js`;
const BODY_PATH = 'C:\\Users\\罗雨\\AppData\\Local\\Temp\\cn_fail_body.json';
const ENDPOINT = 'https://copilot.tencent.com/v2/chat/completions';

const guard = await import(pathToFileURL(DEPLOYED).href);
const { m: Store, S: CN } = await import(pathToFileURL(HB).href);

const credential = await new Store({ variant: CN }).resolve();
const raw = readFileSync(BODY_PATH, 'utf8');
const original = JSON.parse(raw);
const system = original.messages.find((m) => m.role === 'system').content;

const build = (sys) => ({
  model: 'deepseek-v4.1-flash',
  stream: true,
  max_tokens: 16,
  messages: [
    { role: 'system', content: sys },
    { role: 'user', content: 'reply with the single word: ok' },
  ],
});

const headers = () => ({
  Authorization: `Bearer ${credential.accessToken}`,
  'Content-Type': 'application/json',
  'X-User-Id': credential.uid,
  'X-Domain': credential.domain,
  'X-IDE-Type': 'WorkBuddy',
  'X-IDE-Name': 'WorkBuddy',
  'X-IDE-Version': '1.0.0',
  'X-Product': 'SaaS',
  'User-Agent': 'WorkBuddy/1.0.0 WorkBuddy/1.0.0',
});

// 走 guard 包装后的 fetch（内部会改写 body 再交给真 fetch）
const guarded = guard.createGuardedFetch({
  fetchImpl: (...args) => fetch(...args),
  hosts: guard.DEFAULT_GUARDED_HOSTS,
  mode: 'anchor',
});

async function post(sys, useGuard) {
  const body = JSON.stringify(build(sys));
  const send = useGuard
    ? (b, i) => guarded.fetch(ENDPOINT, i)
    : (b, i) => fetch(ENDPOINT, i);
  const res = await send(null, { method: 'POST', headers: headers(), body });
  const text = await res.text();
  return { status: res.status, text };
}

function line(label, r, expect) {
  const blocked = r.text.includes('11128');
  const got = r.status === 200 ? '200 PASS' : blocked ? '400 BLOCKED(11128)' : `400 OTHER`;
  const ok = expect === 'pass' ? r.status === 200 : blocked;
  console.log(`${label.padEnd(38)} ${got.padEnd(20)} ${ok ? '✔' : '✘'}`);
  if (!ok && !blocked) console.log('   ', r.text.slice(0, 160));
  return ok;
}

console.log('模块：', DEPLOYED);
console.log('已部署插件的 DEFAULT_GUARDED_HOSTS:', JSON.stringify(guard.DEFAULT_GUARDED_HOSTS));
console.log('');

const runGuardOff = async () => post(system, false);
const runGuardOn = async () => post(system, true);

const a = await runGuardOff();
const b = await runGuardOn();

const ok1 = line('完整 system · 不经插件', a, 'block');
const ok2 = line('完整 system · 经已部署插件', b, 'pass');

console.log('');
console.log('guard 统计:', JSON.stringify(guarded.stats));
console.log('');
if (ok1 && ok2) {
  console.log('结论：已部署的 wb400-guard 代码路径对真实国内网关有效（原样被拦 → 包装后 200）。');
  process.exit(0);
}
console.log('结论：未复现预期组合。');
process.exit(1);
