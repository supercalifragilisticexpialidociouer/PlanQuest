# PlanQuest

A local-first plan app with a sharp AI companion, check-in rewards, and adaptive load.

## 简介

PlanQuest 把计划、打卡、里程（可扣成负数）与三重守护名单放在一台设备上：数据只存本地，不上传。阿刺是唯一说话的角色——嘴毒，但账算得清楚。

## 核心能力

- **计划与阶段任务**：周期性计划 + 绑定日期区间的阶段任务；日历热度图、批量编辑、`.pqplan` 导入导出。
- **里程引擎**：完成加里程，乱改扣里程；里程为负时灰名单升黑名单、放行项全禁用。
- **三名单信用制**：白 / 灰 / 黑三级名单 + 守护密码 + L1–L4 强制等级。
- **堡垒模式**：自愿开启后界面转铁红，专注时长与每日次数随负荷档调节，堡垒永不关闭。
- **自适应算法引擎（v5.7）**：8 维习惯向量驱动状态分类、KNN 军团匹配、SGD 风险权重、A\* 单日规划；按 `recent_abandon_rate / recent_postpone_rate / activity_drop` 合成负荷风险，四档调任务量与堡垒仪式参数，带滞回、静默期冻结与过渡期；每次调整写 `adapt_log`，可撤销。负荷档只调任务编排与仪式参数，绝不触碰 L1–L4 与三名单。
- **多人场景**：局域网自习房、军团频道、好友私聊、结缘契约、分享海报与文本链接。
- **多端同源**：Electron（Win / macOS / Linux）、Tauri Beta、Android、Web/PWA、官网下载站。

## 自适应算法

规格见 [docs/ALGORITHM-SPEC-v5.7.md](docs/ALGORITHM-SPEC-v5.7.md)。实现位于 `web/core/pq-adaptive.js`，通过 `window.PQAdaptive` 暴露，Windows / Mac / Linux / 网页 / PWA / 安卓各端共用同一份代码：

- `PQData`：六方法（`append/get/range/latest/count/revert`）+ `async transaction(fn)` + `migrate(from,to)` + `deviceIdleEvidence()`；存储由各端注入后端。
- `userLoadRisk(now, opts)`：三因子固定权重 `1/3`，静默期豁免与过渡期按窗口状态退出（`now−14d ≥ E`）。
- `currentLevel / setLevel / applyLoadLevel / realtimeSignal`：负荷四档 + 两天滞回 + 实时放松信号；`revert(table,id)` 只撤最后未撤销行，按 `seq DESC` 回退到 `state_before`。
- `heuristic / plan`：A\* 采用 `w_time=w_risk=1`，`h = max(h_time,h_chain) + h_risk`，可采纳。
- `matchLegion`：KNN 倒数加权 + 军团样本数倒数，防小团被重复压制。

单测：`node tools/test-pq-adaptive.js`（25 项，含 6.4 反例、revert 语义、过渡期窗口退出）。

## 运行

```bash
npm install
npm start
```

## 许可

Apache-2.0。修改过的 Apache-2.0 代码在文件内标注 `Modified by PlanQuest (日期): 改动说明`；引用的第三方库保留原始 NOTICE。
