#!/usr/bin/env node
'use strict';
/* PlanQuest 版本号唯一真源校验 + 双栈汇合工具
 *
 * ===== 定稿规则（含三条微调）=====
 * 一、双栈定位：Electron = Java Edition 位（稳定主力，发干净正式版）；
 *     Tauri = Bedrock Edition 位（预览线，snapshot → pre → rc → 正式）。
 *     栈名只进展示名 / 文件名 / 构建元数据，绝不进 SemVer 本体（0.x 特例除外）。
 *
 * 二、格式：MAJOR.MINOR.PATCH[-阶段.N][+构建元数据]
 *     1.x+ 阶段：3.1.0-snapshot.1 / -pre.1 / -rc.1 / 3.1.0
 *     0.x 阶段（微调1）：本身不保证稳定，不设预发布梯队，
 *       直接 0.4.0-tauri.1 / 0.4.0-electron.1；栈名允许进 prerelease。
 *
 * 三、递增（微调2）：Electron 与 Tauri 的 MINOR/PATCH 各自独立递增、互不等待。
 *     Electron 修 Bug → 3.0.1；Tauri 同时加功能 → 3.1.0-snapshot.1；
 *     两者最终取 MAX 对齐汇合到 3.2.0（用 --merge 计算）。
 *
 * 四、排序：snapshot < pre < rc < 正式（自定义阶段序，不是字典序）。
 *
 * 五、代号（微调3）：只在 Changelog 标题 / 关于页展示；
 *     不进 tag、不进安装包文件名、不进 Release title、不进更新日志 JSON。
 *
 * 八、唯一真源：根 package.json 的 version 是唯一真源；
 *     tauri.conf.json / Cargo.toml 由本脚本校验一致，禁止手抄。
 *     打 tag 前跑本脚本，不一致直接 exit 1（CI fail）。
 *
 * 用法：
 *   node tools/check-version.js                    # 校验三处一致 + SemVer 合法
 *   node tools/check-version.js --ci               # CI 模式，额外校验 tag 强一致
 *   node tools/check-version.js --channel          # 输出通道 stable/snapshot/pre/rc
 *   node tools/check-version.js --merge 3.0.1 3.1.0-snapshot.1   # 取 MAX 汇合
 *   node tools/check-version.js --codename="Focus Found"         # 代号隔离检查
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const CI = ARGS.includes('--ci');
const CHANNEL_ONLY = ARGS.includes('--channel');
const MERGE = ARGS.includes('--merge');
const CODENAME_ARG = ARGS.find(a => a.startsWith('--codename='));

// SemVer 2.0.0 正则（含 prerelease / build metadata）
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const STAGES = ['snapshot', 'pre', 'rc']; // 定稿第四条的自定义阶段序
const STACKS = ['tauri', 'electron'];      // 0.x 特例允许的栈名

function read(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}
function parse(v) {
  const m = String(v).match(SEMVER);
  if (!m) return null;
  return { raw: v, major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null, build: m[5] || null };
}

/* ---- 按定稿第四条比较大小：snapshot < pre < rc < 正式 ---- */
function cmp(aRaw, bRaw) {
  const a = parse(aRaw), b = parse(bRaw);
  if (!a || !b) return NaN;
  for (const k of ['major', 'minor', 'patch']) {
    if (a[k] !== b[k]) return a[k] - b[k];
  }
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;   // 正式 > 预发布
  if (!b.pre) return -1;
  const ai = a.pre.split('.'), bi = b.pre.split('.');
  const as = STAGES.indexOf(ai[0]), bs = STAGES.indexOf(bi[0]);
  if (as !== bs) {
    if (as < 0 || bs < 0) return String(ai[0]).localeCompare(String(bi[0])); // 0.x 栈名
    return as - bs;
  }
  return (+ai[1] || 0) - (+bi[1] || 0);
}

// ---- --merge：双栈取 MAX 汇合（微调2）----
if (MERGE) {
  const versions = ARGS.filter(a => !a.startsWith('--') && SEMVER.test(a));
  if (versions.length < 2) {
    console.error('用法：node tools/check-version.js --merge <版本A> <版本B> [更多版本]');
    process.exit(2);
  }
  versions.sort(cmp);
  console.log(versions[versions.length - 1]);
  process.exit(0);
}

