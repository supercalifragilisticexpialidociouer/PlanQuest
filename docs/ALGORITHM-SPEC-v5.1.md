> **本文已被 `ALGORITHM-SPEC-v5.2.md` 取代**（5.3 权重与因子定义、12.2 PQData 接口、落地顺序第 7 步均有修订）。保留作历史版本，实现请以 v5.2 为准。

# PlanQuest 自适应算法规格 v5.1（定稿）

> 基于用户 v5 修订。v5.1 只做三件事：**确认第 5 条安全边界**、**补上 A\* 可采纳性的缺失前提**、**收回 v5 相对 v4.1 的几处退化**。
> v5 的改进（小时量纲、参数反馈回路表述、7 天隔离断言、表名具体化、14 天重评、冷启动表格）全部保留。

---

## 0. 修订说明（v5 → v5.1）

| # | v5 的问题 | v5.1 处理 |
|---|---|---|
| A | 第 5 条安全边界需开发者确认 | **确认通过**。但 7.5"只调仪式参数"与 7.1"任务量 ±20%/期限 ±10%"矛盾（后者是任务编排参数）。轴 B 可调范围改为"任务编排 + 堡垒仪式"两类；不可调清单不变，仍为 L1–L4 与三名单（0.5、7.5） |
| B | 6.3 `h = max(h_risk, h_time, h_chain)` 可采纳性缺前提 | 锁定 `w_time = w_risk = 1`（g = T + R，全程小时）；改为 `h = max(h_time, h_chain) + h_risk` 并给出证明与反例（6.3、6.4） |
| C | 3.9 退回 v4 的"或每团最多取 k/团数"模糊写法 | 恢复 v4.1 的唯一方案：按军团样本数倒数加权（3.9） |
| D | 缺存储适配层，五端无法落地 | 补回 `PQData.table(name)` 与五端物理存储映射（12.2） |
| E | `user_load_risk` 只有文字描述，无公式 | 补合成公式与留痕（4.3、5.3） |
| F | 防泄漏只写时间窗 + OOF，漏了同类放弃率的留一法 | 补 leave-one-out：时间窗排除过去点，留一排除自身（4.2） |
| G | 可采纳性证明缺失 | 补完整证明（6.4） |

**v5 相对 v4.1 的改进，v5.1 全部采纳：**
- g 量纲统一为小时，`risk_to_hours = risk × 预估时长`（比归一化到 [0,1] 更可解释）
- 性质表述改为"单向数据流 + 三条参数反馈回路，反馈只改参数不改建模结构"（比"闭环"更精确）
- 时间窗隔离写成训练管线断言，违反即报错
- 表名具体化：`behavior_event` / `feature_vector` / `task_settlement` / `legion_library` / `risk_theta_version`
- 状态重评改为 14 天
- 冷启动规则表格化

---

## 0.1 设计目标

- 不预设类别数量，状态由数据自动涌现
- 风险自适应，从历史行为学习，非硬编码
- 计划编排用 A\*，启发函数取**同类下界的最大值**且可采纳
- 负荷按用户状态动态调节：加严加挑战，放松放负荷
- 濒危档不关堡垒，只降难度、放松强度
- 负荷档只调任务编排与堡垒仪式参数，不触碰名单强制等级
- 军团只做匹配，不生成、不命名
- 全链路可解释、可查、可撤
- 系统只有一个说话的角色：阿刺

## 0.2 数据流（顺序 ②→①→③→④→⑤）

```
纯文本行为事件
       ↓
② 习惯向量（8 维特征，全流程的地基）
       ↓
① 状态自动分类（吃 ② 的特征）
       ↓
③ KNN 回归（耗时预测 + 军团匹配，吃 ② 的特征 + ① 的状态）
       ↓
④ 轻量梯度下降（风险权重 θ）
       ↓
⑤ 自适应复习曲线 + 放弃风险分析
       ↓
   输出供外层编排消费
```

