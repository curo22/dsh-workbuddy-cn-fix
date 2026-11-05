import test from 'node:test';
import assert from 'node:assert/strict';

/* ------------------------------------------------------------------ *
 * 插件外观：name / Config / apply / 不声明 inject
 * 这些约束保证 loader 能在真实 profile 里挂载它。
 * ------------------------------------------------------------------ */

const mod = await import('../lib/index.js');

test('导出 name 与 apply', () => {
  assert.equal(typeof mod.name, 'string');
  assert.equal(mod.name, 'dsh-workbuddy-cn-fix');
  assert.equal(typeof mod.apply, 'function');
});

test('不声明 inject —— 本插件只碰 globalThis.fetch，不该因服务缺失而不加载', () => {
  assert.equal(mod.inject, undefined);
});

test('Config 是 schemastery schema，能解析默认值与覆盖值', () => {
  assert.ok(mod.Config, 'Config 必须导出，否则设置面板没有表单');
  const defaults = mod.Config({});
  assert.equal(defaults.enabled, true);
  assert.deepEqual([...defaults.guardedHosts], ['copilot.tencent.com']);
  assert.equal(defaults.mode, 'anchor');
  assert.equal(defaults.verbose, false);

  const overridden = mod.Config({ enabled: false, mode: 'all', verbose: true });
  assert.equal(overridden.enabled, false);
  assert.equal(overridden.mode, 'all');
  assert.equal(overridden.verbose, true);
});

test('Config 拒绝非法 mode', () => {
  assert.throws(() => mod.Config({ mode: 'wild' }));
});

test('resolveConfig 把非法输入退成默认值而不是抛错', () => {
  const { config, warnings } = mod.resolveConfig({ mode: 'wild', guardedHosts: 'x' });
  assert.equal(config.mode, 'anchor');
  assert.deepEqual([...config.guardedHosts], ['copilot.tencent.com']);
  assert.ok(warnings.length >= 2);
});

/* ------------------------------------------------------------------ *
 * apply 行为：装 fetch、可卸载、停用时不装
 * ------------------------------------------------------------------ */

function makeCtx() {
  const disposers = [];
  const logs = [];
  return {
    ctx: {
      effect(factory) {
        disposers.push(factory());
      },
      logger() {
        return {
          info: (m) => logs.push(['info', m]),
          warn: (m) => logs.push(['warn', m]),
        };
      },
    },
    disposers,
    logs,
  };
}

test('apply 安装 fetch 包装，dispose 后还原', () => {
  const original = globalThis.fetch;
  const { ctx, disposers } = makeCtx();
  mod.apply(ctx, {});
  assert.notEqual(globalThis.fetch, original, 'apply 后 fetch 应被替换');
  assert.equal(disposers.length, 1);

  disposers[0]();
  assert.equal(globalThis.fetch, original, 'dispose 后 fetch 应还原');
});

test('apply 幂等：dispose 不覆盖别人后装的 fetch', () => {
  const { ctx, disposers } = makeCtx();
  mod.apply(ctx, {});
  const ours = globalThis.fetch;
  const foreign = async () => ({ ok: true });
  globalThis.fetch = foreign;
  disposers[0]();
  assert.equal(globalThis.fetch, foreign, 'dispose 不该抢回已被别人换掉的 fetch');
  void ours;
  globalThis.fetch = globalThis.fetch === foreign ? undefined : globalThis.fetch;
  // 复原，避免污染后续测试
  globalThis.fetch = undefined;
});

test('enabled=false 时不装 fetch，只打一条日志', () => {
  const original = globalThis.fetch;
  const { ctx, disposers, logs } = makeCtx();
  mod.apply(ctx, { enabled: false });
  assert.equal(globalThis.fetch, original);
  assert.equal(disposers.length, 0);
  assert.ok(logs.some(([, m]) => m.includes('停用')));
});

test('配置告警会打到 warn 日志', () => {
  const { ctx, logs } = makeCtx();
  mod.apply(ctx, { mode: 'wild' });
  assert.ok(logs.some(([level]) => level === 'warn'));
  const { disposers } = { disposers: [] };
  void disposers;
});

test('status 返回插件标识', () => {
  const s = mod.status();
  assert.equal(s.name, 'dsh-workbuddy-cn-fix');
  assert.deepEqual([...s.hosts], ['copilot.tencent.com']);
});
