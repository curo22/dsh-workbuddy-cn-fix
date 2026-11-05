import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONFIG_DEFAULTS,
  DEFAULT_GUARDED_HOSTS,
  FILE_REFERENCE_PROMPT,
  createGuardedFetch,
  isGuardedHost,
  isGuardedUrl,
  normalizeConfig,
  rewriteAll,
  rewriteAnchor,
  rewriteChatBodyObject,
  rewriteJsonBody,
  urlOf,
} from '../lib/core.js';

const CN_URL = 'https://copilot.tencent.com/v2/chat/completions';
const GLOBAL_URL = 'https://www.workbuddy.ai/v2/chat/completions';

/* ------------------------------------------------------------------ *
 * 内核常量：必须与 dsh-file-reference 真身逐字一致
 * ------------------------------------------------------------------ */

test('FILE_REFERENCE_PROMPT 保留内核原文的两处 @（不能预先写成 (at)）', () => {
  const atCount = [...FILE_REFERENCE_PROMPT].filter((c) => c === '@').length;
  assert.equal(atCount, 2, '内核原文含 2 处 @');
  assert.ok(FILE_REFERENCE_PROMPT.startsWith('Tokens prefixed with @ are paths'));
  assert.ok(FILE_REFERENCE_PROMPT.endsWith('@"..." quotes a path containing spaces.'));
  assert.ok(!FILE_REFERENCE_PROMPT.includes('(at)'));
});

/* ------------------------------------------------------------------ *
 * host 判定
 * ------------------------------------------------------------------ */

test('isGuardedHost: 精确匹配、大小写、尾点', () => {
  assert.equal(isGuardedHost('copilot.tencent.com'), true);
  assert.equal(isGuardedHost('COPILOT.TENCENT.COM'), true);
  assert.equal(isGuardedHost('copilot.tencent.com.'), true);
  assert.equal(isGuardedHost('www.workbuddy.ai'), false);
  assert.equal(isGuardedHost('ev il'), false);
  assert.equal(isGuardedHost(''), false);
  assert.equal(isGuardedHost(null), false);
});

test('isGuardedHost: 以 . 开头做后缀匹配', () => {
  assert.equal(isGuardedHost('a.tencent.com', ['.tencent.com']), true);
  assert.equal(isGuardedHost('tencent.com', ['.tencent.com']), true);
  assert.equal(isGuardedHost('nottencent.com', ['.tencent.com']), false);
});

test('isGuardedUrl: 解析失败 fail-open', () => {
  assert.equal(isGuardedUrl(CN_URL), true);
  assert.equal(isGuardedUrl(GLOBAL_URL), false);
  assert.equal(isGuardedUrl('not a url'), false);
  assert.equal(isGuardedUrl(''), false);
});

test('urlOf 支持 string / URL / Request 形态', () => {
  assert.equal(urlOf(CN_URL), CN_URL);
  assert.equal(urlOf(new URL(CN_URL)), CN_URL);
  assert.equal(urlOf({ url: CN_URL }), CN_URL);
  assert.equal(urlOf(42), '');
});

/* ------------------------------------------------------------------ *
 * 文本改写
 * ------------------------------------------------------------------ */

test('rewriteAnchor 把文件引用说明里的 @ 换成 (at)，其余原样', () => {
  const input = `prefix\n${FILE_REFERENCE_PROMPT}\nsuffix`;
  const out = rewriteAnchor(input);
  assert.ok(out.includes('Tokens prefixed with (at) are paths'));
  assert.ok(out.includes('(at)"..." quotes a path containing spaces.'));
  assert.ok(out.startsWith('prefix\n'));
  assert.ok(out.endsWith('\nsuffix'));
  const atLeft = [...out].filter((c) => c === '@').length;
  assert.equal(atLeft, 0);
});

test('rewriteAnchor 幂等', () => {
  const once = rewriteAnchor(FILE_REFERENCE_PROMPT);
  assert.equal(rewriteAnchor(once), once);
});

test('rewriteAnchor 不误伤邮箱与无关 @', () => {
  const text = '联系 a@b.com，路径 @/tmp，这段没有文件引用说明';
  assert.equal(rewriteAnchor(text), text);
});

test('rewriteAll 兜底替换所有 @，且幂等', () => {
  const out = rewriteAll('a@b.com and @x');
  assert.equal(out, 'a(at)b.com and (at)x');
  assert.equal(rewriteAll(out), out);
});

/* ------------------------------------------------------------------ *
 * body 改写
 * ------------------------------------------------------------------ */

