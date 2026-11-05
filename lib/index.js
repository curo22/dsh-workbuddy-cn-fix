/**
 * dsh-workbuddy-cn-fix · 插件入口
 *
 * 解决：WorkBuddy 国内网关（copilot.tencent.com）对 system 消息里的字面量 `@`
 * 返回 HTTP 400 / code 11128「请求被拦截，请重新发送」，导致 DSH 走国内反代时
 * 每一轮对话都被拦。
 *
 * 做法：在宿主进程安装一层 globalThis.fetch 包装，只对发往国内网关的 chat 请求，
 * 把 system / developer 消息里的 `@` 换成等义写法 `(at)`。国际网关零改动。
 *
 * 为什么不用 llm/stream 事件：该事件的 GenerateOptions 是深冻结的，next() 也不接
 * 参数，只能读不能改。为什么不用 system-prompt/assemble：那会改掉所有 provider 的
 * 提示词，而问题只出在国内网关。fetch 层是唯一既精准又能覆盖 11128 重试阶梯的位置。
 */

import z from '@deepseek-ai/schemastery';

import {
  CONFIG_DEFAULTS,
  DEFAULT_GUARDED_HOSTS,
  createGuardedFetch,
  normalizeConfig,
} from './core.js';

/** Cordis 插件名，用于 loader 诊断。 */
export const name = 'dsh-workbuddy-cn-fix';

/**
 * 不声明 inject：本插件只碰 globalThis.fetch，不依赖任何服务。
 * 声明了反而会在服务缺失时让整个插件不加载。
 */

/** 配置 schema：设置面板里的表单。 */
export const Config = z.object({
  enabled: z.boolean().default(true).description('开启后，发往国内网关的 system 消息会把 @ 改写为 (at)'),
  guardedHosts: z
    .array(z.string())
    .default([...DEFAULT_GUARDED_HOSTS])
    .description('要防护的网关 host。以 . 开头表示后缀匹配。国际网关 workbuddy.ai 默认不在列表内'),
  mode: z
    .union([z.const('anchor'), z.const('all')])
    .default('anchor')
    .description('anchor 只改文件引用说明那一句（推荐）；all 会把 system 里所有 @ 全换掉'),
  verbose: z.boolean().default(false).description('在日志里打印每一次改写'),
});

/** 把用户在设置面板里的输入归一成可用配置，永不抛错。 */
export function resolveConfig(config) {
  const { config: resolved, warnings } = normalizeConfig(config);
  for (const warning of warnings) {
    // warnings 在 apply 里统一打到日志
    void warning;
  }
  return { config: resolved, warnings };
}

function makeLogger(ctx) {
  try {
    const logger = ctx.logger('workbuddy-cn-fix');
    return {
      info: (message) => logger.info(message),
      warn: (message) => logger.warn(message),
    };
  } catch {
    return {
      info: (message) => console.log(`[workbuddy-cn-fix] ${message}`),
      warn: (message) => console.warn(`[workbuddy-cn-fix] ${message}`),
    };
  }
}

export function apply(ctx, config) {
  const log = makeLogger(ctx);
  const { config: settings, warnings } = resolveConfig(config);
  for (const warning of warnings) log.warn(`配置：${warning}`);

  if (!settings.enabled) {
    log.info('已按配置停用');
    return;
  }

  if (typeof globalThis.fetch !== 'function') {
    log.warn('当前进程没有全局 fetch，插件不生效');
    return;
  }

  const guard = createGuardedFetch({
    fetchImpl: globalThis.fetch,
    hosts: settings.guardedHosts,
    mode: settings.mode,
    onEvent: settings.verbose
      ? (event) => {
          if (event.kind === 'rewritten') log.info(`已改写 ${event.url}（${event.bytesOut} 字节）`);
          else if (event.kind === 'failed') log.warn(`改写失败已放行 ${event.url}：${event.error}`);
        }
      : null,
  });

  const original = globalThis.fetch;
  globalThis.fetch = guard.fetch;

  ctx.effect(() => () => {
    if (globalThis.fetch === guard.fetch) globalThis.fetch = original;
  });

  log.info(
    `已启用：hosts=[${settings.guardedHosts.join(', ')}] mode=${settings.mode} ` +
      `（当前配置默认值 enabled=${CONFIG_DEFAULTS.enabled}）`,
  );
}

/** 诊断用：读当前进程里的防护统计。 */
export function status() {
  return { name, hosts: DEFAULT_GUARDED_HOSTS };
}