**性质**：这是**单向数据流 + 三条参数反馈回路**，不是闭环系统。反馈只改参数，不改建模结构。

| 回路 | 改什么 | 时间常数 |
|---|---|---|
| θ 回流 | 风险权重 | 每次任务结算一步 |
| 负荷切换 | 档位与堡垒仪式参数 | 按天，带滞回 |
| 状态重评 | 状态标签与质心 | 每 14 天，或状态变更触发 |

## 0.3 外层编排

- A\*：单日规划（窗口 ≤ 8 任务）
- 负荷调节状态机：四档 + 滞回
- 堡垒仪式参数分级：随档位联动，只调仪式参数
- 军团匹配：KNN 投票 → 已有军团 ID

## 0.4 与现有子系统的边界

| 子系统 | 现状 | 与 v5.1 关系 |
|---|---|---|
| `model-pack/best.onnx` | 图片二分类（摸鱼/认真，MobileNetV3-Small，83.3%） | **无关**。本规格不调用摄像头、不加载该模型 |
| 名单守护 `guardian.js` / 主进程 | 按应用名处置，PID 进程树兜底 | 轴 A，本规格只读其结果作风险因子，不改处置 |
| 堡垒 L1–L4 | Electron/Tauri/Android 三端原生 | 轴 A 强制部分 + 轴 B 仪式参数，见 0.5 |
| 军团 | 已存在的军团库 | 只匹配已有军团 ID，不生成不命名 |

## 0.5 两轴正交（最高优先级安全边界）

| | 轴 A：处置轴 | 轴 B：负荷轴 |
|---|---|---|
| 载体 | 名单等级 L1–L4 | 负荷四档 |
| 取值 | L1 提醒 / L2 拦截 / L3 回桌面 / L4 DeviceAdmin 锁屏禁摄像头 | 充沛 / 正常 / 吃力 / 濒危 |
| 决定 | 对**应用**做什么 | **任务编排 + 堡垒仪式**参数 |
| 变更驱动 | 用户授权 | 每 2 天评估，带滞回 |
| 能否被对方降级 | **否** | 否 |

**轴 B 可调范围（v5.1 澄清，解决 v5 的 7.1/7.5 矛盾）：**
- 任务编排参数：任务量 ±20%、期限 ±10%、核心任务数、顺延规则、挑战开关
- 堡垒仪式参数：专注时长、每日次数、任务粒度、完成判定、提醒语气、会话内软约束

**不可调（安全红线）**：L1–L4 强制等级、白/灰/黑名单归属、L4 的 DeviceAdmin 锁屏与禁摄像头。

**红线**：濒危档的"会话内软约束最弱"仅指堡垒会话内的软约束（离开只提示不中断），**不适用于黑名单应用的 L4 硬锁**。两套系统职责不同：堡垒管"你想专注时帮你专注"，L4 管"你答应不碰的东西不许碰"。濒危可放松前者，永远不能放松后者。

---

## 1. 模块② 习惯向量（前置，全流程输入）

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

- 特征向量 `X ∈ R^8`，写入 `feature_vector` 表
- 归一化参数（min/max、均值、方差）随快照一起存，防止日后复算漂移
- 供模块①聚类、模块③ KNN 共用

---

## 2. 模块① 状态自动分类

### 2.1 输入

- 模块②产出的 8 维特征向量
- 近 90 天行为事件（来自 `behavior_event` 表）

### 2.2 算法

- **Mean Shift**：`estimate_bandwidth(X, quantile=0.3)` 估全局带宽；簇大小严重不均时改用 k 近邻局部带宽（k=7）
- **HDBSCAN**：`min_cluster_size=5, min_samples=3`，输出含噪声标签 -1
- **对齐**：Jaccard 相似度矩阵 + 匈牙利算法一一匹配
  - 两算法簇数不同 → Jaccard 矩阵补空簇（空簇与任何簇相似度 0），保证方阵
  - 噪声点（-1）不参与 Jaccard，单独走规则兜底
