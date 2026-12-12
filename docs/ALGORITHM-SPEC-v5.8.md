# 更迭算法 v5.8 / 智能排表管线

> 实现文件：`web/core/pq-scheduler.js`（五端同源）。回归：`tools/test-pq-scheduler.js`。
> 与 v5.7 的关系：`PQAdaptive.plan()` 保持原接口不动；v5.8 是独立排期引擎，
> 通过 `window.api.planDraft(tasks, ctx)` / `scheduleDraft` 暴露给按钮版与对话版共用。

## 一、管线

```
L0 任务池 {id,title,duration,deadline,deps,task_risk,progress,stars}
   + 时间槽 slots[{start,end,capacity}] + bufferRatio
  ↓
L1 依赖闭包 / 环检测 / 时长校准 d×alpha / effRisk=risk×(1-progress) / 缺失风险补 0.5
  ↓
L2 riskDensity=effRisk/d 排序 + 依赖闭合（选任务必须连前置一起选）+ 容量截断
  ↓
L3 贪心多轮插入（默认） / 有界 A*（engine='astar'，小任务集）
  ↓
L4 依赖 / 截止 / 重叠校验 → 踢失败任务重排最多 2 次 → 仍失败则尽力而为草案
  ↓
L5 草案 + 每条任务的 why：风险 / 截止 / 前置 / 上次未完成 / 未评估
```

## 二、关键口径

- **时长**：`duration` 单位为分钟；`estimate_hours` 按小时换算。`alphaDefault=1.2`，
  可用 `alphaByType` 或 `history[type]={actual,estimated}` 覆盖。
- **时间单位**：引擎内部用「相对规划原点的分钟数」。deadline 接受数字、`+2d` / `+3h` / `+15m`、
  ISO 字符串（需 `ctx.originDate`）。
- **priority**：`effRisk × clamp(1 - daysUntil/14, 0, 1)`，传给 L3 作排序键。
- **依赖闭合**：L2 选入任务时，把 `depsAll` 中未入集的前置一起计入容量；前置放不下就放弃该任务，
  并在 `dropped[].reason` 写明原因，绝不静默丢弃。
- **缓冲**：每个任务排入后额外占用 `duration × bufferRatio` 的槽位，防止零间隙排满。
- **A***：默认 `engine:'auto'` 时任务数 ≤8 走 A*，其余走贪心；`engine:'astar'` 强制 A*，
  任务数 > `astarMaxTasks`（默认 20）自动降级贪心。启发式 h 取保守可采纳下界（当前实现取 0，
  即一致代价搜索），节点上限 `astarNodeLimit`（默认 20000），配截止违反剪枝、支配剪枝、对称剪枝。
- **失败路径**：最多两轮修复；仍不过则 `bestEffort=true`，以忽略截止的贪心产出草案，
  `dropped[]` 逐条说明未排入原因。

## 三、输入 / 输出示例

```js
const S = window.PQScheduler;
const r = S.planDraft([
  { id:'t1', title:'写报告', duration:90, deadline:'+2d', deps:[], task_risk:0.8, progress:0.1 },
  { id:'t2', title:'改代码', duration:60, deadline:'+5d', deps:['t1'], task_risk:0.5, progress:0 },
  { id:'t3', title:'回邮件', duration:15, deadline:'+1d', deps:[], task_risk:0.3, progress:0 },
], { origin:0, slots:[{start:0,end:180,capacity:1}], capacity:180, bufferRatio:0 });
```

输出：选中 `t1(0–108)`、`t3(108–126)`；`t2` 被放弃，原因「依赖闭合后超出容量，前置任务一并计入」。
`t1` 的理由：「风险高；后天到期；是 改代码 的前置」。
`t3` 的理由：「风险最高，先处理；明天到期」。

## 四、与产品决策的边界

- 只产出**草案，不写入**：符合「建议不代劳、用户确认后写入」的铁律。
- 规划（大模型拆任务）仍是可选上游，排期（本引擎）是必需下游；两者不互相替代。
- `ok:false` 仅用于依赖成环等结构性错误；普通容量/时间冲突走 `bestEffort` + `dropped` 说明。

## 五、v1 收敛：无解即谈判（不静默溢出）

按 2026-12-12 的四层评审，实施顺序改为 **2（风险有牙齿）→ 3（优雅承认无解）→ 1（冲突枚举 / 选项）→ 4（增量重排）**，
但 v1 只做第三层的最小版：**不引入新输入、不做风险学习、不做增量重排**。

`plan()` / `planDraft()` 在排不完时不再只给 `dropped`，而是返回：

```
verdict: "infeasible"
gap:     { required_hours, available_hours, deficit_hours, deficit_days }
insight: "以当前产能，你需要 X 小时，可用 Y 小时，缺口 Z 小时。"
options: [
  { id:'A', action:'drop_low_star',       detail, effect, cost },
  { id:'B', action:'extend_deadline',     detail, effect, cost },
  { id:'C', action:'increase_capacity',   detail, effect, cost }
]
```

三个选项都是对现有 `plan()` 的一次 what-if 模拟（内部 `noOptions:true` 防递归），
每个都同时给出「效果」和「代价」；用户是在权衡代价，而不是接受一句「容量不足」。

### 明确不做（留待后续版本）

- **v2**：`alpha_type` 自动收敛（样本 ≥5 取中位数）与推迟次数入风险；当前仍是常量 1.2 + `task_risk×(1-progress)`。
- **v3**：冲突枚举输出 `conflicts[{tasks, question, options}]` 与认知冲击式文案；当前只输出缺口 insight。
- **v4**：增量重排 + 打开时补课；当前 `plan()` 仍是一次性纯函数，无持久化、无事件源。
