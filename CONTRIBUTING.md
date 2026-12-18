# 贡献指南

[English](docs/en/CONTRIBUTING.en.md)

## 仓库形状

- `src/` 是插件源码，`extension/` 是 MV3 扩展，两者**互不依赖**：扩展只连 WS。
- `lib/` 是构建产物，但**按约定提交进仓库**，这样 GitHub 安装零编译。改了 `src/` 必须重新构建并把 `lib/` 一起提交，否则发出去的包和源码不一致——v1.0.7 就这么栽过：`src/` 有 16 个工具，npm 里的 `lib/index.js` 只注册了 11 个。

## 开发流程

```bash
npm install
npm run check     # tsc --noEmit + tsdown 构建 + publint
npm run verify    # verify/ 里的实测台，会占用 127.0.0.1:9777
```

`npm run verify` 覆盖的是：配置解析（包内 patch 与 schema 默认谁赢）、三种宿主形状下 `apply()` 的行为、HTTP 面的鉴权与 WebSocket 升级来源、以及**发布产物 `lib/index.js`** 的同样行为。每条 issue 的结论都应能在这里复现，别把推断当实测。

只改 `extension/` 时不会动 `lib/`；只改文档时两个都可以不跑，但改动涉及下载链接要跑：

```bash
curl -s "https://api.github.com/repos/angelky7/dsh-browser-control/releases?per_page=100" -o /tmp/releases.json
node verify/verify_release_links.mjs /tmp/releases.json
```

## 打包扩展 zip

必须用 Python `zipfile` 或 `tar` 这类标准写法，产出要满足：**文件头就是 `PK\x03\x04`**（不能带 multipart 前言）、**条目分隔符为正斜杠**。Windows 资源管理器只认文件头，前面多出 162 字节的 `------formdata-undici-…` 就拒绝展开，而 7-Zip / `tar` / Python 会往里搜 `PK`，于是「一人解压失败、另一人包完好」会同时为真（issue #2）。上传后**匿名再下载一次**，核对头 4 字节、`unzip -t` 与条目分隔符；校验和按下面「发布」第 6 条写在 Release 正文里。

## 发布

1. 同步版本号：`package.json` 与 `extension/manifest.json`（改了扩展行为时）
2. `CHANGELOG.md` 的 `Unreleased` 段落落成正式版本标题；README / README.en 的下载链接与 `#vX.Y.Z` 引用改成新版本名
3. **先 `npm publish`，后打 tag / 建 Release**（v1.0.10 就是先把 Release 发出去了，结果用户装不到）。这台机器 `~/.npmrc` 的默认源是 npmmirror 镜像，**不能发布**；包里的 `publishConfig.registry` 已写死官方源，别再依赖命令行默认值。`files` 白名单不含 `verify/` 和 `extension/`，发包前确认 `lib/` 已是最新
4. **发布后要等镜像同步再宣布**：`dsh plugin add` 会把依赖**钉成确切版本号**，而宿主用的是用户自己的 registry（国内多半是 `registry.npmmirror.com`）。镜像没跟上时 pnpm 直接 `ERR_PNPM_NO_MATCHING_VERSION`，安装失败。核对两条：`curl https://registry.npmjs.org/@angelky7%2F<pkg>` 与 `curl https://registry.npmmirror.com/@angelky7%2F<pkg>`，**两边都要看到该版本、且 `dist-tags.latest` 也跟上**，再说「装 XX 版」
4b. **还有一个 24 小时的「包龄」闸门会造成同类抱怨。** dsh 的 profile 自带 `minimumReleaseAge: 1440`（实测在 `node_modules/.pnpm-workspace-state-v1.json` 里），发布未满 24 小时的版本被拦时报 `ERR_PNPM_NO_MATURE_MATCHING_VERSION`，报文里带 `was published at …, within the minimumReleaseAge cutoff (…)`。**判据**：`NO_MATCHING_VERSION` = 你配置的源里没这个版本（镜像滞后）；`NO_MATURE_MATCHING_VERSION` = 有，只是太新，只能等满 cutoff。宣布「装 XX 版」之前把这两条都排掉，否则刚发完就会收到装不上的 issue。
5. 打 tag、建 Release，资产沿用现有命名：`DSH-Browser-Control-vX.Y.Z.zip`（扩展）、`dsh-browser-control-plugin-vX.Y.Z.zip`（插件）
6. **插件离线包里必须有 `cordis.patch.yml`**——`package.json` 的 `dsh.bundle.patch` 指向它，v1.0.7 那份资产漏了这个文件，离线安装就等于没挂载；扩展包必须含 `extension/` 下全部文件（含 `icons/`）
7. **校验和写在 Release 正文里，不要上传 `.sha256` 附件**：正文列 文件名 / 字节数 / SHA-256（必要时加 MD5），上传后匿名下载回来核对头 4 字节、`unzip -t` 与条目分隔符；最后跑 `verify_release_links.mjs` 确认文档链接不是死链
8. **建完 Release 之后把那次 CI 重跑一次**（`gh run rerun <id> --failed` 或页面上的 Re-run failed jobs）：链接审计那一步要看的是「文档里的 release 下载链接是否存在」，而 push 与建 Release 之间必然有几分钟空窗，这一步在 Release 建好前一定红 —— 1.0.9 与 1.0.11 都是这样，别误判成产物问题