- **合并规则**：
  - 一对一高相似（>0.5）→ 采用 HDBSCAN 标签
  - 仅 Mean Shift 有、簇内 ≥3 点 → 保留为新状态
  - 仅 HDBSCAN 有 → 标记"待观察"
  - 噪声 → "未分类"，走第 9 节规则兜底
- **ID 稳定**：新旧质心余弦相似度 >0.7 沿用旧 ID
  - 质心定义：簇内成员 8 维特征的算术平均并重新归一化（HDBSCAN 不产出质心，须显式计算）

### 2.3 输出

- `state_label`：状态名
- `state_confidence`：置信度
- `state_centroid`：质心向量（供下次对齐）
- 每次重评写 `state_cluster_history`，保留旧质心用于 ID 对齐与撤销

### 2.4 触发

- 每 14 天，或累积 50 条新事件
- 样本 < 30 → 全部"未分类"，不聚类

### 2.5 状态命名（描述性标签，非类别定义）

**先后关系写死**：簇的数量、形状、边界全部由数据决定；词表只在聚类完成后，给已有簇起一个人话名字。

- 命名格式：`{节奏词}·{风格词}`，例：稳推进·白天型 / 高延期·久未动
- 起不出来就写"未命名簇 N"，不强行套词
- 词表不是预设类别，不参与聚类，不影响簇数
- 文档与 UI 均不得暗示"系统有四类/七类用户"

---

## 3. 模块③ KNN 回归

### 3.1 两个用途

- 耗时预测：预测单任务完成所需时长 → 喂 A\* 的 g(n)
- 军团匹配：K 邻居加权投票 → 已有军团 ID

### 3.2 参数

- K = 15–30（默认 20）
- 距离：欧氏（特征已归一化）
- 权重：`1/(d+ε)`

### 3.3 军团匹配（只匹配，不命名）

前提：军团库已存在，存于 `legion_library` 表。本模块不生成军团、不命名军团。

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
- 归属变化需连续两次匹配一致才正式切换（滞回），中间态写 `legion_match_pending`

### 3.8 换团与退出

- 自动换团：归属改变 → 提示，用户确认才换
- 手动换团：用户可指定，置信度 < 0.4 时提示"这个不太像你"
- 退出：关掉后走第 9 节规则兜底，不再匹配

### 3.9 防坑（v5.1 收回 v5 的回退）

- **样本不均（唯一方案）**：投票按军团样本数倒数加权，`w_i = (1/(d_i+ε)) × (1/N_{legion(i)})`
  - v5.1 删除"或每军团最多取 k/团数 个邻居"——两种压制叠加会重复压小团，且"或"导致实现不唯一
- **置信度虚高**：K ≥ 15，top1 领先 top2 ≥ 0.15
- **状态过滤后样本不足**：退回全量，不硬凑
- **频繁跳团**：连续两次一致才切换

---

## 4. 模块④ 轻量梯度下降

### 4.1 学什么

```
risk(task) = σ( θ₁·abandon_rate_cluster
              + θ₂·postpone_norm
              + θ₃·(1 - p_done_knn)
              + θ₄·time_mismatch
              + θ₅·deadline_pressure )
```

标签：`y = 1` 表示任务在期限内完成，`y = 0` 表示放弃或超期。损失为 `BCE(σ(θ·x), y)`。

### 4.2 防目标泄漏（强制，训练管线写成断言）

`abandon_rate_cluster` 与 `p_done_knn` 都依赖结算标签，直接进 σ 会造成反馈型泄漏（越预测放弃→越往后排→越真放弃→θ 越确信）。**三条硬约束**：

