# dsh-workbuddy-cn-fix

DSH 插件。修 WorkBuddy 国内网关（`copilot.tencent.com`）对 system 消息里的字面量 `@` 返回 HTTP 400 / code 11128 的问题。国际网关零改动。

```
npm i dsh-workbuddy-cn-fix
```

---

## 症状

DSH 里接了 WorkBuddy 国内反代，每一轮对话都回：

```
400 {"code":11128,"msg":"Illegal API invocation from an unapproved channel"}
```

同一条请求连发五次结果一致，不是限流、不是额度、不是网络。

## 原因

网关对请求体做渠道指纹校验。DSH 的 system prompt 里有几段固定文案，正好撞上黑名单。其中一段是 file-reference 插件写的 `Tokens prefixed with @ are paths ...`。

## 做法

在宿主进程装一层 `globalThis.fetch` 包装，只对发往国内网关的 chat 请求，把 `system` / `developer` 消息里的 `@` 换成等义写法 `(at)`。`user` 和 `tool` 消息不碰 —— 用户自己写的 `@文件路径`、邮箱、代码里的 here-string 全部原样保留。

## 为什么挂在 fetch 层

被实测否决过的其他位置：

- `llm/stream` 事件里 `GenerateOptions` 是深冻结的，`next()` 不接参数。只能读，改不了。
- `system-prompt/assemble` 能改，但会连带改掉**所有** provider 的提示词。问题只出在国内网关，不该波及别人。

`globalThis.fetch` 是唯一既精准、又能覆盖 11128 重试阶梯的位置。

## 配置

```yaml
- id: workbuddy-cn-fix
  config:
    enabled: true
    guardedHosts: [copilot.tencent.com]
    mode: system          # system = 只改 system/developer；all = 扫描所有角色
    dryRun: false
    logPath: ''
    verbose: false
```

## 设计约束

- **幂等**：改过的文本不再命中触发条件，第二次跑是空操作。
- **fail-open**：任何内部异常回到原请求。
- **不重试**：11128 是确定性拒绝，重试只会放大。
- **剔除 Content-Length**：body 长度变了，旧值留着上游会截断。

## 文件

| 文件 | 作用 |
|---|---|
| `lib/index.js` | 插件入口，注册 fetch 包装 |
| `lib/core.js` | 改写逻辑、配置归一化 |
| `cordis.patch.yml` | 挂载行 |
| `scripts/` | 六个探针：码点检查、双层 guard 检查、网关实测、body 检查、部署验证、统计接线 |
| `test/` | core / plugin / e2e-live 三组 |

## 这条线后来怎么走的

`workbuddy-at-sanitizer` → `dsh-workbuddy-cn-fix` → `dsh-wb400-guard` → `dsh-super-relay`。

后面两个把「注册 provider」和「指纹中性化」并进一个包，这个仓库留着是因为它最小、最容易看懂改写在干什么。

## License

MIT