## 写宿主适配时会踩的坑

- `dsh-settings` 的导出面按版本变：`0.1.2-rc.1` 有 `register`，`0.1.7-rc.2` / `0.2.0-rc.2` 只有 `SettingsForms`（`configure/describe/update/replace/mutate`）。不用装宿主，`npm pack @deepseek-ai/dsh-settings@<ver>` 解包 grep 就能确认。
- schemastery 的 schema 本身就是校验函数：`Config(data)` 直接返回补齐默认值后的对象，没有 `.parse()`。
- cordis 的 `ctx.effect(execute, label)`，`execute` 的**返回值**才是 teardown 函数，所以注册 disposer 写成 `ctx.effect(() => dispose, 'label')`。
- 桥接的 Token 是唯一的实际边界，回环绑定不是。任何放宽 HTTP 面的改动都要同时考虑 `Origin` 与 `Host`（WebSocket 握手不受 CORS 约束）。
- **本机 `npm config get registry` 指的是 `registry.npmmirror.com`，它会滞后。** 判断「npm 上到底有没有某个版本」必须显式走官方源：`npm view <pkg> versions --registry=https://registry.npmjs.org/`，或直接 `curl https://registry.npmjs.org/<转义后的包名>`。踩过一次：拿镜像的结果断言「1.0.9 从没发布」，而官方源文档里它是 `2026-10-10T13:42:43Z` 就发出去了。
- **DSH 兼容门禁先读 `engines.dsh`（0.2.1-alpha.3 起）。** 写了它，`@deepseek-ai/dsh*` 的 peerDependencies 对门禁就完全不起作用；没写才逐个查 peer。门禁用 `semver.satisfies(runtimeVersion, range, { includePrerelease: true })`，所以预发布版也要写进范围里：当前是 `"engines": { "dsh": "^0.3.0-rc.4" }`，接受 0.3.0-rc.4、后续 0.3.0-rc.x 与 0.3.x。实测实现在 `@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts` 的 `unmetRequirements`；`verify_peers.mjs` 用宿主同款 semver 跑一遍。
- **peer 范围仍有两个读者**：宿主门禁（有 engines.dsh 时不看 peer）和包管理器（pnpm / npm 默认语义**不带** includePrerelease）。所以 peerDependencies 写当前宿主世代的 `^` 范围（`^0.3.0-rc.4`），devDependencies 钉实际构建用的版本（0.3.0-rc.4）；本 profile 的 pnpm 已设 `autoInstallPeers: false`，不会自动拉一份旧宿主包。
- **不要加 `engines.node`。** 官方 dsh 插件一个都没写，Node 版本归宿主决定，留着它只是给 `engine-strict` 的用户多摆一个会拒绝安装的开关（门禁不读它）。
- 宿主注入的包（cordis / dsh-tools / dsh-settings）**只能是 peer**，不能同时出现在 `dependencies`——装出第二份宿主包会让服务注入/工具注册失效。`@deepseek-ai/dsh-invariants` 在 DSH 0.2.0-rc.2 已从运行时移除，配套的 `<package>/invariant` 子路径也不再有：别加回依赖或导出，源码里也不要留 `./invariant` 入口。纯工具库 `@deepseek-ai/schemastery` 反过来必须是 `dependencies`（官方插件也是这么做的，`~3.20.1`）。

## 提交规范

- 一个 PR 只做一件事，拆分独立改动
- 提交信息用英文，格式：`feat: xxx` / `fix: xxx` / `docs: xxx`
- 改了 `src/` 就把重新构建的 `lib/` 一起提交，别让它落后
- 修 issue 的提交里写清**实测证据**（跑了什么、看到什么），而不是只写结论

## 报告问题

提 Issue 时请附上：dsh 版本、Chrome/Edge 版本、桥接状态页（`http://127.0.0.1:9777/`）的输出、`netstat -ano | findstr :9777` 的结果，以及 npm 包的版本号（`npm ls dsh-browser-control`）。

更多实测台的坑与结论记录见 [verify/README.md](verify/README.md)。