1. **时间窗隔离**：`abandon_rate_cluster` 只用 `t − Δ` 之前的结算，`Δ ≥ 7 天`；预测 t 时刻任务时不得触碰 t 及之后的标签
2. **留一法（v5.1 补）**：计算样本 i 的同类放弃率时排除 i 自身——时间窗只排除了"未来"，没排除"自己"
3. **out-of-fold**：`p_done_knn` 用 K 折外的邻居预测，禁用自身所在折

```python
def features_for(settlement_i, history, delta_days=7):
    cutoff = settlement_i.t - timedelta(days=delta_days)
    past = [s for s in history if s.t < cutoff]                      # 时间窗隔离（断言）
    cluster = same_state(past, settlement_i.state)
    abandon_rate = mean([s.abandoned for s in cluster if s.id != settlement_i.id])  # 留一（断言）
    knn_train = oof_neighbors(settlement_i, history, delta_days)    # OOF（断言）
    p_done = knn_predict_done(settlement_i.x, knn_train)
    return [abandon_rate, settlement_i.postpone_norm, 1-p_done,
            settlement_i.time_mismatch, settlement_i.deadline_pressure]
```

三条都在训练管线里写成 `assert`，违反即报错，不允许"先跑起来再说"。

### 4.3 更新时机

- 每次任务结算（完成/放弃）→ SGD 一步
- 学习率 1e-3 量级，L2 正则 1e-4，防震荡
- 只更新 θ，不动聚类和特征
- 样本 < 30 时不更新，用初始权重（见第 9 节），并标注"未校准"
- 每次更新写入 `risk_theta_version` 表，带 `effective_from`，支撑撤销

### 4.4 输出

- 实时 `risk(task) ∈ [0,1]`
- 用于：任务排序、风险角标、放弃预警、负荷调节输入

### 4.5 可解释性

风险分必须能拆因子展示。

这时阿刺说："风险 0.72。同类放弃率 45%，你延期 2 次，预测完成概率 38%，还排在你不常干活的上午。四个毛病凑一块，不黄才怪。"

---

## 5. 模块⑤ 自适应复习曲线 + 放弃风险

### 5.1 复习曲线

- 基于艾宾浩斯间隔，按个体记忆衰减速率自适应调整
- 复习节点作为 A\* 图中的周期性节点参与规划

### 5.2 放弃风险分析

- 单任务风险 `task_risk`（模块④输出）
- 用户负荷风险 `user_load_risk`（连续延期、近期放弃率、活跃度下滑合成）

**两者分离，不混用**：task_risk 用于任务级排序与角标；user_load_risk 用于第 7 节负荷档。

### 5.3 user_load_risk 合成（v5.1 补公式）

```
user_load_risk = clamp(a·recent_abandon_rate
                     + b·consecutive_postpone_norm
                     + c·activity_drop, 0, 1)
```
默认 `a = b = c = 1/3`，可随 θ 一起在线校准（同样走 4.2 的隔离断言）。每次计算写 `user_load_risk_history`，含因子拆分，供记录页展示与撤销。

---

## 6. 外层编排：A\* 规划（可采纳性重写）

### 6.1 图结构

- 节点：任务 / 里程碑
- 边：依赖关系，带 `min_gap`
- 起点：今天；终点：虚拟汇点

### 6.2 代价函数（量纲统一为小时 + 锁定权重）

```
risk_to_hours(n) = risk(n) × 预估时长(n)

g(n) = Σ ( w_time × elapsed_hours + w_risk × risk_to_hours )
f(n) = g(n) + h(n)
```

**v5.1 关键约束：锁定 `w_time = 1, w_risk = 1`。**

即 `g` 全程以小时为单位，等于"总耗时 + 总风险折算小时"。理由：6.3 的 max 方案只有在两个分量**直接相加**时才可采纳；若归一化成 `w_time + w_risk = 1` 的加权平均，max 会高估（反例见 6.4）。用户侧可解释性不受影响："这任务的风险相当于多花 40 分钟"。

