#!/usr/bin/env node
/* PlanQuest 链接临时回退工具
 *
 * 默认（无参数）：把正式域名链接回退到当前可用的「重发链接」——
 *   网页版  https://planquest.app/app/          -> https://planquest-pwa-v2.app.workbuddy.host/?sharecode=HSCOLDEJ5A
 *   官网    https://planquest.app               -> https://planquest.app.workbuddy.host/?sharecode=JSHNFK4YPV
 *   刺窝    https://planquest.app/ciwo/...      -> https://pq-ciwo.app.workbuddy.host/?sharecode=H6YSFUGMR2
 *
 * --to-official：域名解析好后反向恢复成正式域名。
 *
 * 附带修正：pq-textlink.js 的 addUrl() 用 base + '/?pqadd=' 拼接；重发链接自带
 * ?sharecode=，必须改成按 '?' 是否存在选择 '?'/'&'，否则拼出双问号坏链。
 * 该修正双向保留（正式域名不带 '?' 时仍拼出正确链接）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const toOfficial = process.argv.includes('--to-official');
const ROOT = 'C:/Users/18824/Desktop/planquest';
const OLD_WORK = 'C:/Users/18824/WorkBuddy/2026-10-27-21-28-50';

// 目标文件（存在才处理）
const FILES = [
  // 桌面工作区 · 三端 + dist + 文档
  'web/share.js', 'web/pq-textlink.js',
  'src/renderer/share.js', 'src/renderer/pq-textlink.js',
  'android-app/www/share.js', 'android-app/www/pq-textlink.js',
  'android-app/android/app/src/main/assets/public/share.js',
  'android-app/android/app/src/main/assets/public/pq-textlink.js',
  'dist/PlanQuest-win64/resources/app/src/renderer/share.js',
  'dist/PlanQuest-win64/resources/app/src/renderer/pq-textlink.js',
  'docs/app.js', 'docs/community.html', 'docs/index.html',
  '使用说明.txt', 'dev-tests/test-engine-switch.js',
].map(p => path.join(ROOT, p)).concat([
  // 老工作区 · 真正发布目录
  `${OLD_WORK}/pub-official/app.js`,
  `${OLD_WORK}/pub-official/community.html`,
  `${OLD_WORK}/planquest-web/share.js`,
  `${OLD_WORK}/planquest-web/pq-textlink.js`,
  `${OLD_WORK}/planquest/pub-official/app.js`,
  `${OLD_WORK}/planquest/pub-official/community.html`,
]);

// 负向前瞻 (?!\.workbuddy\.host)：避免把已经替换好的链接二次替换
const RELEASE_RULES = [
  { re: /官网 planquest\.app，网页版 planquest\.app\/app\//g,
    to: '官网 planquest.app.workbuddy.host，网页版 planquest-pwa-v2.app.workbuddy.host' },
  { re: /官网 planquest\.app · 网页版 planquest\.app\/app\//g,
    to: '官网 planquest.app.workbuddy.host · 网页版 planquest-pwa-v2.app.workbuddy.host' },
  { re: /https:\/\/planquest\.app\/ciwo\/\?sharecode=H6YSFUGMR2/g,
    to: 'https://pq-ciwo.app.workbuddy.host/?sharecode=H6YSFUGMR2' },
  { re: /https:\/\/planquest\.app\/app\//g,
    to: 'https://planquest-pwa-v2.app.workbuddy.host/?sharecode=HSCOLDEJ5A' },
  { re: /https:\/\/planquest\.app(?!\.workbuddy\.host)/g,
    to: 'https://planquest.app.workbuddy.host/?sharecode=JSHNFK4YPV' },
];

const OFFICIAL_RULES = [
  { re: /官网 planquest\.app\.workbuddy\.host，网页版 planquest-pwa-v2\.app\.workbuddy\.host/g,
    to: '官网 planquest.app，网页版 planquest.app/app/' },
  { re: /官网 planquest\.app\.workbuddy\.host · 网页版 planquest-pwa-v2\.app\.workbuddy\.host/g,
    to: '官网 planquest.app · 网页版 planquest.app/app/' },
  { re: /https:\/\/pq-ciwo\.app\.workbuddy\.host\/\?sharecode=H6YSFUGMR2/g,
    to: 'https://planquest.app/ciwo/?sharecode=H6YSFUGMR2' },
  { re: /https:\/\/planquest-pwa-v2\.app\.workbuddy\.host\/\?sharecode=HSCOLDEJ5A/g,
    to: 'https://planquest.app/app/' },
  { re: /https:\/\/planquest\.app\.workbuddy\.host\/\?sharecode=JSHNFK4YPV/g,
    to: 'https://planquest.app' },
];

// 双向保留的拼接修正：addUrl 支持 base 自带查询串
const ADDURL_FIX = {
  re: /return base \+ '\/\?pqadd='/g,
  to: "return base + (base.indexOf('?') < 0 ? '?' : '&') + 'pqadd='",
};

const rules = (toOfficial ? OFFICIAL_RULES : RELEASE_RULES).concat([ADDURL_FIX]);

let changed = 0, totalHits = 0;
for (const f of FILES) {
  if (!fs.existsSync(f)) { console.log('SKIP (missing) ' + path.relative(ROOT, f)); continue; }
  let src = fs.readFileSync(f, 'utf8');
  let out = src, hits = 0;
  for (const r of rules) {
    out = out.replace(r.re, (m) => { hits++; return r.to; });
  }
  if (out !== src) {
    fs.writeFileSync(f, out, 'utf8');
    changed++; totalHits += hits;
    console.log(`OK  ${hits}\t${path.relative(ROOT, f)}`);
  } else {
    console.log('--  0\t' + path.relative(ROOT, f));
  }
}
console.log(`\nDONE mode=${toOfficial ? 'to-official' : 'to-release'} files=${changed} hits=${totalHits}`);