function cnBody() {
  return {
    model: 'deepseek-v4.1-flash',
    stream: true,
    messages: [
      { role: 'system', content: FILE_REFERENCE_PROMPT },
      { role: 'user', content: '看下 a@b.com 这个邮箱 @/tmp' },
      { role: 'assistant', content: '好的 @ 收到' },
      { role: 'tool', content: 'tool output @here' },
      { role: 'user', content: '继续' },
    ],
    tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
  };
}

test('rewriteChatBodyObject 只改 system，user/assistant/tool 原样', () => {
  const body = cnBody();
  assert.equal(rewriteChatBodyObject(body), true);
  assert.ok(body.messages[0].content.includes('(at)'));
  assert.equal(body.messages[1].content, '看下 a@b.com 这个邮箱 @/tmp');
  assert.equal(body.messages[2].content, '好的 @ 收到');
  assert.equal(body.messages[3].content, 'tool output @here');
  assert.equal(body.messages[4].content, '继续');
});

test('rewriteChatBodyObject 认 developer 角色（CN 路由归一前的形态）', () => {
  const body = { messages: [{ role: 'developer', content: FILE_REFERENCE_PROMPT }] };
  assert.equal(rewriteChatBodyObject(body), true);
  assert.ok(body.messages[0].content.includes('(at)'));
});

test('rewriteChatBodyObject 支持 content 块数组', () => {
  const body = {
    messages: [
      { role: 'system', content: [{ type: 'text', text: FILE_REFERENCE_PROMPT }, { type: 'text', text: 'keep me' }] },
    ],
  };
  assert.equal(rewriteChatBodyObject(body), true);
  assert.ok(body.messages[0].content[0].text.includes('(at)'));
  assert.equal(body.messages[0].content[1].text, 'keep me');
});

test('rewriteChatBodyObject 无改动时返回 false', () => {
  const body = { messages: [{ role: 'system', content: 'no at sign here' }, { role: 'user', content: 'a@b.com' }] };
  assert.equal(rewriteChatBodyObject(body), false);
});

test('rewriteChatBodyObject 畸形输入不抛错', () => {
  for (const bad of [null, undefined, [], 'str', 42, {}, { messages: 'x' }, { messages: [null, 1, 'x'] }]) {
    assert.equal(rewriteChatBodyObject(bad), false);
  }
});

test('rewriteJsonBody 未命中时返回入参原引用', () => {
  const raw = JSON.stringify({ messages: [{ role: 'system', content: 'clean' }] });
  const out = rewriteJsonBody(raw);
  assert.equal(out.changed, false);
  assert.equal(out.body, raw);
});

test('rewriteJsonBody 非 JSON / 非字符串原样透传', () => {
  const notJson = 'not json @ all';
  assert.deepEqual(rewriteJsonBody(notJson), { body: notJson, changed: false });
  assert.deepEqual(rewriteJsonBody(42), { body: 42, changed: false });
  assert.deepEqual(rewriteJsonBody(null), { body: null, changed: false });
});

test('rewriteJsonBody 命中后 body 可再解析，结构不变', () => {
  const raw = JSON.stringify(cnBody());
  const out = rewriteJsonBody(raw);
  assert.equal(out.changed, true);
  const parsed = JSON.parse(out.body);
  assert.equal(parsed.model, 'deepseek-v4.1-flash');
  assert.equal(parsed.tools.length, 1);
  assert.equal(parsed.messages.length, 5);
  assert.ok(parsed.messages[0].content.includes('(at)'));
});

test('rewriteJsonBody 幂等', () => {
  const once = rewriteJsonBody(JSON.stringify(cnBody()));
  const twice = rewriteJsonBody(once.body);
  assert.equal(twice.changed, false);
  assert.equal(twice.body, once.body);
});

/* ------------------------------------------------------------------ *
 * fetch 包装
 * ------------------------------------------------------------------ */

function recorder() {
  const calls = [];
  const impl = async (input, init) => {
    calls.push({ url: urlOf(input), body: init && init.body, headers: init && init.headers });
    return { ok: true, status: 200 };
  };
  return { calls, impl };
}

test('createGuardedFetch 改写国内网关请求', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({ fetchImpl: impl });
  const raw = JSON.stringify(cnBody());
  await guard.fetch(CN_URL, { method: 'POST', body: raw, headers: { 'content-type': 'application/json' } });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.includes('(at)'));
  assert.ok(!calls[0].body.includes('Tokens prefixed with @'));
  assert.equal(guard.stats.rewritten, 1);
});