### 6.3 启发函数（同类下界取 max，分量化简）

```
h(n) = max( h_time, h_chain ) + h_risk

h_time  = 时间压力下界（用历史最高日产能算最少天数）× 每日可用专注小时
h_chain = 关键链长度（乐观并行）× 单任务最短时长
h_risk  = Σ_{剩余任务} min_historical_risk(type) × 预估时长   （折算成小时）
```

**v5.1 修正说明：**
- `h_time` 与 `h_chain` 都是**时间分量** T 的下界 → 同类取 max（v5 已做对）
- `h_risk` 是**风险分量** R 的下界，与时间是**不同分量**，应与时间下界**相加**，而非一起 max（v5 把三者一起 max 是错的）
- 学出来的自适应 risk **不进 h**，`h` 只用固定历史窗口的 `min_historical_risk`；实时 risk 只进 g 与决策层

### 6.4 可采纳性证明 + v5 方案反例

设真实剩余时间代价 `T`、真实剩余风险小时 `R`。因 `w = 1,1`，真实剩余总代价 `G = T + R`。

1. `h_time ≤ T`、`h_chain ≤ T`（两者都是 T 的下界）→ `max(h_time, h_chain) ≤ T`
2. `h_risk ≤ R`（`min_historical_risk` 是固定历史窗口最小值，≤ 真实风险；折算用同一预估时长）
3. 相加得 `h(n) = max(h_time,h_chain) + h_risk ≤ T + R = G`
4. 故 h 可采纳，A\* 在窗口内最优。∎

**v5 原方案 `h = max(h_risk, h_time, h_chain)` 为何必须改：**

反例：某用户任务零风险 `R = 0`，剩余时间下界精确 `h_time = T = 10`。若采用归一化 `w_time = w_risk = 0.5`，则真实代价 `G = 0.5×10 + 0.5×0 = 5`，而 `h = max(0, 10, ...) = 10 > G` → 不可采纳，A\* 可能漏掉最优解。

修复有两路，v5.1 选第一路：
- **路线一（采用）**：`w = 1,1`，`g = T + R`，`h = max(h_time,h_chain) + h_risk`。可采纳且比"三者取 max"更强（下界更紧，搜索更快）
- **路线二（备选）**：保留归一化 `w_time+w_risk=1`，则必须 `h = w_time×max(h_time,h_chain) + w_risk×h_risk`，且逐项证明 `h_time ≤ T`、`h_risk ≤ R`

### 6.5 状态空间控制

真实搜索状态是 `(任务子集, 当前时刻, 上一任务结束时刻)`：

- 任务子集：≤ 8 任务 → 2⁸ = 256
- 当前时刻：按 15 分钟离散，单日约 96 格
- 上一任务结束时刻：可由当前时刻推出，不额外增维

单日窗口下总量约 `256 × 96`，仍可秒解。周规划用 IDA\* 控内存，动态环境用增量重规划（D\* Lite 思路）。文档不得只写 2⁸——那只是子集空间。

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
| 充沛 | <0.25 | 任务量 +20%，期限 -10%，堡垒仪式参数可加强 |
| 正常 | 0.25–0.55 | 维持默认 |
| 吃力 | 0.55–0.75 | 任务量 -20%，期限 +20%，暂停挑战，堡垒仪式参数略降 |
| 濒危 | >0.75 | 只留 1–2 核心任务，其余顺延，堡垒保留但降难度、放松强度 |

### 7.2 滞回机制

- 升档需连续 2 天达标
- 降档需连续 2 天回落
- 防阈值附近抖动

### 7.3 实时信号

- 当天连续延期 2 次 → 立即触发放松（绕过滞回）
- 当天放弃 1 个任务 → 立即触发放松
- 实时降档仍写 `adapt_log`，注明触发源是实时信号

### 7.4 调节优先级

```
用户状态风险 > 单任务风险
```
人快崩了，不谈任务难度。

