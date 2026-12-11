# PlanQuest 自适应算法规格 v4.1（定稿）

> 基于 v4 修订。v4.1 只改"会导致做错或返工"的地方，保留 v4 的设计原则与文案体系。
> 本规格可直接落地；落地前须读完第 0.3（两轴正交）与第 12（冷启动）两节。

---

## 0. 修订说明（v4 → v4.1）

| # | v4 问题 | v4.1 修正 |
|---|---|---|
| 1 | 0.2 流水线写作 ①→②，但 1.1/2.3 明确 ① 的输入是 ② 的 8 维特征 | 顺序改为 **②→①→③→④→⑤**；并把"单向流水线"改为**带反馈的闭环**（θ 回流、负荷切换、状态重评） |
| 2 | 6.3 的 h 把三个下界相加 → 高估 → 不可采纳；风险与时间量纲混用 | h 改为**逐任务、逐分量下界求和**：时间分量内部取 max（不相加），风险与时间各自归一化到 [0,1]，w_time+w_risk=1；给出可采纳性证明（6.4） |
| 3 | 4 的 θ 用同类放弃率与 KNN 预测作特征，未做隔离 → 目标泄漏；θ 无版本 → 不可撤 | 加留一法 + 时序隔离 + OOF（4.2）；θ 改为 append-only 版本表，可回滚（4.5、11） |
| 4 | 11 的表撑不起流水线（缺事件流、结算、特征快照、θ 历史、军团库等） | 补 8 张表（11.1），并新增**存储适配层**说明五端落法（11.2） |
| 5 | 8 的"濒危档锁机强度=弱"会反向削弱黑名单 L4 锁屏 | 写死**两轴正交**：轴A名单等级 L1–L4（强制）永不因档位降级；轴B负荷四档只调堡垒仪式参数；第 8 节"锁机强度"改名"堡垒离开约束"（0.3、8） |
| 6 | 1.4/3.8 的"规则兜底/默认规则"全文未定义 | 新增第 12 节冷启动默认规则，逐项定义样本 <30 时每个模块的行为 |
| 7 | 10.4 用了 ⚠ 和 🔥，违反全端去 emoji 约定 | 改为文字标记 `[留意]` / `[高风险]`（10.4） |
| 8 | 1.5 的状态词表与"不预设类别数量"张力 | 明确词表是**渲染期描述性标签**，不参与聚类、不构成类别约束（1.5） |

**另有两处澄清（非缺陷，但必须写明，否则会误解）：**
- 现有 `model-pack/best.onnx` 是**图片二分类**（摸鱼/认真，MobileNetV3-Small，83.3%）。v4.1 的全部算法是**本地行为数据的统计学习**，不调用、不依赖、不修改该模型。两者是不同子系统（0.4）。
- 现有名单强制等级 L1–L4 与 v4.1 负荷四档是两个正交维度，不可互相换算（0.3）。

---

## 0.1 设计目标

- 不预设类别数量，状态由数据自动涌现
- 风险自适应，从历史行为学习，非硬编码
- 计划编排用 A*，启发函数为**可采纳**的乐观风险下界
- 负荷按用户状态动态调节：加严加挑战，放松放负荷
- 濒危档**不关堡垒**，只降难度、放松强度
- 军团只做匹配，不生成、不命名
- 全链路可解释、可查、可撤
- 系统只有一个说话的角色：阿刺
- **（新增）强制与难度分离**：名单处置等级独立于负荷档位，两者互不降级

## 0.2 五模块流水线（修正顺序 + 闭环）

```
纯文本行为事件
       ↓
① 习惯向量（8 维归一化特征）        ← 原 ②，前置
       ↓
② 状态自动分类（HDBSCAN 主干 + Mean Shift 交叉验证 + 匈牙利对齐）
       ↓
③ KNN 回归（耗时预测 + 军团匹配投票；状态限定搜索池）
       ↓
④ 轻量梯度下降（风险权重 θ 在线更新，带隔离与版本）
       ↓
⑤ 自适应复习曲线 + 放弃风险分析
       ↓
   ┌───┴───────────────┐
   ↓                   ↓
外层编排            反馈闭环
A* / 负荷档 / 堡垒    θ 回流 · 负荷档切换 · 状态重评 → 回到 ①
```

> 这是**闭环**，不是单向流水线。可解释性必须覆盖反馈链路：每次 θ 更新、负荷切换、状态重评都要在 `adapt_log` 留痕。

