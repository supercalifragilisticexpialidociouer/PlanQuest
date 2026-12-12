# .pqme 自适应数据文件格式（身份证 + 大脑）

日期：2026-12-12 ｜ 实现：`web/core/pq-me.js` ｜ 单测：`tools/test-pq-me.js`

## 一、切分纪律

| 文件 | 管什么 | payload |
|---|---|---|
| `.pqme` | 人：画像 + 学到的参数 + 设置 | `profile` / `learned_params` / `settings` |
| `.pqplan` | 事：任务 + 计划 + history | `tasks` / `plans`，只存 `duration_est` |

**单向依赖**：`.pqplan` 的 history（原始事件）--离线提炼--> `.pqme` 的 `learned_params`（提炼结果）。
`.pqplan` 绝不依赖 `.pqme`：它只存 `duration_est`，不存校准后的 `duration_adj`，所以两个文件可以先导哪个都行、时间错配也不破坏排期语义。这是为「第四层：让计划活着」的增量更新铺路。

## 二、信封结构

```json
{
  "format": "pqme", "format_version": 1, "schema_version": "1.0",
  "kind": "user_profile", "exported_at": "...", "app_version": "0.1.0",
  "payload": {
    "profile": { "user_id", "display_name", "timezone", "locale", "created_at" },
    "learned_params": {
      "model_version", "alpha_type", "sample_counts",
      "risk_weights": { base_risk, postpone_count, dependency_timeout, deadline_density },
      "thresholds": { high_risk, overload_warning }
    },
    "settings": { "week_start", "work_hours", "parallel_limit", "buffer_ratio" }
  }
}
```

- `kind`：`user_profile`（完整，含 profile）｜ `params_only`（只参数+设置，不含 profile）。
  `params_only` 用于换设备时只搬学到的参数、不带身份。旧值 `full` / `params_only` 中的 `full` 不再接受。
- `format_version` 必须是 1，未知版本**直接拒绝**（避免半年后按旧语义解析新数据）。
- `user_id` 必须有；由本机会话生成（复用社交 ID），导出时不让用户手填。

## 三、导入组合逻辑

- **场景 A（换设备全量迁移）**：先 `.pqme` 后 `.pqplan`；校验文件 `user_id` 与本机是否一致，不一致警告「任务不属于当前用户，是否仍导入」。
- **场景 B（只迁参数）**：`params_only`，任务不动，参数覆盖。
- **场景 C（只迁任务）**：只导 `.pqplan`，参数用本机值，警告「校准参数为本机值，可能与原设备不同」。

一致性：两个文件都带 `exported_at`，相差超过 1 小时提醒「可能不同步」，不阻止。

## 四、命名规范

```
planquest-user-20261212T210000.pqme       完整用户档案
planquest-params-20261212T210000.pqme     只导参数
planquest-tasks-20261212T210000.pqplan    任务与计划
planquest-bugreport-0.1.0-....pqme        报错包（只带 .pqme，不带任务）
```

报错包只含参数/设置/画像，天然守住隐私边界——任务内容不进 bug 报告。

## 五、云同步与本地存储

- `data.me` 随整个 `data` 对象存 localStorage，并走 `pq_state` 表云同步（`PQCloud` 的 push/fetch），与计划同步是同一条通道、同一份快照，不存在「参数同步了计划没同步」的撕裂。
- `data.adaptive`（压力开关 / 预警去重 / 滞回计数）是本机瞬时状态，**不进** `.pqme`。

## 六、UI

设置 → 数据 → 自适应数据（.pqme）：导出（完整档案 / 只导参数）、导入（合并 / 覆盖，展示场景警告）、导出全部（一次导出 `.pqme` + `.pqplan`）、报错包。

两个文件格式各有专属线性图标：`assets/pqme-icon.svg`（大脑+文档）、`assets/pqc-icon.svg`（带刺伙伴+文档），并注册进 `UI_ICON_PATHS`（`pqme` / `pqc`）。