### 7.5 安全边界（确认通过，v5.1 澄清可调清单）

负荷四档只调**任务编排参数 + 堡垒仪式参数**，绝不触碰名单强制等级。

- **可调**：任务量、期限、核心任务数、顺延规则、挑战开关、专注时长、每日堡垒次数、任务粒度、完成判定、提醒语气、会话内软约束
- **不可调**：L1–L4 强制等级、白/灰/黑名单归属、L4 的 DeviceAdmin 锁屏与禁摄像头

濒危档的"会话内软约束最弱"仅指堡垒会话内的软约束（离开只提示不中断），不适用于黑名单应用的 L4 硬锁。两套系统职责不同：堡垒管"你想专注时帮你专注"，L4 管"你答应不碰的东西不许碰"。濒危可放松前者，永远不能放松后者。

> 开发者确认：此边界为全案第一红线，已确认。实现时 L4 硬锁代码路径不得读取任何负荷档参数。

---

## 8. 堡垒仪式参数分级（只管仪式）

堡垒永不关闭，只随档位调仪式参数。

| 参数 | 充沛 | 正常 | 吃力 | 濒危 |
|---|---|---|---|---|
| 单次专注时长 | 60 min | 45 min | 35 min | 25 min |
| 会话内软约束 | 强提示 | 标准提示 | 弱提示 | 最弱（离开只提示） |
| 每日堡垒次数 | 不限 | 不限 | ≤4 | ≤2 |
| 任务粒度 | 原任务 | 原任务 | 轻度拆分 | 自动拆小块 |
| 完成判定 | 严格 | 标准 | 略宽 | 宽松（部分推进也算） |
| 提醒语气 | 正常毒舌 | 正常 | 收半分 | 收住，只留一句 |

核心逻辑：堡垒是仪式感，不能砍；门槛降下来，人才做得动。表内所有项均为仪式参数，与名单强制等级无关。

---

## 9. 冷启动与规则兜底（写死）

| 条件 | 兜底行为 |
|---|---|
| 特征样本 < 30 | 状态一律"未分类"，不聚类 |
| 状态"未分类" | A\* 的 risk 用全局先验常数 0.3 |
| 军团库样本 < 30 | 走质心距离；仍不足则一律"独狼" |
| 军团匹配关闭 | 一律"独狼"，走默认排期 |
| 负荷风险无法计算 | 按"正常"档 |
| θ 尚未学到 | 用初始权重（各项 0.2），标注"未校准" |

所有兜底写一条 `adapt_log`（`reversible=true`），样本达标后自动复核。

---

## 10. 状态 → 六消费方映射

| 消费方 | 状态如何生效 |
|---|---|
| 负荷调节 | 状态参与 user_load_risk 计算 |
| A\* 权重 | 不同状态不同 cost 权重 |
| 风险先验 | 状态簇历史放弃率作 risk 基线 |
| 军团匹配 | 状态限定 KNN 搜索池 |
| 堡垒仪式参数 | 状态档位联动仪式参数 |
| 阿刺语气 / UI | 濒危收住，充沛放开；状态卡、趋势图、周报 |

**验收标准**：删掉状态，系统行为必须发生变化，否则视为装饰。

---

## 11. 文案体系

### 11.1 基调

- 阿刺第一人称，用户第二人称，不用"您"
- 结构：现象 → 判断 → 动作 → 退路
- 禁忌：机器腔、爹味、鸡汤、威胁（契约金除外）、弹窗轰炸
- 全端去 emoji，风险标签用纯文字
- 系统只有阿刺一张嘴，不设第二个角色

### 11.2 状态文案

每个状态配：状态名 + 阿刺一句话 + 可展开依据。

这时阿刺说："一堆任务挂着不动，延期三次起步。要不先挑最小的那个动一下？不是我催你，是这堆东西再放下去，你自己看着都烦。"

### 11.3 负荷调节文案