## 0.3 两轴正交（强制 / 难度）——最高优先级约束

| | 轴 A：处置轴 | 轴 B：难度轴 |
|---|---|---|
| 载体 | 名单等级 L1–L4 | 负荷四档 |
| 取值 | L1 提醒 / L2 拦截 / L3 回桌面 / L4 DeviceAdmin 锁屏禁摄像头 | 充沛 / 正常 / 吃力 / 濒危 |
| 决定 | 对**应用**做什么 | 堡垒的**仪式参数** |
| 变更多少 | 极少（用户授权驱动） | 每 2 天评估 |
| 能否被对方降级 | **否** | 否 |

**写死的边界（验收红线）：**
1. 濒危档**只降轴 B 参数**，绝不修改轴 A 名单等级。黑名单应用即使濒危也照常处置。
2. L3/L4 的强制行为（回桌面、锁屏、禁摄像头）**不受负荷档影响**。
3. 第 8 节表格原"锁机强度"更名为**"堡垒离开约束"**，指堡垒时段内离开任务的提醒强度，**不是** L4 的 DeviceAdmin 锁屏——两者物理实现不同，文案也不得混用。

## 0.4 与现有子系统的边界

| 子系统 | 现状 | 与 v4.1 关系 |
|---|---|---|
| `model-pack/best.onnx` | 图片二分类（摸鱼/认真），ONNX，MIT 运行时 | 无关。v4.1 不用摄像头、不加载该模型 |
| 名单守护 `guardian.js` / 主进程 | 按应用名处置，PID 进程树兜底 | 轴 A，v4.1 只读其结果用于风险因子，不改其处置 |
| 堡垒模式 L1–L4 | Electron/Tauri/Android 三端原生 | 轴 A 强制部分 + 轴 B 仪式参数，见 0.3 |
| 军团 | 已存在的军团库 | v4.1 只匹配已有军团 ID，不生成不命名 |

---

## 1. 模块① 习惯向量（原模块②，前置）

### 1.1 8 维特征定义

| 维度 | 含义 | 归一化 |
|---|---|---|
| recency | 距上次活跃天数 | min-max |
| frequency | 近 30 天事件数 | log 后 min-max |
| progress | 平均完成进度 | 0–1 |
| postpone | 平均延期次数 | min-max |
| stagnation | 停滞天数 | min-max |
| hour_sin | 活跃时段正弦 | [-1,1] |
| hour_cos | 活跃时段余弦 | [-1,1] |
| type_compressed | 任务类型嵌入压缩维 | 标准化 |

### 1.2 时段编码

用 `sin(2πh/24)`、`cos(2πh/24)`，保证 23 点与 0 点在向量空间相邻。

### 1.3 输出

特征向量 `X ∈ R^8`，供模块②聚类、模块③ KNN 共用。

### 1.4 版本与快照

每日结算后写一条 `habit_vectors` 快照（含 `version`）。归一化参数（min/max、均值、方差）随快照一起存，避免日后用不同参数复算导致特征漂移。

---

## 2. 模块② 状态自动分类（原模块①）

### 2.1 输入

近 90 天行为事件，经模块①产出的 8 维特征。

### 2.2 算法

- **Mean Shift**：`estimate_bandwidth(X, quantile=0.3)` 估全局带宽；簇大小严重不均时改用 k 近邻局部带宽（k=7）
- **HDBSCAN**：`min_cluster_size=5, min_samples=3`，输出含噪声标签 -1
- **对齐**：Jaccard 相似度矩阵 + 匈牙利算法一一匹配
  - 两个算法簇数不同 → Jaccard 矩阵补空簇（空簇与任何簇相似度为 0），保证方阵
  - 噪声点（-1）不参与 Jaccard，单独走规则兜底
- **合并规则**：
  - 一对一高相似（>0.5）→ 采用 HDBSCAN 标签
  - 仅 Mean Shift 有、簇内 ≥3 点 → 保留为新状态
  - 仅 HDBSCAN 有 → 标记"待观察"
  - 噪声 → "未分类"，走第 12 节规则兜底
- **ID 稳定**：新旧质心余弦相似度 >0.7 沿用旧 ID
  - 质心定义：簇内成员 8 维特征的算术平均并重新归一化（HDBSCAN 不产出质心，必须显式计算）

