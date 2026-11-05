/**
 * dsh-workbuddy-cn-fix · 核心逻辑（纯函数，可独立测试）
 *
 * 背景：WorkBuddy 国内网关（copilot.tencent.com）会对 chat 请求的 system 消息做内容校验，
 * 命中字面量 `@` 即返回 HTTP 400 / code 11128「请求被拦截，请重新发送」。
 * DSH 内核 dsh-file-reference 注入的 FILE_REFERENCE_PROMPT 恰好含两处 `@`，
 * 于是任何走国内网关的 DSH 会话都会被拦。
 *
 * 本模块只做一件事：在出站 body 里把 system/developer 消息中的 `@` 换成等义写法 `(at)`。
 * 国际网关（www.workbuddy.ai）接受原文，默认不处理。
 *
 * 不变量：
 *  1. 只改 system / developer 的 content，user / assistant / tool 一律不动。
 *  2. 只改发往 guardedHosts 的请求。
 *  3. 非字符串 body、非 JSON body、无 body 请求原样透传。
 *  4. 幂等：f(f(x)) === f(x)。
 *  5. 未命中时返回入参原引用，不重新序列化。
 *  6. 内部任何异常都 fail-open 到原始请求。
 */

/** 内核 FILE_REFERENCE_PROMPT 原文（dsh-file-reference 0.2.0-rc.2，两处 @）。 */
export const FILE_REFERENCE_PROMPT =
  'Tokens prefixed with @ are paths the user explicitly referenced. ' +
  'Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. ' +
  'A trailing slash marks a directory: list it when its contents matter. ' +
  'Anything else is a file: use the read tool when its contents are needed, ' +
  'and do not claim to have inspected it before reading. ' +
  '@"..." quotes a path containing spaces.';

/** 宽松锚点：内核若微调句子，这句开头的形态最稳定，单独替换它即可通过网关。 */
export const LOOSE_ANCHOR = 'Tokens prefixed with @';

/** 默认防护的网关 host。国际网关 www.workbuddy.ai 不在其中。 */
export const DEFAULT_GUARDED_HOSTS = Object.freeze(['copilot.tencent.com']);

/** 视作系统消息的 role。CN 路由会把 developer 归一成 system，两边都认。 */
const SYSTEM_ROLES = new Set(['system', 'developer']);

/** 配置默认值。 */
export const CONFIG_DEFAULTS = Object.freeze({
  enabled: true,
  guardedHosts: DEFAULT_GUARDED_HOSTS,
  mode: 'anchor',
  verbose: false,
});

const MODES = new Set(['anchor', 'all']);

/* ------------------------------------------------------------------ *
 * host / url 判定
 * ------------------------------------------------------------------ */

/** host 匹配：精确匹配；以 "." 开头的条目做后缀匹配。忽略大小写与尾点。 */
export function isGuardedHost(hostname, hosts = DEFAULT_GUARDED_HOSTS) {
  if (typeof hostname !== 'string' || hostname === '') return false;
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const list = Array.isArray(hosts) ? hosts : DEFAULT_GUARDED_HOSTS;
  for (const raw of list) {
    if (typeof raw !== 'string' || raw === '') continue;
    const entry = raw.toLowerCase().replace(/\.$/, '');
    if (entry.startsWith('.')) {
      if (host === entry.slice(1) || host.endsWith(entry)) return true;
    } else if (host === entry) {
      return true;
    }
  }
  return false;
}

/** 从 fetch 的 input 取 URL 字符串；取不到返回空串。 */
export function urlOf(input) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === 'object' && typeof input.url === 'string') return input.url;
  return '';
}