充沛档：

这时阿刺说："最近状态不错，有点闲。给你加了两成任务，期限收紧一点。撑不住就说，随时撤。"

吃力档：

这时阿刺说："最近有点顶不住了吧？延期三次，放弃一个。给你减了两成任务，期限放宽些。先把核心的做完，其他往后挪。"

濒危档：

这时阿刺说："停一下。你这几天状态不对，我不骂你了。任务只留两个最要紧的，其他顺延。堡垒还开着，但我把强度调低了——专注 25 分钟就行，做不到也不扣你。先去喘口气。"

恢复提示：

这时阿刺说："缓过来点了？那咱把堡垒强度慢慢调回去。今天先试 35 分钟，别逞强。"

### 11.4 任务风险文案（去 emoji）

- 低：无提示
- 中：文字标签「有点悬」+ 拆解建议
- 高：文字标签「快黄了」+ 三个动作选项

高风险时，这时阿刺说："风险 0.72。三个选择：拆两步、挪周末、现在干十分钟。选一个，别放着。放着我就当你放弃了。"

### 11.5 军团匹配文案

正式入团：

这时阿刺说："你最近更像 XX。要换过去吗？换了之后排期逻辑也跟着变。"

观察期：

这时阿刺说："有点像 XX，但还没那么像。再看两周，别急着认领。"

独狼：

这时阿刺说："数据还太少，我暂时看不出你像哪个团。不丢人，再攒几天。"

### 11.6 自适应记录页

记录条目是客观日志，语气按阿刺来，不装第三方播报。

这时阿刺说："12 月 13 日，保底。核心任务保留，堡垒仪式参数下调，45 分钟降到 25 分钟，会话内提示减弱。原因：连续延期 3 次，放弃 1 个。3 天后复核，不满意随时撤。"

### 11.7 首次启用引导

这时阿刺说："这套东西会看你的行为调任务量和强度。能关，能撤，能查。不想用就说一声，我不偷偷开。"

---

## 12. 数据表结构

### 12.1 逻辑表

```sql
-- 原始行为事件（模块①输入）
CREATE TABLE behavior_event (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    task_id INTEGER,
    occurred_at TIMESTAMP NOT NULL,
    payload BLOB
);
CREATE INDEX idx_be_user_time ON behavior_event(user_id, occurred_at);

-- 特征向量（模块②产物）
CREATE TABLE feature_vector (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    vec BLOB NOT NULL,            -- 8 × float32
    norm_params BLOB,             -- min/max/mean/std，防特征漂移
    computed_at TIMESTAMP NOT NULL
);
CREATE INDEX idx_fv_user_time ON feature_vector(user_id, computed_at);

-- 状态簇 + 历史（历史供 ID 对齐与撤销）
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

-- 军团库（已存在的军团本体）
CREATE TABLE legion_library (
    legion_id TEXT PRIMARY KEY,
    name TEXT,
    centroid BLOB,
    member_count INTEGER,
    updated_at TIMESTAMP
);

-- 军团匹配记录 + 滞回中间态
CREATE TABLE legion_match_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    legion_id TEXT,
    confidence REAL,
    status TEXT,                  -- confirmed / observing / lone_wolf
    basis TEXT,                   -- JSON，原样保存 3.6 输出
    matched_at TIMESTAMP
);
CREATE TABLE legion_match_pending (
    id INTEGER PRIMARY KEY,
    legion_id TEXT,
    hits INTEGER,                 -- 连续一致次数，<2 不切换
    updated_at TIMESTAMP
);

-- 任务结算（模块④标签）
CREATE TABLE task_settlement (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    task_id INTEGER NOT NULL,
    outcome TEXT NOT NULL,        -- done / abandoned / postponed
    settled_at TIMESTAMP NOT NULL
);
CREATE INDEX idx_ts_user_time ON task_settlement(user_id, settled_at);

-- 风险权重版本（支撑撤销）
CREATE TABLE risk_theta_version (
    id INTEGER PRIMARY KEY,
    theta BLOB NOT NULL,
    loss REAL,
    effective_from TIMESTAMP NOT NULL,
    revoked BOOLEAN DEFAULT 0
);

-- 用户负荷风险历史
CREATE TABLE user_load_risk_history (
    id INTEGER PRIMARY KEY,
    risk REAL,
    level TEXT,
    factors TEXT,                 -- JSON 因子拆分
    computed_at TIMESTAMP
);

-- 自适应记录 + 堡垒仪式参数记录（不含名单强制等级）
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
    level TEXT,                   -- ample / normal / strained / critical
    focus_minutes INTEGER,
    session_prompt_strength TEXT, -- 会话内软约束，非 L1-L4
    changed_at TIMESTAMP
);
```