### 2.3 输出

- `state_label`：状态名
- `state_confidence`：置信度
- `state_centroid`：质心向量（供下次对齐）
- 每次重评写 `state_cluster_history` 一条，保留旧质心用于 ID 对齐与撤销

### 2.4 触发

- 每 7 天，或累积 50 条新事件
- 样本 < 30 → 全部"未分类"，走第 12 节，不聚类

### 2.5 状态命名（描述性标签，非类别约束）

`{节奏词}·{风格词}`，例：稳推进·白天型 / 高延期·久未动 / 低交互·夜活跃 / 高频完成·冲刺型。

**词表定位（v4.1 澄清）**：词表是**渲染期的描述性标签**，由质心阈值确定性映射产生。它不参与聚类、不构成类别数量约束。HDBSCAN 发现几个簇就有几个状态；新增/修改词汇不影响聚类结果，只影响显示文案。这样既满足"不预设类别数量"，又保留可读命名。

---

## 3. 模块③ KNN 回归

### 3.1 两个用途

- 耗时预测：预测单任务完成所需时长 → 喂 A* 的 g(n)
- 军团匹配：K 邻居加权投票 → 已有军团 ID

### 3.2 参数

- K = 15–30（默认 20）
- 距离：欧氏（特征已归一化）
- 权重：`1/(d+ε)`

### 3.3 军团匹配（只匹配，不命名）

前提：军团库已存在（`legions` 表），本模块不生成军团、不命名军团。

**主路径**：KNN 加权投票
```python
def match_legion(x, history_vecs, history_legion_ids, k=20):
    dists = [euclidean(x, v) for v in history_vecs]
    idx = argsort(dists)[:k]
    weights = [1 / (d + 1e-6) for d in sorted(dists)[:k]]
    votes = defaultdict(float)
    for i, w in zip(idx, weights):
        votes[history_legion_ids[i]] += w
    best = max(votes, key=votes.get)
    confidence = votes[best] / sum(votes.values())
    return best, confidence
```

**辅助路径**：质心距离（军团库样本 < 30 时兜底）
```python
def match_by_centroid(x, legion_centroids):
    dists = {lid: euclidean(x, c) for lid, c in legion_centroids.items()}
    best = min(dists, key=dists.get)
    confidence = 1 - dists[best] / (mean(dists.values()) + 1e-6)
    return best, clamp(confidence, 0, 1)
```

规则：军团库成员样本 ≥ 30 → KNN；不足 → 质心距离。

### 3.4 状态作强特征

状态标签不进特征维度，而是限定 KNN 搜索池：
```python
same_state_idx = [i for i in range(len(history)) if history_states[i] == current_state]
candidate_pool = same_state_idx if len(same_state_idx) >= k else all_idx
```

### 3.5 入团判定

| 置信度 | 结果 | 展示 |
|---|---|---|
| > 0.6 | 正式入团 | 显示军团标识 |
| 0.4–0.6 | 观察期 | 显示"疑似" |
| < 0.4 | 不入团 | 显示"独狼"，走默认规则 |

附加条件：top1 票占比需领先 top2 至少 0.15，否则降级为观察期。

### 3.6 输出结构

```json
{
  "legion_id": "L03",
  "confidence": 0.73,
  "status": "confirmed",
  "basis": {
    "k": 20,
    "top_votes": {"L03": 0.58, "L01": 0.21, "L05": 0.13},
    "state_filtered": true
  }
}
```
`basis` 原样写入 `legion_match_log.basis`，供可解释展示。

### 3.7 重评估

- 每 14 天一次
- 状态标签变更时立即触发
- 归属变化需连续两次匹配一致才正式切换（滞回）；中间态写 `legion_match_pending`

### 3.8 换团与退出

- 自动换团：归属改变 → 提示，用户确认才换
- 手动换团：用户可指定，置信度 < 0.4 时提示"这个不太像你"
- 退出：关掉后走第 12 节默认规则，不再匹配

### 3.9 防坑

- **样本不均**：投票按军团样本数倒数加权（v4.1 定为唯一方案，不采用"每团最多取 k/团数"——两者叠加会重复压制）。即最终权重 `w_i = (1/(d_i+ε)) × (1/N_{legion(i)})`
- **置信度虚高**：K ≥ 15，top1 领先 top2 ≥ 0.15
- **状态过滤后样本不足**：退回全量，不硬凑
- **频繁跳团**：连续两次一致才切换

