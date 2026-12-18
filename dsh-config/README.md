# dsh 配置参考

安装方式见 [README](../README.md)。本文只说明插件的配置项含义，供需要自定义默认值的用户参考。

## 安装提示
官方源与镜像可能不一致：安装若报 `ERR_PNPM_NO_MATCHING_VERSION`，一般是**镜像还没同步**（`dsh plugin add` 会把依赖钉成确切版本号，而 pnpm 用的是你配置的源，国内默认常常是 `registry.npmmirror.com`），不是包出了问题。三条解法见 [README 的安装一节](../README.md#方式-a从-npm-安装推荐)。

## cordis.patch.yml 字段

插件包根目录的 `cordis.patch.yml` 声明默认配置：

```yaml
- insert:
    - id: browser-bridge
      name: '@angelky7/dsh-browser-control'
      config:
        enabled: true
        port: 9777
        token: dsh-local
```

| 字段 | 默认值 | 说明 |
|---|---|---|
| `id` | `browser-bridge` | 插件实例 ID，勿改 |
| `name` | `@angelky7/dsh-browser-control` | npm 包名，即 Loader 的解析目标 |
| `config.enabled` | `true` | 默认开启，装好即监听（v1.0.6+）。这里写 `false` 会覆盖 schema 默认值，导致 9777 无监听（issue #4）；想关掉请用下面「覆盖默认值」的整行覆盖写法 |
| `config.port` | `9777` | 本地桥接服务端口（127.0.0.1，仅监听回环） |
| `config.token` | `dsh-local` | 扩展与桥接的握手令牌；多用户环境建议改掉 |
| `config.shotsDir` | `dsh-browser-shots` | 截图/PDF/MHTML 的默认落盘目录；相对路径按进程工作目录解析（dsh 下就是当前 profile 目录） |
| `config.stateDir` | 留空 = 自动 | 命令 journal 的落盘目录（`<stateDir>/journal.jsonl`）。留空时激活后取宿主 `profileContext.dir`，落到 `<profile>/dsh-browser-control`（通常是 `~/.dsh/profiles/<名字>/dsh-browser-control`）；拿不到 profile 上下文时依次按 `$DSH_PROFILE_DIR`、`$DSH_HOME/profiles/$DSH_PROFILE`、`$DSH_HOME`、`~/.dsh` 推导。目录按需创建：没有命令写入就不会留下空目录。显式配置优先，可改成任意绝对路径 |
| `config.readOnly` | `false` | 只读档：开启后拒绝一切会改变页面或浏览器状态的命令（点击/输入/按键/导航/滚动/标签页操作/视口模拟/弹窗策略/清缓冲），只留读页面与读日志。见下「两个闸门」 |
| `config.allowScript` | `true` | 是否允许 `browser_evaluate` 在页面里执行任意脚本。关掉它仍然可以点击和读页面 —— 单开只读档**不等于**拿掉了任意脚本能力（eval 能做其它工具能做的所有事） |

## 覆盖默认值

不想改包内文件的话，在你的 profile 覆盖层（`$DSH_HOME/profiles/<名字>/cordis.patch.yml`，它作用在 bundle 层之后）里按 `id` 覆盖 `browser-bridge`。写法是一个带 `id`、不带 `insert` 的 patch 项：

```yaml
- id: browser-bridge
  name: '@angelky7/dsh-browser-control'
  config:
    enabled: false
    port: 8888
    token: dsh-local
```

> **不要写成 `- merge: [...]`。** 当前 Loader 的 patch 方言里没有 `merge` 这种操作，这样的项既没有非空 `id` 也没有 `insert`，会被当成「匹配不到行」直接跳过——配置看着写了，其实没生效。覆盖只有两种：`insert` 追加行，或带 `id` 命中已有行后替换字段。
>
> `config` 是**整行替换**，不做深度合并：覆盖层里没写的字段回到插件 schema 的默认值，不会继承 bundle 里那份 config。所以要保留改过的端口、令牌、`stateDir`，就在覆盖层里一并写全。

## 两个闸门

```yaml
- id: browser-bridge
  name: '@angelky7/dsh-browser-control'
  config:
    readOnly: true      # 只读档：只允许读页面/读日志
    allowScript: false  # 顺便把 browser_evaluate 关掉
```

这段同样是整行替换：如果改过 `port` / `token` / `stateDir`，把它们一起写上，否则会回到默认值。

- 被拦的命令**不会发到浏览器**：插件在把命令交给扩展之前就拒绝，副作用为零，错误码是
  `blocked_by_policy`（`effectState=not_started`），文案里写明改哪个字段。
- 只读档白名单是「读页面 + 读扩展缓冲」那 11 条（`content` / `find` / `snapshot` /
  `screenshot` / `pdf` / `wait` / `tabs.list` / `console.log` / `network.log` /
  `ping` / `browser.info`），其余一律拒绝 —— **默认拒绝**，扩展以后新增命令时不会自动放行。
- **`browser_cleanup` 也被只读档拒**：它不发命令给扩展，而是在插件进程里逐条 `rm` 本机文件，
  所以它不经过上面那张表，由 `cleanup()` 自己站一次闸门。删除不可逆，「只读」不该允许它。
- **`browser_hold` 按动作判**：`on` / `off` 会往页面插/删宿主元素（改 DOM），只读档拒绝；
  `action: "status"` 只读状态，放行——只读档不该连看一眼浮层状态都不让。
- 两项都改完重启 dsh 生效。
- 边界：这两个开关约束的是**模型走的那条工具面**。HTTP 面（`/api/command`，要你的 token）
  是你的通道，不受影响；同理它也不是「防有权限的人」，真要冻结整个浏览器扩展请用扩展弹窗里的
  「锁定」（README 的「一键冻结」一节）。

## 设置页里到底有没有这一节（issue #5）

npm 发布的 bundle 只有宿主侧 `lib/index.js`，没有浏览器端模块，卡片不是插件画的：

- dsh 0.1.7+ / 0.2.x（dsh-settings 0.1.7-rc.2 起）：宿主自己按插件 `Config` schema 投影出设置节，所以看得到、也能改。
- dsh 0.1.2 及更早：设置 → 插件 里**没有**条目（没有客户端半区认领命名空间，宿主就不渲染），只能改配置文件。

两边通用的做法就是下面「覆盖默认值」那份 profile 覆盖层。

## 状态页

桥接启动后可访问 `http://127.0.0.1:9777/` 查看连接状态；扩展工具栏图标绿点呼吸 = 已连接。