### 12.2 存储适配层（v5.1 补回，落地必需）

上述是**逻辑表**，五端物理存储不同，必须经统一接口 `PQData.table(name)` 访问，不得各端直接写原生存储：

| 端 | 物理存储 | 落法 |
|---|---|---|
| Electron 桌面 | `userData/data.json`（现有） | 小表作为内嵌数组；`behavior_event` / `task_settlement` 等大表拆 `userData/events.json` / `settlements.json`，按需加载 |
| Tauri 桌面 | SQLite（`store.rs` 已有 rusqlite） | 直接建 12.1 的物理表，走同一 `PQData` 接口 |
| Web / PWA | IndexedDB | 每张逻辑表一个 object store；localStorage 只放小配置与版本号 |
| Android | Capacitor WebView IndexedDB | 与 Web 同源 |
| 官网 | 不落本地算法数据 | 只读发布物 |

`PQData.table(name)` 至少提供 `append / get / range / latest / count / revert`，五端同源同签名。θ 回滚、adapt_log 撤销均通过它实现。

---

## 13. 验收清单

- [ ] 数据流顺序为 ②→①→③→④→⑤，文档各处一致
- [ ] 三条反馈回路的时间常数已写明
- [ ] A\* 的 h 为 `max(h_time,h_chain) + h_risk`，且锁定 `w_time=w_risk=1`；单元测试覆盖 6.4 的反例（不得出现 h > G）
- [ ] g 的量纲统一为小时，risk 折算成等效小时
- [ ] 搜索状态含"当前时刻"维，不只写 2⁸
- [ ] θ 训练有 7 天以上时间窗隔离 + 留一法 + out-of-fold，三条均为断言
- [ ] 每次 θ 更新写入 `risk_theta_version`，可撤销
- [ ] 数据表覆盖事件、特征、结算、军团库、θ 版本；五端经 `PQData.table()` 访问
- [ ] **负荷四档不触碰 L1–L4 与三名单；L4 硬锁代码路径不读取任何负荷档参数**
- [ ] 濒危档不关闭堡垒，只降任务编排与仪式参数
- [ ] 冷启动兜底规则确定性、可枚举
- [ ] 全文无 emoji
- [ ] 状态词表为描述性标签，不构成预设类别
- [ ] 全文只有阿刺一个角色

---

## 附：落地顺序建议（非验收项）

1. `PQData` 存储适配层（五端）— 一切的基础
2. 模块② 习惯向量 + 冷启动规则兜底 — 先让新用户路径稳定
3. 模块① 状态分类 + `state_cluster_history` — ID 稳定优先
4. 数据表与留痕（`adapt_log` / `risk_theta_version`）— 可撤能力要在功能前
5. 模块③ KNN + 军团匹配（只匹配，倒数加权）
6. 模块④ θ（含三条隔离断言）+ 模块⑤ 复习
7. A\*（6.4 反例单测先写）+ 负荷档 + 堡垒仪式参数联动
8. 文案层（阿刺单角色、去 emoji）贯穿每步
