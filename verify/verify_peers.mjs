// 依赖声明实测（DSH 0.3 起）。
//
// 宿主兼容门禁先读 `engines.dsh`；写了它，`@deepseek-ai/dsh-*` 的 peerDependencies
// 对门禁就完全不起作用（实测：@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts
// 的 unmetRequirements）。0.2.1-alpha.3 之前反过来只看 peerDependencies。
//
// v1.0.8 曾栽在「同一段 peer 范围有两个读法」上：宿主门禁用
// `semver.satisfies(runtime, range, { includePrerelease: true })`，包管理器默认不带
// includePrerelease。现在门禁由 engines.dsh 单独决定；peer 范围只用于开发者装依赖
// 时对齐（本 profile 的 pnpm-workspace.yaml 已设 autoInstallPeers: false）。
//
// 这个台子检查：
//   1) engines.dsh 存在、是合法范围，且接受声明的宿主版本；
//   2) 包管理器视角：本地 devDependencies 版本满足 peer / dependency 范围；
//   3) 宿主包只能是 peer；schemastery 只能是 dependency；
//   4) 0.2.0-rc.2 起运行时已删除的 dsh-invariants / ./invariant 没有残留；
//   5) lib 产物里的裸 import 全部有声明。
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import semver from "semver";

let fails = 0;
const check = (name, ok, detail = "") => {
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -> " + detail : ""}`);
};

/** 本插件声明支持、并实际用于验收的宿主版本。 */
const SUPPORTED_HOSTS = ["0.3.0-rc.4"];
/** 宿主注入的包：必须是 peer，且只有 @deepseek-ai/dsh* 会被门禁检查。 */
const HOST_OWNED = ["@deepseek-ai/cordis", "@deepseek-ai/dsh-tools", "@deepseek-ai/dsh-settings"];
/** 跟着包一起发的纯工具库：官方插件（dsh-persona / dsh-skill）都放 dependencies。 */
const BUNDLED = ["@deepseek-ai/schemastery"];

const pkg = JSON.parse(await readFile("package.json", "utf8"));
const peers = pkg.peerDependencies ?? {};
const deps = pkg.dependencies ?? {};
const dev = pkg.devDependencies ?? {};

const installed = {};
for (const name of new Set([...Object.keys(peers), ...Object.keys(deps), ...Object.keys(dev)])) {
  try {
    installed[name] = JSON.parse(await readFile(`node_modules/${name}/package.json`, "utf8")).version;
  } catch {
    installed[name] = undefined;
  }
}

/* 1 —— 宿主门禁：engines.dsh 单独决定 */
check("package.json 声明了 engines.dsh", typeof pkg.engines?.dsh === "string" && pkg.engines.dsh.trim().length > 0,
  JSON.stringify(pkg.engines));
check("engines.dsh 是合法 semver 范围", typeof pkg.engines?.dsh === "string" && semver.validRange(pkg.engines.dsh) !== null,
  String(pkg.engines?.dsh));
for (const host of SUPPORTED_HOSTS) {
  check(`宿主门禁：dsh ${host} 满足 engines.dsh "${pkg.engines?.dsh}"`,
    typeof pkg.engines?.dsh === "string"
      && semver.satisfies(host, pkg.engines.dsh, { includePrerelease: true }),
    typeof pkg.engines?.dsh === "string" ? "" : "缺 engines.dsh");
}
check("不声明 engines.node（Node 版本由宿主决定）", pkg.engines?.node === undefined,
  pkg.engines?.node === undefined ? "" : JSON.stringify(pkg.engines.node));

/* 2 —— 包管理器视角：本地安装的版本要满足我们对外声明的范围 */
for (const [name, range] of Object.entries({ ...peers, ...deps })) {
  const have = installed[name];
  if (have === undefined) { check(`${name} 本地已安装`, false, "node_modules 里没有它"); continue; }
  check(`包管理器视角：${name}@${have} 满足 "${range}"`, semver.satisfies(have, range),
    semver.satisfies(have, range) ? "" : "satisfies=false");
}
for (const [name, range] of Object.entries(dev)) {
  const have = installed[name];
  if (have === undefined) { check(`devDependency ${name} 本地已安装`, false, "node_modules 里没有它"); continue; }
  check(`devDependency ${name}@${have} 满足 "${range}"`, semver.satisfies(have, range),
    semver.satisfies(have, range) ? "" : "satisfies=false");
}

/* 3 —— 归属：宿主包只能当 peer，工具库必须是 dependency */
for (const name of HOST_OWNED) {
  const why = !(name in peers) ? "peer 里缺它" : name in deps ? "同时出现在 dependencies，会装出第二份宿主包" : "";
  check(`${name} 声明为 peer 且没有同时是 dependency`, why === "", why);
}
for (const name of BUNDLED) {
  check(`${name} 声明为 dependency`, name in deps && !(name in peers), `dependencies=${deps[name] ?? "(无)"}`);
}
check("schemastery 用 ~", /^~\d+\.\d+\.\d+$/.test(deps["@deepseek-ai/schemastery"] ?? ""), deps["@deepseek-ai/schemastery"] ?? "");

/* 4 —— 已删除的运行时不变式配套不能残留 */
check("不再声明 @deepseek-ai/dsh-invariants",
  !("@deepseek-ai/dsh-invariants" in peers) && !("@deepseek-ai/dsh-invariants" in deps) && !("@deepseek-ai/dsh-invariants" in dev),
  "0.2.0-rc.2 起该包已从 DSH 运行时移除");
check("不再导出 ./invariant 子路径", pkg.exports?.["./invariant"] === undefined && !pkg.files?.includes("lib/invariant.js"));
check("不再有 invariant 源文件 / 产物", !existsSync("src/invariant.ts") && !existsSync("lib/invariant.js") && !existsSync("lib/types/invariant.d.ts"));

/* 5 —— 构建产物的 import 闭包：裸模块必须都有声明 */
const runtime = new Set();
for (const bundle of ["lib/index.js"]) {
  const code = await readFile(bundle, "utf8");
  const bare = [...code.matchAll(/from\s+"([^"./][^"]*)"/g)].map((m) => m[1]).filter((s) => !s.startsWith("node:"));
  for (const s of bare) runtime.add(s);
  const undeclared = [...new Set(bare)].filter((s) => !(s in deps) && !(s in peers));
  check(`${bundle} 的裸 import 全部有声明`, undeclared.length === 0,
    undeclared.length ? `没声明：${undeclared.join(", ")}` : `扫到 ${new Set(bare).size} 个：${[...new Set(bare)].join(", ") || "(无)"}`);
}
const asDeps = [...runtime].filter((s) => s in deps && HOST_OWNED.includes(s));
check("运行时引用的宿主包没有被塞进 dependencies", asDeps.length === 0, asDeps.join(", "));
console.log(`   产物运行时真正 import 的外部包：${[...runtime].join(", ")}`);

console.log(`\n结论：${fails === 0 ? "依赖声明同时过宿主门禁与包管理器两关" : fails + " 项不过"}`);
process.exit(fails ? 1 : 0);