/** 该 URL 是否在防护范围内。解析失败按不命中处理（fail-open）。 */
export function isGuardedUrl(url, hosts = DEFAULT_GUARDED_HOSTS) {
  if (typeof url !== 'string' || url === '') return false;
  try {
    return isGuardedHost(new URL(url).hostname, hosts);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * 文本与 body 改写
 * ------------------------------------------------------------------ */

/** anchor 模式：只改文件引用说明里的 @，其余语义原样保留。 */
export function rewriteAnchor(text) {
  let out = text;
  if (out.includes(FILE_REFERENCE_PROMPT)) {
    out = out.split(FILE_REFERENCE_PROMPT).join(FILE_REFERENCE_PROMPT.replaceAll('@', '(at)'));
  }
  if (out.includes(LOOSE_ANCHOR)) {
    out = out.split(LOOSE_ANCHOR).join('Tokens prefixed with (at)');
  }
  if (out.includes('@"')) out = out.split('@"').join('(at)"');
  return out;
}

/** all 模式：system 文本里所有 @ 全换。兜底用，语义损失更大。 */
export function rewriteAll(text) {
  return text.replaceAll('@', '(at)');
}

function rewriteText(text, mode) {
  if (typeof text !== 'string') return text;
  if (!text.includes('@')) return text;
  return mode === 'all' ? rewriteAll(text) : rewriteAnchor(text);
}

function walkContent(value, mode, state) {
  if (typeof value === 'string') {
    const next = rewriteText(value, mode);
    if (next !== value) state.changed = true;
    return next;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) value[i] = walkContent(value[i], mode, state);
    return value;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = walkContent(value[key], mode, state);
    return value;
  }
  return value;
}

/** 就地改写已解析的 chat body，返回是否发生改动。只走 messages[].content 且只对系统角色。 */
export function rewriteChatBodyObject(body, mode = 'anchor') {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const messages = body.messages;
  if (!Array.isArray(messages)) return false;
  const state = { changed: false };
  for (const message of messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) continue;
    const role = typeof message.role === 'string' ? message.role.toLowerCase() : '';
    if (!SYSTEM_ROLES.has(role)) continue;
    if (message.content === undefined) continue;
    message.content = walkContent(message.content, mode, state);
  }
  return state.changed;
}

/** 改写原始 JSON 字符串 body，返回 { body, changed }。未改动时 body 是入参原引用。 */
export function rewriteJsonBody(raw, mode = 'anchor') {
  if (typeof raw !== 'string') return { body: raw, changed: false };
  if (!raw.includes('@')) return { body: raw, changed: false };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { body: raw, changed: false };
  }
  if (!rewriteChatBodyObject(parsed, mode)) return { body: raw, changed: false };
  return { body: JSON.stringify(parsed), changed: true };
}

/** 去掉 Content-Length：body 长度变了，旧值会让上游按旧长度截断或挂起。 */
function dropContentLength(headers) {
  if (!headers) return headers;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const out = new Headers();
    headers.forEach((value, key) => {
      if (key.toLowerCase() !== 'content-length') out.append(key, value);
    });
    return out;
  }
  if (Array.isArray(headers)) {
    return headers.filter((pair) => Array.isArray(pair) && String(pair[0]).toLowerCase() !== 'content-length');
  }
  const out = {};
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === 'content-length') continue;
    out[key] = headers[key];
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * fetch 包装
 * ------------------------------------------------------------------ */

/**
 * 包装一个 fetch。命中并改写才换 body；任何内部异常 fail-open；
 * fetchImpl 每次请求只调用一次（异常不重试、不吞）。
 */