---

## 4. 模块④ 轻量梯度下降（目标隔离 + 版本）

### 4.1 学什么

风险函数权重 θ：
```
risk(task) = σ( θ₁·abandon_rate_cluster
              + θ₂·postpone_norm
              + θ₃·(1 - p_done_knn)
              + θ₄·time_mismatch
              + θ₅·deadline_pressure )
```

**标签定义（v4.1 明确，v4 缺失）**：`y = 1` 表示任务在期限内完成，`y = 0` 表示放弃或超期。损失为二元交叉熵 `BCE(σ(θ·x), y)`。

### 4.2 目标隔离（v4.1 新增，防泄漏）

三个特征都含标签信息，必须隔离，否则 risk 虚高且不可信：

1. **abandon_rate_cluster**：用 **leave-one-out**——计算样本 i 的同类放弃率时排除 i 自身；且只统计结算时间 `t_i` **之前**的记录（时序隔离）
2. **p_done_knn**：KNN 训练集排除样本 i 自身（OOF），且只用 `t_i` 之前的结算
3. **时序外验证**：训练 θ 只用 `t < T` 的结算，评估用 `t ≥ T` 的结算，防止用未来信息调参

```python
def features_for(settlement_i, history):
    past = [s for s in history if s.t < settlement_i.t]   # 时序隔离
    cluster = same_state(past, settlement_i.state)
    abandon_rate = mean([s.abandoned for s in cluster if s.id != settlement_i.id])  # 留一
    knn_train = [s for s in past if s.id != settlement_i.id]                          # OOF
    p_done = knn_predict_done(settlement_i.x, knn_train)
    return [abandon_rate, settlement_i.postpone_norm, 1-p_done,
            settlement_i.time_mismatch, settlement_i.deadline_pressure]
```

### 4.3 更新时机

- 每次任务结算（完成/放弃）→ SGD 一步
- 学习率 1e-3 量级，L2 正则 1e-4，防震荡
- 只更新 θ，不动聚类和特征
- 样本 < 30 时不更新，用默认 θ₀（第 12 节）

### 4.4 输出与可解释性

- 实时 `risk(task) ∈ [0,1]`
- 用于：任务排序、风险角标、放弃预警、负荷调节输入
- **risk 必须能拆因子展示**（每个 θᵢ·xᵢ 一项）

这时阿刺说："风险 0.72。同类放弃率 45%，你延期 2 次，预测完成概率 38%，还排在你不常干活的上午。四个毛病凑一块，不黄才怪。"

### 4.5 版本与撤销（v4.1 新增）

θ 每次更新 append 一条 `risk_theta` 记录，永不覆盖。支持回滚到任一历史版本；回滚同样写 `adapt_log`。这样"可撤"对 θ 生效。

---

## 5. 模块⑤ 自适应复习曲线 + 放弃风险

### 5.1 复习曲线

基于艾宾浩斯间隔，按个体记忆衰减速率自适应调整。复习节点作为 A* 图中的周期性节点参与规划。

### 5.2 放弃风险分析

- 单任务风险 `task_risk`（模块④输出）
- 用户负荷风险 `user_load_risk`（连续延期、近期放弃率、活跃度下滑合成）

**两者分离，不混用**：task_risk 用于任务级排序与角标；user_load_risk 用于第 7 节负荷档。

### 5.3 user_load_risk 合成

```
user_load_risk = clamp(
    a·recent_abandon_rate + b·consecutive_postpone_norm + c·activity_drop, 0, 1)
```
默认 `a=b=c=1/3`，可随 θ 一起在线校准（同样做时序隔离）。写 `user_load_risk_history` 留痕。

---

## 6. 外层编排：A* 规划（可采纳性重写）

### 6.1 图结构

- 节点：任务 / 里程碑
- 边：依赖关系，带 `min_gap`
- 起点：今天；终点：虚拟汇点

### 6.2 代价函数（统一量纲）

先把两个代价分量归一化到 [0,1]：

- `ê(n) = min(elapsed(n) / T_ref, 1)`，`T_ref` = 近 90 天单任务耗时中位数
- `risk(n) ∈ [0,1]`（模块④输出）
- `w_time + w_risk = 1`，两者无量纲