test('createGuardedFetch 不动国际网关', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({ fetchImpl: impl });
  const raw = JSON.stringify(cnBody());
  await guard.fetch(GLOBAL_URL, { method: 'POST', body: raw });
  assert.equal(calls[0].body, raw);
  assert.equal(guard.stats.passedThrough, 1);
  assert.equal(guard.stats.rewritten, 0);
});

test('createGuardedFetch body 长度变化时丢掉旧 content-length', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({ fetchImpl: impl });
  const raw = JSON.stringify(cnBody());
  await guard.fetch(CN_URL, {
    method: 'POST',
    body: raw,
    headers: { 'content-type': 'application/json', 'Content-Length': String(raw.length) },
  });
  const headers = calls[0].headers;
  assert.equal(headers['Content-Length'], undefined);
  assert.equal(headers['content-type'], 'application/json');
});

test('createGuardedFetch 不改写非字符串 body', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({ fetchImpl: impl });
  const stream = { marker: true };
  await guard.fetch(CN_URL, { method: 'POST', body: stream });
  assert.equal(calls[0].body, stream);
  assert.equal(guard.stats.passedThrough, 1);
});

test('createGuardedFetch 改写异常时 fail-open 且 fetch 只调一次', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({ fetchImpl: impl });
  const evil = {
    toString() {
      throw new Error('boom');
    },
    get length() {
      throw new Error('boom');
    },
  };
  // 用会抛错的 Headers 触发内部异常路径
  const headers = new Proxy(
    {},
    {
      ownKeys() {
        throw new Error('boom');
      },
    },
  );
  const raw = JSON.stringify(cnBody());
  await guard.fetch(CN_URL, { method: 'POST', body: raw, headers });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, raw, '异常时用原始 body 放行');
  assert.equal(guard.stats.failed, 1);
  void evil;
});

test('createGuardedFetch 透传 fetch 的拒绝语义（不吞异常、不重试）', async () => {
  let n = 0;
  const impl = async () => {
    n += 1;
    throw new Error('network down');
  };
  const guard = createGuardedFetch({ fetchImpl: impl });
  await assert.rejects(() => guard.fetch(CN_URL, { method: 'POST', body: JSON.stringify(cnBody()) }), /network down/);
  assert.equal(n, 1);
});

test('createGuardedFetch 缺 fetchImpl 直接报类型错', () => {
  assert.throws(() => createGuardedFetch({ fetchImpl: null }), TypeError);
});

test('onEvent 观察者抛错不影响请求', async () => {
  const { calls, impl } = recorder();
  const guard = createGuardedFetch({
    fetchImpl: impl,
    onEvent: () => {
      throw new Error('observer boom');
    },
  });
  await guard.fetch(CN_URL, { method: 'POST', body: JSON.stringify(cnBody()) });
  assert.equal(calls.length, 1);
});

/* ------------------------------------------------------------------ *
 * 配置
 * ------------------------------------------------------------------ */

test('normalizeConfig 空输入给默认值', () => {
  const { config, warnings } = normalizeConfig();
  assert.deepEqual(config, { ...CONFIG_DEFAULTS, guardedHosts: [...CONFIG_DEFAULTS.guardedHosts] });
  assert.deepEqual(warnings, []);
});

test('normalizeConfig 非法输入永不抛错', () => {
  for (const bad of ['x', 42, [], true, () => {}]) {
    const { warnings } = normalizeConfig(bad);
    assert.equal(warnings.length, 1);
  }
});

test('normalizeConfig 逐字段校验', () => {
  const { config, warnings } = normalizeConfig({
    enabled: 'yes',
    guardedHosts: 'copilot.tencent.com',
    mode: 'wild',
    verbose: 1,
  });
  assert.equal(config.enabled, true);
  assert.deepEqual(config.guardedHosts, [...DEFAULT_GUARDED_HOSTS]);
  assert.equal(config.mode, 'anchor');
  assert.equal(config.verbose, false);
  assert.equal(warnings.length, 4);
});

test('normalizeConfig 空 guardedHosts 退回默认并告警', () => {
  const { config, warnings } = normalizeConfig({ guardedHosts: [] });
  assert.deepEqual(config.guardedHosts, [...DEFAULT_GUARDED_HOSTS]);
  assert.ok(warnings.some((w) => w.includes('为空')));
});

test('normalizeConfig 用户把国际网关写进列表时告警但不阻止', () => {
  const { config, warnings } = normalizeConfig({ guardedHosts: ['copilot.tencent.com', 'www.workbuddy.ai'] });
  assert.deepEqual(config.guardedHosts, ['copilot.tencent.com', 'www.workbuddy.ai']);
  assert.ok(warnings.some((w) => w.includes('workbuddy.ai')));
});