export function createGuardedFetch(options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    hosts = DEFAULT_GUARDED_HOSTS,
    mode = 'anchor',
    onEvent = null,
  } = options;

  if (typeof fetchImpl !== 'function') throw new TypeError('createGuardedFetch: fetchImpl must be a function');

  const stats = { total: 0, rewritten: 0, passedThrough: 0, failed: 0, lastEvent: null };

  const emit = (event) => {
    stats.lastEvent = event;
    if (typeof onEvent !== 'function') return;
    try {
      onEvent(event);
    } catch {
      /* 观察者异常不影响请求 */
    }
  };

  const guardedFetch = async function guardedFetch(input, init) {
    stats.total += 1;
    let nextInit = init;
    let rewrittenOutcome = null;
    try {
      const url = urlOf(input);
      if (isGuardedUrl(url, hosts)) {
        const rawBody = init && init.body;
        if (typeof rawBody === 'string') {
          const outcome = rewriteJsonBody(rawBody, mode);
          if (outcome.changed) {
            rewrittenOutcome = outcome;
            nextInit = { ...init, body: outcome.body };
            if (nextInit.headers) nextInit.headers = dropContentLength(nextInit.headers);
          }
        }
      }
    } catch (error) {
      stats.failed += 1;
      emit({ kind: 'failed', url: urlOf(input), error: String(error && error.message ? error.message : error) });
      rewrittenOutcome = null;
      nextInit = init;
    }

    if (rewrittenOutcome) {
      stats.rewritten += 1;
      emit({ kind: 'rewritten', url: urlOf(input), bytesOut: rewrittenOutcome.body.length, mode });
    } else {
      stats.passedThrough += 1;
    }

    return fetchImpl(input, nextInit);
  };

  return { fetch: guardedFetch, stats };
}

/* ------------------------------------------------------------------ *
 * 安装 / 卸载
 * ------------------------------------------------------------------ */

let installed = null;

/** 安装到 globalThis.fetch。返回 uninstall，重复调用安全。 */
export function installFetchGuard(options = {}) {
  if (installed) return installed.uninstall;
  const original = globalThis.fetch;
  const guard = createGuardedFetch({ ...options, fetchImpl: original });
  globalThis.fetch = guard.fetch;
  const uninstall = () => {
    if (globalThis.fetch === guard.fetch) globalThis.fetch = original;
    installed = null;
  };
  installed = { guard, uninstall, original };
  return uninstall;
}

/** 读当前安装状态。 */
export function guardState() {
  return installed ? { installed: true, stats: installed.guard.stats } : { installed: false };
}

/* ------------------------------------------------------------------ *
 * 配置归一化（永不抛错：配置写错不能让 Harness 起不来）
 * ------------------------------------------------------------------ */

export function normalizeConfig(input) {
  const warnings = [];
  const config = { ...CONFIG_DEFAULTS, guardedHosts: [...CONFIG_DEFAULTS.guardedHosts] };
  if (input === undefined || input === null) return { config, warnings };
  if (typeof input !== 'object' || Array.isArray(input)) {
    warnings.push('config 不是对象，已全部使用默认值');
    return { config, warnings };
  }

  if (typeof input.enabled === 'boolean') config.enabled = input.enabled;
  else if (input.enabled !== undefined) warnings.push('enabled 必须是 boolean，已忽略');

  if (Array.isArray(input.guardedHosts)) {
    const hosts = input.guardedHosts.filter((h) => typeof h === 'string' && h.trim() !== '');
    if (hosts.length === 0) warnings.push('guardedHosts 为空，已退回默认网关；要关闭请用 enabled=false');
    else config.guardedHosts = hosts.map((h) => h.trim());
  } else if (input.guardedHosts !== undefined) warnings.push('guardedHosts 必须是字符串数组，已忽略');

  if (typeof input.mode === 'string') {
    if (MODES.has(input.mode)) config.mode = input.mode;
    else warnings.push(`mode 只能是 ${[...MODES].join(' / ')}，已退回 anchor`);
  } else if (input.mode !== undefined) warnings.push('mode 必须是字符串，已忽略');

  if (typeof input.verbose === 'boolean') config.verbose = input.verbose;
  else if (input.verbose !== undefined) warnings.push('verbose 必须是 boolean，已忽略');

  if (config.guardedHosts.some((h) => h.replace(/^\./, '') === 'workbuddy.ai' || h.endsWith('.workbuddy.ai'))) {
    warnings.push('guardedHosts 含国际网关 workbuddy.ai；该网关接受原文，改写属于多余动作');
  }

  return { config, warnings };
}