```
g(n) = Σ ( w_time × ê(node) + w_risk × risk(node) )
f(n) = g(n) + h(n)
```

### 6.3 启发函数（可采纳）

对每个剩余任务 t，构造其**单项**下界：

```
h(t) = w_time × max( elapsed_min(type_t),        # 历史同类型最短耗时/T_ref
                     critical_path_share(t),     # 关键链分摊下界
                     workload_min_day(t) )       # 历史最高日产能推出的最少天数
     + w_risk × risk_min(type_t)                 # 历史同类型最小风险
```

```
h(n) = Σ_{t ∈ 剩余任务} h(t)
```

**关键点（v4.1 修正）**：
- 时间部分内部用 **max**（取最强下界），**不相加**——v4 把三个时间下界相加会高估
- 学出来的自适应 `risk` **不进 h**，`h` 只用历史 `risk_min`；实时 risk 只进 g 与决策层
- `w_time + w_risk = 1` 且两者作用在各自归一化分量上，量纲一致

### 6.4 可采纳性证明

真实剩余代价 `G*(n) = Σ_{t∈剩余} [w_time·ê*(t) + w_risk·risk*(t)]`。

1. 时间分量：`max(elapsed_min, critical_path_share, workload_min_day)` 中每一项都 ≤ 真实 `ê*(t)`，故其 max 也 ≤ `ê*(t)`。
2. 风险分量：`risk_min(type_t)` 是历史同类型最小值，≤ 真实 `risk*(t)`。
3. 因 `w_time, w_risk ≥ 0`，逐项相加得 `h(t) ≤ w_time·ê*(t) + w_risk·risk*(t)`。
4. 对剩余任务求和：`h(n) ≤ G*(n)`。

故 h 可采纳，A* 在窗口内最优。∎

> 前提：`risk_min` 来自固定历史窗口（如近 90 天），不随 θ 每步更新而变，否则可采纳性随 θ 漂移失效。这是"学出来的 risk 不进 h"的原因。

### 6.5 状态空间控制

- 单日窗口 ≤ 8 任务：状态用**任务选择 bitmask**（2⁸=256），把依赖、min_gap、时间窗作为**展开时的边约束**剪枝，不进状态维度——这是保持 256 态的关键（v4.1 澄清：不把"当前时刻"加进状态，否则爆炸）
- 周规划用 IDA* 控内存
- 动态环境用增量重规划（D* Lite 思路）

### 6.6 权重按状态调整

```python
state_weights = {
    "晨锋":   {"morning": 1.5, "evening": 0.5},
    "夜枭":   {"morning": 0.5, "evening": 1.5},
    "冲刺兵": {"insert_rest": True, "max_consecutive": 2},
    "拖延客": {"tighten_deadline": True, "raise_remind": True},
}
```

---

## 7. 负荷调节状态机（轴 B）

### 7.1 四档（基于 user_load_risk）

| 档位 | 区间 | 动作 |
|---|---|---|
| 充沛 | <0.25 | 任务量 +20%，期限 -10%，堡垒可加强度 |
| 正常 | 0.25–0.55 | 维持默认 |
| 吃力 | 0.55–0.75 | 任务量 -20%，期限 +20%，暂停挑战，堡垒强度略降 |
| 濒危 | >0.75 | 只留 1–2 核心任务，其余顺延，堡垒保留但降难度、放松强度 |

`user_load_risk` = 连续延期、近期放弃率、活跃度下滑的加权合成。**与单任务 risk 分离，不混用。**

### 7.2 滞回机制

- 升档需连续 2 天达标
- 降档需连续 2 天回落
- 防阈值附近抖动

### 7.3 实时信号

- 当天连续延期 2 次 → 立即触发放松（绕过滞回，直接降档）
- 当天放弃 1 个任务 → 立即触发放松
- 实时降档仍写 `adapt_log`，说明触发源是实时信号

### 7.4 调节优先级

```
用户状态风险 > 单任务风险
```
人快崩了，不谈任务难度。

---

## 8. 堡垒强度分级（轴 B，不改轴 A）

堡垒**永不关闭**，只随负荷档调强度。下表所有参数都属于轴 B，**不触碰 L1–L4 名单处置**。