const pkg = JSON.parse(read('package.json'));
const tauri = JSON.parse(read('tauri-app/src-tauri/tauri.conf.json'));
const cargo = read('tauri-app/src-tauri/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m);

const V = {
  package: pkg.version,
  tauri: tauri.version,
  cargo: cargo ? cargo[1] : null,
};

// ---- --channel：输出通道给 CI（默认 Tauri 线，--electron 切稳定线）----
if (CHANNEL_ONLY) {
  const target = ARGS.includes('--electron') ? parse(V.package) : parse(V.tauri);
  console.log(target && target.pre ? target.pre.split('.')[0] : 'stable');
  process.exit(0);
}

let fail = false;
function ok(cond, msg) {
  if (!cond) fail = true;
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${msg}`);
}

console.log('=== PlanQuest 版本号唯一真源校验 ===');
console.log(`package.json : ${V.package}`);
console.log(`tauri.conf   : ${V.tauri}`);
console.log(`Cargo.toml   : ${V.cargo}`);
console.log('');

// 1. 版本源一致性（微调2：两栈独立递增）
//    Electron 源 = package.json（app.getVersion() 读它）
//    Tauri 源    = tauri.conf.json（Cargo.toml 必须与之相同，禁止手抄两份）
//    两栈允许版本不同（如 Electron 3.0.1 / Tauri 3.1.0-snapshot.1），
//    但 Tauri 内部两处必须一致；汇合时用 --merge 取 MAX 后把三处对齐。
ok(V.tauri === V.cargo, `Tauri 内部一致：Cargo.toml ↔ tauri.conf.json（${V.cargo}）`);
if (V.package !== V.tauri) {
  console.log(`     NOTE 双栈版本分叉：Electron ${V.package} / Tauri ${V.tauri}（独立递增，汇合时对齐）`);
} else {
  console.log(`     NOTE 双栈版本对齐：${V.package}`);
}

// 2. SemVer 合法（两栈都要合法）
const p = parse(V.package);
const pt = parse(V.tauri);
ok(!!p, `Electron 版本 SemVer 合法（${V.package}）`);
ok(!!pt, `Tauri 版本 SemVer 合法（${V.tauri}）`);
if (!p || !pt) { console.error('\n版本号不合法，终止'); process.exit(1); }
console.log(`     Electron: MAJOR=${p.major} MINOR=${p.minor} PATCH=${p.patch} pre=${p.pre || '(无)'}`);
console.log(`     Tauri   : MAJOR=${pt.major} MINOR=${pt.minor} PATCH=${pt.patch} pre=${pt.pre || '(无)'}`);

// 3. 阶段顺序（按 MAJOR 分支 —— 微调1），两栈都校验
function checkStage(ver, label) {
  if (!ver.pre) return;
  const stage = ver.pre.split('.')[0];
  const n = ver.pre.split('.')[1];
  ok(/^\d+$/.test(String(n)), `${label} 阶段序号为数字（${n}）`);
  if (ver.major === 0) {
    const allow = STAGES.includes(stage) || STACKS.includes(stage);
    ok(allow, `${label} 0.x prerelease 允许栈名或阶段（${stage}）`);
    console.log(`     NOTE ${label} 0.x 本身不保证稳定，不强制 snapshot→pre→rc 梯队`);
  } else {
    ok(STAGES.includes(stage), `${label} 预发布阶段合法（${stage} ∈ snapshot/pre/rc）`);
    ok(!STACKS.includes(stage), `${label} 1.x+ 栈名未混进 SemVer 本体`);
  }
}
checkStage(p, 'Electron');
checkStage(pt, 'Tauri');

// 4. + 构建元数据不参与排序
if (p.build) console.log(`     NOTE +${p.build} 不参与版本排序，仅作构建溯源`);

// 5. CI 模式：tag 与 version 强一致
let tag = null;
try {
  tag = execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
} catch (_) {
  tag = process.env.GITHUB_REF?.startsWith('refs/tags/')
    ? process.env.GITHUB_REF.replace('refs/tags/', '') : null;
}
if (CI) {
  // 打 v* tag 时应与"正在发布的栈"对齐：prerelease tag 对 Tauri 线，光板 tag 对 Electron 线
  const isPreTag = tag && /-/.test(tag);
  const target = isPreTag ? V.tauri : V.package;
  if (tag) ok(tag === `v${target}`, `Git tag 与${isPreTag ? 'Tauri 预览线' : 'Electron 稳定线'}强一致（${tag} ↔ v${target}）`);
  else console.log('     NOTE 当前无 tag，跳过 tag 一致性校验（workflow_dispatch 正常）');
}

// 6. 代号隔离（微调3）：代号不进版本 / tag / 文件名
ok(!/\d+\.\d+\.\d+-(electron|tauri)\b/.test(V.package) || p.major === 0,
  '栈名未混进 SemVer 本体（0.x 特例除外）');
ok(!(String(V.package).includes('+tauri') && !p.pre), '+ 元数据未被当作稳定版');
if (CODENAME_ARG) {
  const code = CODENAME_ARG.slice('--codename='.length).trim();
  if (code) {
    ok(!String(V.package).includes(code), `代号「${code}」未混进版本号`);
    if (tag) ok(!String(tag).includes(code), `代号「${code}」未混进 Git tag`);
  }
}

console.log('');
if (fail) {
  console.error('校验失败：版本不一致或格式非法，禁止打 tag / 发版');
  process.exit(1);
}
console.log(`校验通过 → Electron ${V.package} (${p.pre ? p.pre.split('.')[0] : 'stable'}) | Tauri ${V.tauri} (${pt.pre ? pt.pre.split('.')[0] : 'stable'})`);
