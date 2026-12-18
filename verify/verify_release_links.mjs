// 校验仓库所有 Markdown / txt 里的 release 下载链接，对照**链接所指仓库**的
// GitHub Releases 资产清单。fork 的 Releases 可能是空的，但文档链接仍指向上游
// （angelky7/dsh-browser-control）的发布资产，所以不能拿 $GITHUB_REPOSITORY 的
// 清单来对账。每份 GitHub API 的 release 都带 `url`，里面能读出 owner/repo。
//
// 本地（Node 的 fetch 不走代理，所以资产清单先自己抓一份再喂进来）：
//   curl -s https://api.github.com/repos/angelky7/dsh-browser-control/releases?per_page=100 -o releases.json
//   node verify/verify_release_links.mjs releases.json
// CI 用 --repos 列出文档里提到的仓库，逐个抓清单后再把它们都传进来：
//   node verify/verify_release_links.mjs --repos
import { readFile, readdir } from "node:fs/promises";

/** 从文档里抓完整的 release 下载链接（owner/repo + tag + asset）。 */
const LINK = /github\.com\/([^/\s)\]"'`<>]+)\/([^/\s)\]"'`<>]+)\/releases\/download\/([^/\s)\]"'`<>]+)\/([^\s)\]"'`<>]+)/g;

async function readDocs() {
  const files = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".git" || e.name === "verify") continue;
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) await walk(p);
      else if (/\.(md|txt)$/i.test(e.name)) files.push(p);
    }
  };
  await walk(".");

  const links = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const m of text.matchAll(LINK)) {
      links.push({ file, repo: `${m[1]}/${m[2]}`, tag: m[3], asset: m[4] });
    }
  }
  return { files, links };
}

const args = process.argv.slice(2);
const docs = await readDocs();

if (args.includes("--repos")) {
  const repos = [...new Set(docs.links.map((l) => l.repo))].sort();
  for (const repo of repos) console.log(repo);
  process.exit(0);
}

const snapshotPaths = args.filter((arg) => !arg.startsWith("--"));
if (snapshotPaths.length === 0) snapshotPaths.push("releases.json");

/** GitHub API 的 release.url / html_url 里带的 owner/repo。 */
function releaseRepo(release) {
  const api = /api\.github\.com\/repos\/([^/]+)\/([^/]+)\/releases\//.exec(release.url ?? "");
  if (api !== null) return `${api[1]}/${api[2]}`;
  const html = /github\.com\/([^/]+)\/([^/]+)\/releases\//.exec(release.html_url ?? "");
  if (html !== null) return `${html[1]}/${html[2]}`;
  throw new Error(`release ${release.tag_name ?? "?"} has no repo URL — fetch the snapshot from api.github.com`);
}

const valid = new Set();
for (const snapshotPath of snapshotPaths) {
  const releases = JSON.parse(await readFile(snapshotPath, "utf8"));
  if (!Array.isArray(releases)) throw new Error(`${snapshotPath} 不是一个 release 数组`);
  for (const r of releases) {
    const repo = releaseRepo(r);
    for (const asset of r.assets ?? []) valid.add(`${repo}/${r.tag_name}/${asset.name}`);
  }
}

let bad = 0;
for (const link of docs.links) {
  const key = `${link.repo}/${link.tag}/${link.asset}`;
  const ok = valid.has(key);
  if (!ok) bad++;
  console.log(`${ok ? "OK  " : "DEAD"} ${key}   <- ${link.file}`);
}

console.log(`\n扫描文档 ${docs.files.length} 个，死链 ${bad} 条`);
if (bad > 0) process.exit(1);