| 参数 | 充沛 | 正常 | 吃力 | 濒危 |
|---|---|---|---|---|
| 单次专注时长 | 60 min | 45 min | 35 min | 25 min |
| **堡垒离开约束**（原"锁机强度"） | 强 | 标准 | 中 | 弱（离开只提示） |
| 每日堡垒次数 | 不限 | 不限 | ≤4 | ≤2 |
| 任务粒度 | 原任务 | 原任务 | 轻度拆分 | 自动拆小块 |
| 完成判定 | 严格 | 标准 | 略宽 | 宽松（部分推进也算） |
| 提醒语气 | 正常毒舌 | 正常 | 收半分 | 收住，只留一句 |

核心逻辑：堡垒是仪式感，不能砍；门槛降下来，人才做得动。

**红线复核**：濒危档的"弱"仅指离开任务的提醒强度，L4 的 DeviceAdmin 锁屏/禁摄像头照常生效，不受此表影响（0.3）。

---

## 9. 状态 → 六消费方映射

| 消费方 | 状态如何生效 |
|---|---|
| 负荷调节 | 状态参与 user_load_risk 计算 |
| A* 权重 | 不同状态不同 cost 权重 |
| 风险先验 | 状态簇历史放弃率作 risk 基线 |
| 军团匹配 | 状态限定 KNN 搜索池 |
| 堡垒强度 | 状态档位联动堡垒参数（轴 B） |
| 阿刺语气 / UI | 濒危收住，充沛放开；状态卡、趋势图、周报 |

**验收标准**：删掉状态，系统行为必须发生变化，否则视为装饰。

---

## 10. 文案体系

### 10.1 基调

阿刺第一人称，用户第二人称，不用"您"。
结构：现象 → 判断 → 动作 → 退路
禁忌：机器腔、爹味、鸡汤、威胁（契约金除外）、弹窗轰炸
系统只有阿刺一张嘴，不设第二个角色

### 10.2 状态文案

每个状态配：状态名 + 阿刺一句话 + 可展开依据。

这时阿刺说："一堆任务挂着不动，延期三次起步。要不先挑最小的那个动一下？不是我催你，是这堆东西再放下去，你自己看着都烦。"

### 10.3 负荷调节文案

充沛档：

这时阿刺说："最近状态不错，有点闲。给你加了两成任务，期限收紧一点。撑不住就说，随时撤。"

吃力档：

这时阿刺说："最近有点顶不住了吧？延期三次，放弃一个。给你减了两成任务，期限放宽些。先把核心的做完，其他往后挪。"

濒危档：

这时阿刺说："停一下。你这几天状态不对，我不骂你了。任务只留两个最要紧的，其他顺延。堡垒还开着，但我把强度调低了——专注 25 分钟就行，做不到也不扣你。先去喘口气。"

恢复提示：

这时阿刺说："缓过来点了？那咱把堡垒强度慢慢调回去。今天先试 35 分钟，别逞强。"

### 10.4 任务风险文案（去 emoji）

- 低：无提示
- 中：`[留意]` 有点悬 + 拆解建议
- 高：`[高风险]` 快黄了 + 三个动作选项

高风险时，这时阿刺说："风险 0.72。三个选择：拆两步、挪周末、现在干十分钟。选一个，别放着。放着我就当你放弃了。"

### 10.5 军团匹配文案

正式入团：

这时阿刺说："你最近更像 XX。要换过去吗？换了之后排期逻辑也跟着变。"

观察期：

这时阿刺说："有点像 XX，但还没那么像。再看两周，别急着认领。"

独狼：

这时阿刺说："数据还太少，我暂时看不出你像哪个团。不丢人，再攒几天。"

### 10.6 自适应记录页

记录条目是客观日志，语气按阿刺来，不装第三方播报。

这时阿刺说："12 月 13 日，保底。核心任务保留，堡垒强度下调，45 分钟降到 25 分钟，锁机减弱。原因：连续延期 3 次，放弃 1 个。3 天后复核，不满意随时撤。"

### 10.7 首次启用引导

这时阿刺说："这套东西会看你的行为调任务量和强度。能关，能撤，能查。不想用就说一声，我不偷偷开。"

---

## 11. 数据表结构（补全 + 存储适配）

### 11.1 逻辑表

```sql
-- 原始行为事件（模块①的输入，v4 缺失）
CREATE TABLE behavior_events (
  id INTEGER PRIMARY KEY,
  ts TIMESTAMP,
  type TEXT,            -- create/start/finish/postpone/abandon/idle
  task_id TEXT,
  progress REAL,
  hour INTEGER,
  meta TEXT
);
CREATE INDEX idx_be_ts ON behavior_events(ts);

-- 习惯向量快照（v4 缺失）
CREATE TABLE habit_vectors (
  id INTEGER PRIMARY KEY,
  version INTEGER,
  window_end TIMESTAMP,
  vec BLOB,             -- 8 × float32
  norm_params BLOB,     -- min/max/mean/std，防特征漂移
  task_id TEXT
);

-- 任务结算（θ 的标签源，v4 缺失）
CREATE TABLE task_settlements (
  id INTEGER PRIMARY KEY,
  task_id TEXT,
  settled_at TIMESTAMP,
  outcome TEXT,         -- done / abandoned / overtime
  state_label TEXT,
  duration_min REAL,
  postpone_count INTEGER
);
CREATE INDEX idx_ts_time ON task_settlements(settled_at);

-- 状态簇 + 历史（v4 只有当前表）
CREATE TABLE state_clusters (
  id INTEGER PRIMARY KEY,
  cluster_key TEXT,
  label TEXT,
  centroid BLOB,
  confidence REAL,
  sample_count INTEGER,
  updated_at TIMESTAMP
);
CREATE TABLE state_cluster_history (
  id INTEGER PRIMARY KEY,
  cluster_key TEXT,
  centroid BLOB,
  label TEXT,
  valid_from TIMESTAMP,
  valid_to TIMESTAMP
);

-- 军团库（v4 假设已存在但无表）
CREATE TABLE legions (
  legion_id TEXT PRIMARY KEY,
  name TEXT,
  created_at TIMESTAMP,
  member_count INTEGER,
  centroid BLOB
);

-- 军团匹配记录 + 滞回中间态
CREATE TABLE legion_match_log (
  id INTEGER PRIMARY KEY,
  legion_id TEXT,
  confidence REAL,
  status TEXT,          -- confirmed / observing / lone_wolf
  basis TEXT,           -- JSON，原样保存 3.6 输出
  matched_at TIMESTAMP
);
CREATE TABLE legion_match_pending (
  id INTEGER PRIMARY KEY,
  legion_id TEXT,
  hits INTEGER,         -- 连续一致次数，<2 不切换
  updated_at TIMESTAMP
);

-- 风险权重（append-only 版本，可回滚）
CREATE TABLE risk_theta (
  id INTEGER PRIMARY KEY,
  version INTEGER,
  theta BLOB,           -- 5 × float32
  loss REAL,
  sample_count INTEGER,
  updated_at TIMESTAMP
);

-- 用户负荷风险历史
CREATE TABLE user_load_risk_history (
  id INTEGER PRIMARY KEY,
  risk REAL,
  level TEXT,
  factors TEXT,         -- JSON 因子拆分
  computed_at TIMESTAMP
);

-- 自适应记录 + 堡垒强度记录（沿用 v4）
CREATE TABLE adapt_log (
  id INTEGER PRIMARY KEY,
  date DATE,
  action TEXT,
  reason TEXT,
  reversible BOOLEAN,
  revoked BOOLEAN DEFAULT 0
);
CREATE TABLE fortress_level_log (
  id INTEGER PRIMARY KEY,
  level TEXT,           -- ample / normal / strained / critical
  focus_minutes INTEGER,
  leave_constraint TEXT,
  changed_at TIMESTAMP
);
```

### 11.2 存储适配层（v4.1 新增，落地必需）

上述是**逻辑表**，五端物理存储不同，必须经统一适配接口 `PQData.table(name)` 访问，不得各端直接写原生存储：

| 端 | 物理存储 | 落法 |
|---|---|---|
| Electron 桌面 | `userData/data.json`（现有） | 小表作为 `data.json` 内嵌数组；`behavior_events` 等大表拆 `userData/events.json` / `settlements.json`，按需加载 |
| Tauri 桌面 | SQLite（`store.rs` 已有 rusqlite） | 直接建 10.1 的物理表，走同一 `PQData` 接口 |
| Web / PWA | IndexedDB | 每张逻辑表一个 object store；localStorage 只放小配置与版本号 |
| Android | Capacitor WebView IndexedDB | 与 Web 同源 |
| 官网 | 不落本地算法数据 | 只读发布物 |

`PQData.table(name)` 至少提供 `append/get/range/latest/count/revert`，五端同源同签名。θ 回滚、adapt_log 撤销都通过它实现。

---

## 12. 冷启动与默认规则（v4.1 新增，v4 缺失定义）

样本不足时**必须**有确定行为，否则新用户前 30 天行为不可控。

### 12.1 阈值

- 行为事件 < 30：状态分类不启动
- 结算记录 < 30：θ 不更新

### 12.2 各模块默认值

| 模块 | 样本不足时的行为 |
|---|---|
| ② 状态分类 | 全部标"未分类"，走规则兜底（见 12.3），不写 `state_clusters` |
| ③ 耗时预测 | 用全局同类任务耗时中位数，不用 KNN |
| ③ 军团匹配 | 全部"独狼"，不显示军团标识 |
| ④ 风险 θ | 用默认 θ₀ = [0.25, 0.20, 0.20, 0.20, 0.15]，不更新 |
| ⑤ 复习曲线 | 用固定艾宾浩斯间隔 [1, 3, 7, 15, 30] 天 |
| 6 负荷档 | 固定"正常"，不触发四档切换 |
| 7 堡垒 | 固定正常档参数（45 min / 标准 / 不限次） |
| A* 的 h | 用全局先验最小风险，或纯乐观 0（两者都可采纳） |

### 12.3 规则兜底（recency / postpone 双阈值）

| 条件 | 兜底状态 | 系统动作 |
|---|---|---|
| recency ≤ 2 且 postpone = 0 | 稳推进 | 默认权重，正常语气 |
| postpone ≥ 2 或 recency ≥ 7 | 需照看 | 收紧提醒，任务量 -20%，语气收半分 |
| 其余 | 观察中 | 全部默认 |

所有兜底都写一条 `adapt_log`（`reversible=true`），说明"因样本不足走规则兜底"，样本达标后自动复核。

### 12.4 退出/关闭后的行为

军团匹配关闭、状态功能关闭时，一律回到本节默认规则，不再匹配、不再分类，但**轴 A 名单处置不受影响**。

---

## 13. 验收清单

- [ ] 状态聚类不预设簇数，噪声能被标出
- [ ] 簇 ID 跨周稳定，用户看不到标签乱跳
- [ ] 状态切换后，至少一项系统行为可见变化
- [ ] A* 的 h 可采纳：对每个剩余任务，时间分量取 max 下界、风险分量取历史最小，逐项求和后 ≤ 真实剩余代价；单元测试覆盖"下界不相加"
- [ ] 学出来的 risk 不进 h，只进 g 和决策层
- [ ] θ 特征通过留一 + 时序隔离 + OOF，无目标泄漏；时序外验证集上 risk 区分度（AUC）显著高于随机
- [ ] θ 每次更新有版本，可回滚到任意历史版本
- [ ] 负荷调节有滞回，不在阈值抖动；实时降档绕过滞回但留痕
- [ ] 所有调节可在记录页查到、能撤销
- [ ] **濒危档不降低轴 A 名单等级；L3/L4 强制行为不受负荷档影响**（跨轴红线）
- [ ] 堡垒强度变化写入记录，可撤销
- [ ] 濒危档文案语气收住，不毒舌
- [ ] 军团只做匹配，不生成、不命名
- [ ] 军团置信度诚实，top1 领先 top2 ≥ 0.15
- [ ] 军团样本不均时按样本数倒数加权，不偏向大团
- [ ] 冷启动样本不足时，全部走 11.2/11.3 默认规则，行为确定
- [ ] 五端经统一 `PQData.table()` 访问逻辑表，Electron/Tauri/Web/Android 落法一致
- [ ] 全文只有阿刺一个角色，不出现第二个说话的人，且无 emoji

---

## 附：落地顺序建议（非验收项）

1. `PQData` 存储适配层（五端）— 一切的基础
2. 模块① 习惯向量 + 冷启动规则兜底 — 先让新用户路径稳定
3. 模块② 状态分类 + `state_cluster_history` — ID 稳定优先
4. 数据表与留痕（`adapt_log` / `risk_theta` 版本）— 可撤能力要在功能前
5. 模块③ KNN + 军团匹配（只匹配）
6. 模块④ θ（含隔离）+ 模块⑤ 复习
7. A*（6.3 h 单测先写）+ 负荷档 + 堡垒参数联动
8. 文案层（阿刺单角色、去 emoji）贯穿每步
