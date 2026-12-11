# PlanQuest 自适应算法规格 v5.7（定稿）

> 基于 v5.6 定稿。v5.7 只做一件事：**把 `PQData` 六个基础方法的签名与 `revert` / `transaction` / `migrate` 的语义钉死到可编码程度**，重点修掉 v5.6 在 Tauri/SQLite 端两处不可实现的写法。
> 此前各版内容保持不变，只在指定章节做替换。**本文"5.3"等无 `v` 前缀的数字均指章节号，版本写作 v5.7。**

---

## 0. 修订说明

### 0.0.1 v5.6 → v5.7（本次）

| # | v5.6 的问题 | v5.7 处理 |
|---|---|---|
| X | 12.2 的六个基础方法只列名字：`range/latest` 用哪个时间字段未定（12.1 各表索引字段不同）、`count()` 带不了 where，而 5.3 的 `D7/E7/E_prev` 必须按时间窗 count | 写死六方法签名：`range(from,to,timeField)` 左闭右开、`latest(timeField)` 按时间倒序且**禁用 `MAX(id)`**、`count(filter)` 支持 `{timeField,from,to,where}`；`timeField` 是白名单枚举，**禁止字符串拼进 SQL**（12.2） |
| Y | `revert` 只写"标记 revoked"，没定义**撤销后状态回到哪一版**：`adapt_log` 与 `fortress_level_log` 无关联字段，找不到"该 log 生效前的 level"；`risk_theta_version.effective_from` 允许并列，排序不确定 | 定义 **current = 最新未撤销行**：θ 表与堡垒档位表加单调 `seq`（同事务写两条也不并列），排序一律 `seq DESC, id DESC`，`effective_from` 只展示不参与排序；`adapt_log` 加 `target_table/target_id/state_before/state_after`，`fortress_level_log` 加 `adapt_log_id`；`revert(id)` **只允许撤销最后一个未撤销行**，标记 `revoked=1` 后当前状态自动回退到前一有效行，历史行不改写、不物理删除（12.1、12.2） |
| Z | 12.2 写"Tauri/SQLite 用 BEGIN/COMMIT/ROLLBACK 包裹 fn 的同步执行"——fn 是 JS 回调走 IPC，Rust 看不到；且 `Transaction<'conn>` 借用的 `Connection` 不是 Send，跨不过 `.await`，这句在 Tauri 端不可实现 | 明示原写法错误。**Tauri 端选方案 C**：连接存 `Arc<Mutex<Connection>>`，用显式 `BEGIN IMMEDIATE` 在连接上开事务，IPC 往返期间事务保持打开，每次 PQData 操作带 `txId`，锁只在单条同步语句期间持有（绝不跨 await）；单全局事务槽 + token 校验 + 30 秒空闲自动 ROLLBACK + 断连/退出回滚（12.2） |
| AA | `migrate` 用 `PRAGMA user_version`（全库级），而 Electron 是 `data.json`/`events.json` 多文件，版本权威未定；"一张表 v3、另一张 v2"会留下不一致中间态 | **全库统一版本为唯一权威**（SQLite `PRAGMA user_version` / JSON `_meta.schema_version` / IDB meta store），禁止表级独立版本；另建 `schema_version` 审计表记每级迁移的 from/to/时间/快照 id，**只作审计不作权威**；DDL 与版本号在同一事务提交（12.1、12.2） |

### 0.0.2 v5.5 → v5.6

| # | v5.5 的问题 | v5.6 处理 |
|---|---|---|
| V | U 条的过渡期写"满 14 天无论如何自动恢复正常口径"——这是拍脑袋的硬截止，按固定天数恢复不看窗口状态；长静默期下会在窗口仍含休假数据时强制恢复，等于把"回来当天背刺"推迟成"回来第 15 天背刺" | 改为**唯一退出条件：前窗 `[now−14d, now−7d)` 与静默期完全不相交**（即 `now−14d ≥ E`，E 为静默期结束时刻）；按状态判断，**不再有"满 N 天强制恢复"**；说明因前窗最远回溯 14 天，该条件在退出后 14 天必然满足（从静默期开始起算跨度 = 静默期长度 + 14 天），过渡期内重入静默期则重置（5.3、13） |
| W | Electron 开机流水隐含假设 `shutdown` 事件必达；拔电源、系统崩溃、进程被杀时收不到 `shutdown`，流水里留未闭合记录，被当成"一直开机到本次启动"，U7 虚高 → 静默期豁免失效 | 流水**必须容忍未闭合记录**：每 5 分钟写心跳 `last_heartbeat_at`；启动时若上条未闭合，`shutdown_at = last_heartbeat_at`（按心跳截断，**不按本次启动时间**）；心跳缺失则回退 `boot_at`（区间≈0）；`suspend` 期间不计入 U7（5.3、13） |

### 0.0.3 v5.4 → v5.5

| # | v5.4 的问题 | v5.5 处理 |
|---|---|---|
| T | 5.3 设备离线判定只写"开机时长低于阈值"，阈值未写死（与 v5.2 `min_historical_risk` 窗口没写死同类错误）；且未列五端 `detectable` 预期，Web 端实现者可能去申请无用权限 | 阈值写死 `U7 < 24h` 常量、不随版本调；列五端 `detectable` 预期（Electron true / Tauri 视平台 / Web+PWA 固定 false 且禁申请权限 / Android 默认 false）（5.3、12.2） |
| U | 静默期只冻结档位与实时信号；退出后 `E_prev` 把休假的 0 事件计入，`activity_drop` 飙到 1，用户回来当天被降档——"休假期间保护、回来当天背刺" | 退出后加最长 **14 天过渡期**：`E7/E_prev` 剔除静默期时段，前窗仍与静默期重叠时 `activity_drop` 不判 1；过渡标记写入历史（5.3、13） |

### 0.0.4 v5.3 → v5.4

| # | v5.3 的问题 | v5.4 处理 |
|---|---|---|
| P | 5.3 两个 rate 分母措辞不一致（"全部结算数" vs "同窗口全部结算条数"），实现者会当成两个东西；且按结算事件计会让"一个任务延 5 次"把因子推高，未写清后果 | 定义公共符号 `D7`，两因子分母统一引用；写明该因子衡量**延期行为频次密度**，非"多少个任务在拖"，需后者应另设按任务去重因子（5.3） |
| Q | 5.3 `activity_drop` 前窗 > 0 且近窗 0 直接给 1，休假/出差/换设备会被误判"快崩了"并降档，用户回来发现任务被减 | 加**静默期豁免**：用户声明休假/暂停或可靠设备离线证据 → `activity_drop = 0` 并写 `adapt_log`；**静默期内冻结负荷档切换**，防 risk 归零反升"充沛档"（5.3、7.2） |
| R | 12.2 "运行时检测非 PQData 来源的 pending Promise"在 JS 里做不到可靠检测，会让实现者去做注定做不好的东西 | 明示运行时检测不可靠、**不实现**；改为 lint 规则 + code review，列八条禁止事项清单（12.2、13） |
| S | 验收清单第 8 步演练"未通过则不得上线"没说未通过后怎么办，实际会变成"先上了再说" | 补处置：必须修到通过，或书面记录已知缺陷 + 影响范围 + 开发者签字确认后方可上线，并进入下一版本必修复列表（附录、13） |

### 0.0.5 v5.2 → v5.3

| # | v5.2 的问题 | v5.3 处理 |
|---|---|---|
| L | 5.3 `consecutive_postpone_norm`（旧名）按"从最近结算往回数连续 postponed"定义：最近一条若是 done，因子立刻归零，哪怕之前连延 10 次——捕捉的是"最后一次没拖"，不是"最近在拖"，且极不稳定 | **改名 `recent_postpone_rate`** 并重定义为"近 7×24h 窗口内 postponed 结算数 / 同窗口全部结算数"，与 `recent_abandon_rate` 同窗口同分母口径（5.3） |
| M | 5.3 `activity_drop` 前窗为 0 时恒为 0，冷启动期三因子实际只剩两项，实现者易误以为永远等权 | 写明冷启动期阈值 0.25/0.55/0.75 需在冷启动场景单独验证，并列入验收清单（5.3、13） |
| N | 12.2 `transaction(fn)` 同步签名 + 异步内部：fn 内的读若非延迟读会拿到旧值；误用异步工具函数会静默写错；更隐蔽的是 IndexedDB 在 `await` 期间事务会自动提交 | 改 `async transaction(fn)`，五端统一 `await`；读必须是事务内真实读，禁"先收集后重放"；加运行时检测与两条新验收用例（12.2、13） |
| O | 落地顺序第 8 步"验证过撤销路径"无验收口径 | 补端到端演练：降档 → 用户点撤销 → 档位回退 → `adapt_log` 标记 `revoked`，五端各跑一次（附录、13） |

### 0.0.6 v5.1 → v5.2

| # | v5.1 的问题 | v5.2 处理 |
|---|---|---|
| H | 5.3 `a=b=c=1/3` 写"可随 θ 在线校准"，但 a/b/c 没有标签；θ 的标签是任务结算，a/b/c 只有滞后且极弱的下游监督（负荷档切换是否正确），在线学会学出噪声 | **写死固定值，禁止在线校准**。给出未来允许校准的三个硬前提（独立标签或强监督代理 + 独立验证集 + 离线显著胜出后版本化发布），并明确"不允许与 θ 同循环更新"（5.3） |
| I | 5.3 `activity_drop` 未定义：分子分母是什么、分母为 0 怎么办都没写，五端必然实现不一致 | **写死定义**：`activity_drop = clamp(1 − 近 7 天事件数 / 前 7 天事件数, 0, 1)`，并列全部分母为 0 的分支；同节写死另两个因子的窗口与分母规则（5.3） |
| J | 12.2 `PQData.table()` 只有 `append/get/range/latest/count/revert`，缺 `transaction(fn)` 与 `migrate(from,to)`：θ 更新与 `adapt_log` 分离写入会崩溃留半截；五端存储格式演进无迁移钩子会丢数据 | **补两个必需方法**并给出五端落法与验收口径（12.2） |
| K | 落地顺序第 7 步把"6.4 反例单测 + 负荷档 + 堡垒仪式联动"挤成一步，太重；且负荷档上线前必须先有 `adapt_log` 撤销能力（第 4 步已具备） | **拆成三步**：7 只做 A\*（含反例单测），8 只做负荷档（前置：第 4 步撤销能力可用），9 才做堡垒仪式联动（依赖 8）（附录） |

### 0.0.7 v5 → v5.1（继承）

| # | v5 的问题 | v5.1 处理 |
|---|---|---|
| A | 第 5 条安全边界需开发者确认 | **确认通过**。但 7.5"只调仪式参数"与 7.1"任务量 ±20%/期限 ±10%"矛盾（后者是任务编排参数）。轴 B 可调范围改为"任务编排 + 堡垒仪式"两类；不可调清单不变，仍为 L1–L4 与三名单（0.5、7.5） |
| B | 6.3 `h = max(h_risk, h_time, h_chain)` 可采纳性缺前提 | 锁定 `w_time = w_risk = 1`（g = T + R，全程小时）；改为 `h = max(h_time, h_chain) + h_risk` 并给出证明与反例（6.3、6.4） |
| C | 3.9 退回 v4 的"或每团最多取 k/团数"模糊写法 | 恢复 v4.1 的唯一方案：按军团样本数倒数加权（3.9） |
| D | 缺存储适配层，五端无法落地 | 补回 `PQData.table(name)` 与五端物理存储映射（12.2） |
| E | `user_load_risk` 只有文字描述，无公式 | 补合成公式与留痕（4.3、5.3） |
| F | 防泄漏只写时间窗 + OOF，漏了同类放弃率的留一法 | 补 leave-one-out：时间窗排除过去点，留一排除自身（4.2） |
| G | 可采纳性证明缺失 | 补完整证明（6.4） |

**v5 相对 v4.1 的改进，v5.1/v5.2 全部采纳：**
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

| 子系统 | 现状 | 与 v5.2 关系 |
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
- 用户负荷风险 `user_load_risk`（近期延期、近期放弃率、活跃度下滑合成；**三因子定义与固定权重见 5.3**）

**两者分离，不混用**：task_risk 用于任务级排序与角标；user_load_risk 用于第 7 节负荷档。

### 5.3 user_load_risk 合成（v5.2 锁定：固定权重 + 写死因子定义）

```
user_load_risk = clamp(a·recent_abandon_rate
                     + b·recent_postpone_rate
                     + c·activity_drop, 0, 1)

a = b = c = 1/3        # 固定常量，禁止在线校准
```

**为什么锁死（v5.2）：** θ 有直接标签——`task_settlement.outcome` 给出 done/abandoned，所以能用 BCE 监督；a/b/c **没有标签**，`user_load_risk` 本身没有观测值，只能靠下游"负荷档切换是否正确"间接监督。这个信号既弱又滞后（按天评估、带滞回、还要等用户反馈），在线与 θ 同循环校准只会拟合噪声，并把档位抖成锯齿。因此 a/b/c 是**常量，不是参数**：实现中不得把它们放进任何 SGD / 在线更新路径，不得与 θ 同步更新，也不得提供"校准开关"。

**未来允许校准的三个硬前提（必须全部满足，缺一不可）：**

1. 先定义出 a/b/c 的**直接标签或强监督代理**（例如用户主动确认"这次减负对/不对"形成标注集），不得继续用下游档位切换当标签；
2. 训练与验证按时间隔离，且**必须有独立验证集**，验证集不参与任何权重拟合；
3. 离线回测在独立验证集上显著优于固定 `1/3`，经人工审核后以**版本化静态常量**发布（随版本升级替换，不在运行时逐样本更新）。

未满足以上三条前，任何端都不得实现在线校准路径。

**三个因子写死（五端同签名）：**

**公共口径（v5.4 统一，禁止各端自行改写措辞）：**

- `D7` = 近 7×24h 内 `task_settlement` 的**全部结算条数**（`outcome ∈ {done, abandoned, postponed}`，**按结算事件计，不按 `task_id` 去重**）
- `E7` = 近 7×24h 内 `behavior_event` 事件数；`E_prev` = 前 7×24h 内 `behavior_event` 事件数

| 因子 | 定义 | 分母为 0 / 边界处理 |
|---|---|---|
| `recent_abandon_rate` | `近 7×24h 内 outcome = abandoned 的结算条数 / D7` | `D7 = 0` → **0** |
| `recent_postpone_rate` | `近 7×24h 内 outcome = postponed 的结算条数 / D7` | `D7 = 0` → **0** |
| `activity_drop` | `clamp(1 − E7 / E_prev, 0, 1)`（静默期豁免见下） | `E_prev = 0` 且 `E7 = 0` → **0**；`E_prev = 0` 且 `E7 > 0` → **0**（活跃上升不算下滑）；`E_prev > 0` 且 `E7 = 0` → **1**，**但先走静默期豁免**；其余按公式 |

- **v5.3 改名与重定义原因**：v5.2 的"从最近结算往回数连续 postponed，遇 done/abandoned 归零"，会在用户今天只完成一个任务时把此前连延 10 次的信号瞬间抹平——捕捉的是"最后一次没拖"，不是"最近在拖"。改为**窗口占比**后，与 `recent_abandon_rate` 同窗口、同分母 `D7`，两项互补（一项看放弃、一项看延期）。
- **按结算事件计的后果（v5.4 写清）**：同一任务每 postpone 一次就多一条 `postponed` 结算，最终 done/abandoned 还会再产生一条。因此"一个任务延了 5 次"会同时抬高分子和分母，把因子推高。`recent_postpone_rate` 衡量的是**延期行为的频次密度**（单位结算里有多少次延期），**不是"有多少个任务在拖"**；高频延期的小任务会主导它。若后续确需"按任务去重的在拖占比"，必须**另设因子**（如按 `task_id` 去重的 `distinct_postponed_task_rate`），不得在现有因子上偷换口径，且新因子须重新做冷启动阈值验证。同理，`D7` 含多次 postponed 会稀释 `recent_abandon_rate`——这是统一口径后的既定行为，不是 bug。
- **静默期豁免（v5.4 新增，防止把休假判成崩溃）**：满足任一条件时 `activity_drop = 0`，并写一条 `adapt_log`（`reason = silent_period | device_offline`，注明触发源与起止时间）：
  1. **用户声明**：设置项 `silent_period`（休假/暂停，可设起止或手动结束），五端均有此开关，行为一致；
  2. **设备离线证据（增强路径）**：仅当该端能可靠取得"设备长时间关机/休眠"证据，且经统一接口 `PQData.deviceIdleEvidence()` 返回 `{ detectable, offline_ratio }`。**不可检测的端返回 `detectable: false`，只走用户声明路径**；严禁用"应用内无事件"反推设备关机——那是循环论证。判定阈值与五端能力见下文，写死不得自行发挥。

**设备离线判定（v5.5 写死）：** 记 `U7` = 近 7×24h 内设备累计开机时长。**阈值 `DEVICE_UPTIME_THRESHOLD_HOURS = 24`，判定条件为 `U7 < 24h`**（近 7 天累计开机不足 24 小时视为长时间关机/休眠）。`offline_ratio = 1 − U7/168` 仅作留痕，判定只看 `U7`。该阈值是与 a/b/c 同级的**版本化常量，不随版本调整、不得按端配置或在线修改**；如需变更须走版本发布 + 独立验证。

| 端 | `detectable` 预期 | 数据源 | 说明 |
|---|---|---|---|
| Electron 桌面 | `true` | 主进程 `os.uptime()` + `powerMonitor` 的 suspend/resume/shutdown 事件累积 + 5 分钟心跳 | 须记录开机事件流水并容忍未闭合记录（见下），不能只取当前 uptime |
| Tauri 桌面 | **视平台** | Windows `GetTickCount64` / macOS `kern.boottime` / Linux `/proc/uptime` | 能可靠采集才 `true`，否则 `false`；不得为凑 `true` 引入不可靠估算 |
| Web / PWA | **`false`（固定）** | 无 | 浏览器不提供该权限，**禁止尝试获取、禁止申请任何权限** |
| Android | **`false`（默认）** | `UsageStatsManager`，需 `PACKAGE_USAGE_STATS` 特殊权限（用户手动授权） | 仅当产品显式启用且用户已授权才可置 `true`，默认关闭 |
| 官网 | 不适用 | 不落本地算法数据 | — |

**Electron 开机流水的未闭合记录处理（v5.6 必做，否则 U7 虚高、豁免失效）：**

- 流水记录格式：`{ boot_at, shutdown_at?, last_heartbeat_at, suspend_intervals[] }`。`boot_at` 启动时写入；未闭合时 `shutdown_at` 为空。
- **心跳**：对未闭合记录每 **5 分钟**写一次 `last_heartbeat_at`（已闭合记录不再写）。
- **启动时检查**：若上一条记录 `shutdown_at` 为空，说明上次可能因拔电源 / 系统崩溃 / 进程被杀而没收到 `shutdown` 事件。此时 **`shutdown_at = last_heartbeat_at`（按心跳截断）**，**禁止按本次启动时间闭合**——否则断电到重启的间隔会被算成开机，U7 虚高，静默期豁免直接失效。
- 若 `last_heartbeat_at` 也缺失（首次心跳前就崩了），回退 `shutdown_at = boot_at`（该区间≈0，不计入 U7），保守处理。
- `suspend/resume` 之间的时段**不计入 U7**；若 `resume` 事件丢失，同样按心跳截断。
- 每次截断写一条 `adapt_log`（`reason = unclosed_boot_truncated`），保留原记录供查。
- **验收**：强杀进程 / 断电模拟后重启，U7 不得把断电到重启的间隔计入；"未闭合 + 心跳存在"与"未闭合 + 心跳缺失"两种流水各验一次。

- **静默期内冻结负荷档切换（必做）**：`activity_drop = 0` 后 `user_load_risk` 只剩两因子；若静默期无结算，两因子也为 0，`user_load_risk = 0` 本会升到"充沛档 +20% 任务"。因此**静默期内既不升档也不降档**（7.2 滞回与 7.3 实时信号均暂停），保持进入静默期前的档位；退出后按下面的过渡期口径重评估，不得直接恢复原窗口计算。
- **静默期退出过渡（v5.5 新增，v5.6 改为按窗口状态退出）**：静默期内 7.2/7.3 被冻结，休假期间若有任务到期被判 `abandoned`，实时降档保护不会触发；若退出后立刻恢复原口径，`E_prev` 会把休假期间的 0 事件计入，`activity_drop` 直接飙到 1，用户回来当天被砸进"吃力档"。因此：
  - 退出后进入过渡期；期间 `E7` 与 `E_prev` **均剔除静默期覆盖的时段**，只统计落在静默期外的事件。
  - 剔除后 `E_prev' = 0`（前窗完全落在静默期内，常见）时，按既有分支 `activity_drop = 0`，**不判 1**。
  - **唯一退出条件（v5.6）**：前窗 `[now−14d, now−7d)` 与静默期 `[S, E]` **完全不相交**，即 `now − 14d ≥ E`（E 为静默期结束时刻）。**删除"满 N 天强制恢复"的硬截止**——固定天数不看窗口状态，长静默期下会在窗口仍含休假数据时恢复，把"回来当天背刺"推迟成"回来第 N 天背刺"。
  - **为什么上界仍是退出后 14 天（不是拍脑袋常数）**：前窗最远只回溯 14 天，故 `now − 14d ≥ E` 在 `now = E + 14d` 时**必然满足**；从静默期开始时刻 S 起算，最长跨度 = **静默期长度 + 14 天**。无论静默期是 7 天还是 30 天该上界都成立，但**退出判断每次按实际窗口状态做，不靠天数猜测**。
  - **过渡期内用户再次声明静默期 → 过渡期重置**，以新的 E 重新计算退出条件；多段静默期按最后一段处理。
  - 过渡期每次计算在 `user_load_risk_history` 标记 `silent_transition = true`、静默期区间与剔除区间，供记录页展示与撤销。
- **冷启动说明（v5.3 补）**：前窗无数据时 `activity_drop` 恒为 0（见上表分支），此时 `user_load_risk` 实际由 `recent_abandon_rate` 与 `recent_postpone_rate` **两项主导，并非三因子等权有效**。窗口结算数少时占比易走极端，**阈值 0.25 / 0.55 / 0.75 必须在冷启动场景单独验证有效性**，不得只用全量用户回测当依据；该验证已列入第 13 节验收清单。
- **窗口口径统一为精确 7×24 小时滚动窗口**：近窗 `[now−7d, now)`，前窗 `[now−14d, now−7d)`。事件取 `behavior_event.occurred_at`，结算取 `task_settlement.settled_at`。不用自然日/日历周，避免五端因时区或日起点不同算出错位结果。
- 分母为 0 **必须按上表分支处理**，禁止写成 `0/0 → NaN` 或统一 `max(denom, 1)`：后者在样本很少时会系统性抬高或压低 `activity_drop`，而冷启动期恰恰最需要稳定。
- 7.3 的实时信号（当天连续延期 2 次、当天放弃 1 个）**不进本公式**，直接触发放松并写 `adapt_log`，与本因子是两条独立路径。
- 每次计算写 `user_load_risk_history`，含三因子原始值、`D7/E7/E_prev` 原始计数、两个窗口起止时间、静默期标志与豁免来源、以及常量版本 `fixed_equal_v1`，供记录页展示与撤销。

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
- **静默期冻结（v5.4）**：静默期（5.3）内既不升档也不降档，7.3 的实时信号同步暂停，保持进入静默期前的档位；退出后按当前 `user_load_risk` 重评估并重新走滞回。防止 `activity_drop` 归零把休假用户误升到"充沛档 +20% 任务"。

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
    seq INTEGER NOT NULL UNIQUE,      -- 单调自增序号，排序唯一依据；同事务写两条也不并列
    theta BLOB NOT NULL,
    loss REAL,
    effective_from TIMESTAMP NOT NULL, -- 仅展示与历史窗口，不参与版本排序
    revoked BOOLEAN DEFAULT 0
);
-- 当前生效 θ := SELECT theta FROM risk_theta_version WHERE revoked=0 ORDER BY seq DESC LIMIT 1

-- 用户负荷风险历史
CREATE TABLE user_load_risk_history (
    id INTEGER PRIMARY KEY,
    risk REAL,
    level TEXT,
    factors TEXT,                 -- JSON 因子拆分
    computed_at TIMESTAMP
);

-- 自适应记录（含撤销所需的前后快照，不含名单强制等级）
CREATE TABLE adapt_log (
    id INTEGER PRIMARY KEY,
    date DATE,
    action TEXT,
    reason TEXT,
    reversible BOOLEAN,
    revoked BOOLEAN DEFAULT 0,
    target_table TEXT,            -- 被改动的表名，如 fortress_level_log / risk_theta_version
    target_id INTEGER,            -- 被改动行的 id，revert 据此定位
    state_before TEXT,            -- JSON：改动前的生效状态快照（fortress 为 level 等；θ 为 theta 数组）
    state_after TEXT              -- JSON：改动后的生效状态快照
);
CREATE TABLE fortress_level_log (
    id INTEGER PRIMARY KEY,
    seq INTEGER NOT NULL UNIQUE,  -- 单调序号，当前档位排序唯一依据
    level TEXT,                   -- ample / normal / strained / critical
    focus_minutes INTEGER,
    session_prompt_strength TEXT, -- 会话内软约束，非 L1-L4
    changed_at TIMESTAMP,
    adapt_log_id INTEGER          -- 反向关联触发本次变更的 adapt_log.id
);
-- 当前档位 := SELECT level FROM fortress_level_log WHERE revoked IS NOT 1
--             ORDER BY seq DESC LIMIT 1；见 12.2 revert 语义

-- 迁移审计表（只记录历史，不作版本权威）
CREATE TABLE schema_version (
    id INTEGER PRIMARY KEY,
    from_version INTEGER NOT NULL,
    to_version INTEGER NOT NULL,
    applied_at TIMESTAMP NOT NULL,
    snapshot_id TEXT              -- 该级迁移前快照的标识（文件路径 / IDB key）
);
```

**单调 `seq` 的分配（v5.7）**：`seq` 是**全表单调**的整数，由各端的原子序列分配器给出，不在业务代码里手写 `MAX(seq)+1`（并发/多标签页会撞号）。SQLite 用独立 `seq_alloc` 表 `UPDATE ... RETURNING`；Electron 用内存计数器 + 落盘时持久化；IndexedDB 用 meta store 内计数并在同一事务内递增。写入行时 `seq` 与行在同一次事务提交，不允许出现"行写入了但 seq 没分配"的中间态。

### 12.2 存储适配层（v5.1 补回，v5.2 补全，落地必需）

上述是**逻辑表**，五端物理存储不同，必须经统一接口 `PQData.table(name)` 访问，不得各端直接写原生存储：

| 端 | 物理存储 | 落法 |
|---|---|---|
| Electron 桌面 | `userData/data.json`（现有） | 小表作为内嵌数组；`behavior_event` / `task_settlement` 等大表拆 `userData/events.json` / `settlements.json`，按需加载 |
| Tauri 桌面 | SQLite（`store.rs` 已有 rusqlite） | 直接建 12.1 的物理表，走同一 `PQData` 接口 |
| Web / PWA | IndexedDB | 每张逻辑表一个 object store；localStorage 只放小配置与版本号 |
| Android | Capacitor WebView IndexedDB | 与 Web 同源 |
| 官网 | 不落本地算法数据 | 只读发布物 |

`PQData.table(name)` 提供下列六个基础方法，五端同源同签名。θ 回滚、adapt_log 撤销均通过它实现。

**六方法精确签名与语义（v5.7 写死，不再只列名字）：**

| 方法 | 签名 | 语义 |
|---|---|---|
| `append` | `async append(row) → id` | 插入一行，返回新行 id |
| `get` | `async get(id) → row \| null` | 按主键取，不存在返回 `null`（不抛错） |
| `range` | `async range(from, to, timeField) → row[]` | 按 `timeField ∈ 白名单` 取 `[from, to)` 左闭右开区间，`ORDER BY timeField ASC`；`timeField` 必须是该表已索引的时间字段（见下），传其他字段名直接抛错 |
| `latest` | `async latest(timeField?) → row \| null` | 按 `timeField`（默认该表主键时间字段）`ORDER BY timeField DESC, id DESC LIMIT 1`。**禁止用 `MAX(id)` 代替**——id 与时间不一定单调 |
| `count` | `async count(filter?) → number` | `filter = { timeField, from, to, where? }`；`from/to/timeField` 给定时按左闭右开时间窗计数，`where` 是等值条件对象（如 `{ outcome: 'abandoned' }`）。不传 filter = 全表行数。**5.3 的 `D7/E7/E_prev` 必须走带窗 `count`，不是全表 count** |
| `revert` | `async revert(id) → { ok, revoked_id, restored }` | 见下方"revert 语义"。 |

**各表时间字段白名单（`range/count/latest` 只能传这些值）：**

| 表 | 可索引时间字段 |
|---|---|
| `behavior_event` | `occurred_at` |
| `task_settlement` | `settled_at` |
| `feature_vector` | `computed_at` |
| `user_load_risk_history` | `computed_at` |
| `risk_theta_version` | `effective_from`（排序仍按 `seq`） |
| `fortress_level_log` | `changed_at`（排序仍按 `seq`） |
| `adapt_log` | `date` |
| `state_cluster_history` | `valid_from` |
| `legion_match_log` | `matched_at` |

- **`timeField` 必须校验为白名单常量后再拼进 SQL**（SQLite 端尤其禁止把外部字符串直接拼入 `ORDER BY`/`WHERE`）；校验失败抛错。五端同规则。
- Tauri 落法补充：`append` = `INSERT ... RETURNING id`；`get` = `SELECT * WHERE id=?`；`range/count` = `WHERE {timeField} >= ? AND {timeField} < ?`；`latest` = `ORDER BY {timeField} DESC, id DESC LIMIT 1`；全部参数化，只有经白名单校验的字段名可拼接。

**`revert(id)` 精确语义（v5.7 补，撤销后状态回到哪写死）：**

撤销是**逻辑标记 + 状态自动回退**，绝不物理删除、绝不改写历史行的业务字段。

1. **只允许撤销该表最后一个未撤销行**：`revert(id)` 先检查 `id` 是否为 `WHERE revoked=0 ORDER BY seq DESC LIMIT 1`（θ 表与堡垒档位表）或 `ORDER BY date DESC, id DESC LIMIT 1`（adapt_log）。若不是最后一条 → **抛错拒绝**，不做级联、不产生分叉历史。理由：撤销中间某条会让"当前状态"与后续已生效的变更互相矛盾；产品上"撤销"对应的是刚刚那一次改动。
2. **两类表的具体动作**：
   - `revert(adapt_log.id)`：① 目标行 `revoked = 1`；② 读它的 `target_table` / `target_id` / `state_before`；③ 把目标行也 `revoked = 1`；④ 当前档位按 `fortress_level_log WHERE revoked=0 ORDER BY seq DESC LIMIT 1` 自动回退——由于被撤的是最后一条，回退结果必然等于 `state_before`，无需另写"反向变更行"，也不覆盖任何历史。
   - `revert(risk_theta_version.id)`：① 目标行 `revoked = 1`；② 当前 θ 按 `risk_theta_version WHERE revoked=0 ORDER BY seq DESC LIMIT 1` 自动回退，结果等于 `state_before`；③ 同事务写一条 `adapt_log`（`action = theta_revert`、`revoked = 0`、`state_before/state_after` 记录回退前后）。
3. **排序唯一性**：θ 与 fortress 的当前值一律按 `seq DESC` 取，`effective_from / changed_at` 只用于展示与历史窗口。**同事务写两条 θ 也有各自独立的 `seq`**，不存在并列。
4. **原子性**：上述 ①②③④ 全部在**同一 `transaction(fn)`** 内完成，任一步失败整体回滚——禁止出现"log 标了 revoked 但目标行没回退"的半截状态。
5. **可重入**：对已 `revoked=1` 的行再次 `revert` → 抛错（不静默成功）。撤销后立刻发生的新变更会生成新的最大 `seq` 行，不影响历史撤销记录。
6. **验收**：撤销演练（第 13 节）必须验证"撤销后 `SELECT ... ORDER BY seq DESC` 的当前值 === 被撤行的 `state_before`"，而不是只看 `revoked` 标志位。

**v5.2 补全两个必需方法，v5.3 把事务改为异步签名（v5.1 只有六个方法，不足以落地）：**

```js
await PQData.transaction(async fn)             // fn: async () => any；五端统一 await
await PQData.migrate(from_version, to_version) // 逐级迁移，返回最终版本
await PQData.deviceIdleEvidence()             // → { detectable, offline_ratio }；判定 U7<24h（常量）；五端预期见 5.3
```

**`async transaction(fn)` — 原子写入（v5.3 改异步签名）**

- 语义：fn 内所有 `await PQData.table()` 读写共享**一次原子提交**。任一步抛错 → 全部回滚；正常返回 → 一次性提交；返回 fn 的返回值。
- **为什么改（v5.3）**：v5.2 的"同步签名 + 异步内部"是埋雷设计——fn 内若读了某表最新值再据此写另一表，这个"读"必须是事务内真实读，同步桩做不到；误调异步工具函数不会产生错误，只会静默写错。更隐蔽的是 IndexedDB 在 `await` 期间若没有 pending request，`IDBTransaction` 会**自动提交**，后续写入直接落不进事务。改为公开异步签名，五端统一 `await`，不再做"看起来同步"的 facade。
- 硬约束：
  - **运行时检测不可靠，明确不实现（v5.4）**：JS 无法可靠拦截全局 `Promise` 构造，也无法判定一个 Promise 是否"PQData 来源"；`process._getActiveHandles()` 仅 Node 可用且不能归因，给 `setTimeout/fetch` 打补丁脆弱且侵入。因此不写"运行时检测"这类假保护，改用 **lint 规则 + code review + 下列禁止事项清单**。
  - **fn 内禁止事项（清单，code review 逐项过）**：
    1. 禁止任何网络调用（`fetch` / `XMLHttpRequest` / axios 等）；
    2. 禁止 `setTimeout` / `setInterval` / `requestAnimationFrame`；
    3. 禁止裸 `new Promise` 及混入非 PQData 来源的 `Promise.all/race`；
    4. 禁止未 `await` 的 Promise 表达式（`console.log(Promise)` 也算）；
    5. 禁止文件 I/O、原生 SQLite / IndexedDB 调用——必须走 `PQData`；
    6. 禁止嵌套 `transaction(fn)`；
    7. 禁止在 fn 内定义或调用 async 工具函数（含 async IIFE）；
    8. 只允许 `await PQData.*` 与纯同步计算。
  - **lint 规则**：CI 启用 `no-restricted-globals`（fetch / XMLHttpRequest / setTimeout / setInterval）、`no-restricted-syntax`（裸 `new Promise`、嵌套 transaction）、`no-floating-promises`（或等价规则）；规则只作用于 `transaction(fn)` 的回调体，不约束其他代码。
  - **读必须是事务内真实读**：先读 A 再基于 A 写 B 的场景，A 必须读到事务内一致视图的值。禁止"先收集操作、事务内重放"的实现——那样 fn 里的读拿不到真实值，等于把 v5.2 的坑换个地方埋。
  - IndexedDB 适配层必须**保活**：fn 执行期间维持 pending request（或等价机制），保证跨多次 `await` 后事务仍 active，不得假设事务会自然保持打开。
  - 禁嵌套事务（嵌套直接抛错）。
  - Tauri/SQLite 底层虽同步，对外也返回 Promise（`Promise.resolve` 包装），调用点一律 `await`，签名五端一致。
  - **Tauri 端事务落法（v5.7 重写，v5.6 的"BEGIN/COMMIT 包裹 fn 同步执行"是错的）**：`fn` 是 **JS 回调，运行在 JS 侧、经 IPC 调用 Rust**，Rust 侧看不到 fn 的执行流；且 `rusqlite::Transaction<'conn>` 借用 `Connection`，`Connection` 不是 `Sync`，不能跨 `.await` 持有。因此采用**方案 C（长连接 + IPC 往返期间事务保持打开）**，是唯一同时满足"真读后写"与"原子提交"的路：
    - **连接**：`Arc<Mutex<Connection>>` 存 Tauri `State`。**`MutexGuard` 只在执行单条同步 SQL 期间持有，绝不跨 IPC 等待、绝不跨 `.await`**；跨 await 持有会让别的命令拿不到连接，且在 async 里跨 await 持 guard 有编译/运行风险。
    - **开事务**：调用 `pq_tx_begin() → txId` 时不创建 `Transaction<'conn>` 对象（借用跨不过 IPC），而是在连接上执行显式 `BEGIN IMMEDIATE`，并在 `State` 里登记 `{ txId, owner, openedAt, lastActiveAt }`。此后 `fn` 内每次 `await PQData.table().get/...` 都带 `txId` 经 IPC 进入 Rust，在**同一连接、同一已打开事务**上执行真实读写——读能读到本事务前面的写（真读后写），满足 v5.3 的硬约束，不需"先收集后重放"。
    - **提交/回滚**：`pq_tx_commit(txId)` → `COMMIT`；`pq_tx_rollback(txId)` 或 fn 抛错 → `ROLLBACK`。提交/回滚后清除事务槽。
    - **并发与兜底**：**单全局事务槽**，第二个 `pq_tx_begin` 直接抛错（嵌套事务禁止）。`State` 内巡检线程对 `lastActiveAt` 超过 **30 秒**的事务强制 `ROLLBACK` 并报错（防 JS 侧崩溃/忘提交把连接锁死）；应用退出、窗口关闭、IPC 断连同样回滚。
    - **不使用方案 A**（"只支持批量写、禁读后写"）：那等于给 Tauri 开例外、破坏五端同语义，且 θ 更新虽是纯写，但撤销演练的"读当前状态再写回退"需要真读；**不使用方案 B**（把 fn 搬进 Rust）：fn 是 JS，不可能。
    - **验收**：Tauri 端专门跑"事务内先读 A 再据此写 B，跨多次 IPC 往返后仍一致"与"JS 侧故意不 commit，30 秒后自动 ROLLBACK 且连接可复用"两个用例。
- 必需场景：模块④ 每次 θ 更新必须在**同一事务内**写 `risk_theta_version` 新行 **+** `adapt_log` 一条。中途崩溃不得留下"权重变了但没留痕"或"有留痕但权重没变"的半截状态。
- 五端落法（v5.7 修正 Tauri 措辞）：Tauri 用上文的 `BEGIN IMMEDIATE` + 带 `txId` 的长连接方案 C（**不是**"包裹 fn 的同步执行"）；Electron JSON 端在**内存副本**上执行 fn（读真实读副本，写落到副本），完成后写临时文件 → fsync → rename 原子替换，参与事务的表须同处 `userData/data.json`（拆到独立文件的大表不参与跨表事务）；Web/PWA 与 Android 用单个带保活的 `IDBTransaction` 覆盖所有 object store；官网不落本地算法数据。

**`migrate(from_version, to_version)` — 版本迁移**

- 语义：把存储从 `from_version` 升到 `to_version`，**逐级执行** `from → from+1 → … → to`；入口允许传任意 `to_version`，内部仍逐级调用，禁止"只写终点态"的跳级实现。
- **版本权威（v5.7 写死）：全库统一版本，禁止表级独立版本。** 存各端元数据区（JSON 的 `_meta.schema_version`、SQLite 的 `PRAGMA user_version`、IndexedDB 的 meta store）。**任何业务读写前**先执行 `migrate(current, TARGET_VERSION)`；TARGET 随应用版本发布。
  - 为什么不用"每张表各一个版本"：那会留下"表 A v3、表 B v2"的不一致中间态，而 θ 更新、`revert` 都跨表，半迁移状态下无法保证原子性。全库一个版本号，迁移过程中对外不可见（同一事务提交）。
  - **`schema_version` 表只作审计**（记每级 from/to/applied_at/snapshot_id），**不作版本判定依据**；判定只读元数据区的单一数字。禁止从审计表推断当前版本。
  - Electron 多文件（`data.json` + `events.json`）共用同一个 `_meta.schema_version`；不允许各文件各存版本。
  - SQLite 的 `PRAGMA user_version` 设置必须与 DDL 在**同一事务**内完成；DDL 成功但版本号没升（或反之）视为迁移失败，回滚并拒绝启动。
- 每一级迁移：先写快照备份 → 纯数据变换 → 校验行数与主键唯一 → 提交新 `schema_version`；每一级自身必须原子（能入事务的走 `await transaction(fn)`，IndexedDB 的结构变更走 `onupgradeneeded` 版本事务）。任一级失败 → 回滚到该级开始前、保留备份、启动流程**拒绝继续并明确报错**，不得静默降级或清空数据。
- 迁移函数必须**幂等且版本化**：重复执行同一级不得产生重复行（按主键 upsert 或先清目标再写）；历次迁移代码随版本留存，不得只保留最新版。
- 安全红线：名单归属、L1–L4 授权状态、`risk_theta_version` 与 `adapt_log` 的历史行必须原样保留，迁移不得借机清除或重置（呼应 0.5、7.5）。

**接口验收口径**：五端各自跑同一组用例——① 事务中途抛错后两表均无写入；② 杀进程/断电模拟后无半截状态；③ 从 `v1` 逐级升到 `v3` 且重复执行一次不丢行不重复；④ 迁移失败时保留备份且拒绝启动；⑤ **事务内先读 A 再据此写 B**，跨多次 `await` 后 B 与 A 仍一致（IndexedDB 需专门验证事务未提前提交）；⑥ 在 fn 内写入 `fetch`/`setTimeout` 的样例时 **lint 必须报错且被 CI 拦截**（不依赖运行时检测），code review 按上述八条禁止清单逐项确认。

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
- [ ] `user_load_risk` 的 a/b/c 固定为 1/3，代码中无在线校准路径；三因子统一引用 `D7/E7/E_prev`，分母为 0 分支按 5.3 写死，五端一致；`recent_postpone_rate` 明确按结算事件计、衡量**频次密度**，不得按任务去重偷换口径
- [ ] **冷启动场景单独验证过**阈值 0.25 / 0.55 / 0.75 的有效性（前窗无数据时 `activity_drop` 恒为 0，实际只有两因子主导），不以全量回测代替
- [ ] 静默期豁免已落地：用户声明 / 可靠设备离线证据 → `activity_drop = 0` 并写 `adapt_log`；不可检测端只走用户声明；**静默期内负荷档冻结（不升不降、实时信号暂停）**，有端到端用例
- [ ] 设备离线判定阈值为常量 `U7 < 24h`（不随版本调、不按端配置）；五端 `detectable` 与 5.3 表格一致，**Web/PWA 固定 `false` 且无任何相关权限申请**，Android 默认 `false`
- [ ] 静默期退出过渡按**窗口状态**退出：仅当 `now−14d ≥ E`（前窗与静默期不相交）才恢复；`E7/E_prev` 剔除静默期时段，重叠期间 `activity_drop` 不判 1；**无"满 N 天强制恢复"硬截止**，重入静默期会重置；`silent_transition` 与剔除区间写入 `user_load_risk_history`
- [ ] Electron 开机流水容忍未闭合记录：5 分钟心跳；强杀 / 断电后 `shutdown_at = last_heartbeat_at`（心跳缺失回退 `boot_at`），U7 不含断电间隔；suspend 区间不计入 U7；截断写 `adapt_log`
- [ ] `PQData` 提供六个基础方法（`append/get/range/latest/count/revert`，签名与 12.2 表格一致）+ `async transaction(fn)` / `migrate(from,to)` / `deviceIdleEvidence()`，五端统一 `await`；`timeField` 走白名单校验、SQL 参数化；`latest` 不依赖 `MAX(id)`；`D7/E7/E_prev` 走带窗 `count` 而非全表 count
- [ ] `revert(id)` 语义按 12.2 落地：只撤最后一个未撤销行（否则抛错）、标记 `revoked=1` 后当前状态按 `seq DESC` 自动回退到 `state_before`、θ 撤销同事务写 `adapt_log`、重复撤销抛错；验收断言"当前值 === state_before"而非只看标志位
- [ ] 事务内"先读后写"一致；θ 更新与 `adapt_log` 同事务；从旧版本逐级迁移不丢行不重复，失败时保留备份并拒绝启动；**误用外部异步靠 lint + 八条禁止清单拦截，不依赖运行时检测**
- [ ] Tauri 事务用方案 C（`BEGIN IMMEDIATE` + 带 `txId` 长连接、`Arc<Mutex<Connection>>` 锁不跨 await、单事务槽、30 秒空闲自动 ROLLBACK、断连/退出回滚）；两个专门用例（跨 IPC 真读后写、超时自动回滚且连接可复用）通过；代码中无"Transaction 跨 await"或"先收集后重放"
- [ ] 迁移版本为**全库统一**（JSON `_meta.schema_version` / SQLite `PRAGMA user_version` / IDB meta store），无表级版本；`schema_version` 表只审计不判版本；DDL 与版本号同事务；Electron 多文件共用同一版本号
- [ ] 第 8 步负荷档上线前，五端各完成一次端到端撤销演练：降档 → 用户点撤销 → 档位回到降档前 → `adapt_log` 标记 `revoked`；**未通过的端必须修至通过，或以书面记录已知缺陷 + 影响范围 + 开发者签字确认后方可上线，并列入下一版本必修复列表**
- [ ] **负荷四档不触碰 L1–L4 与三名单；L4 硬锁代码路径不读取任何负荷档参数**
- [ ] 濒危档不关闭堡垒，只降任务编排与仪式参数
- [ ] 冷启动兜底规则确定性、可枚举
- [ ] 全文无 emoji
- [ ] 状态词表为描述性标签，不构成预设类别
- [ ] 全文只有阿刺一个角色

---

## 附：落地顺序建议（非验收项）

1. `PQData` 存储适配层（五端，含 `transaction` / `migrate`）— 一切的基础
2. 模块② 习惯向量 + 冷启动规则兜底 — 先让新用户路径稳定
3. 模块① 状态分类 + `state_cluster_history` — ID 稳定优先
4. 数据表与留痕（`adapt_log` / `risk_theta_version`）— 可撤能力要在功能前
5. 模块③ KNN + 军团匹配（只匹配，倒数加权）
6. 模块④ θ（含三条隔离断言）+ 模块⑤ 复习
7. **A\***（6.4 反例单测先写）— 只做规划器，不夹带负荷档
8. **负荷档** — 只依赖 `user_load_risk`，可先上。**上线前置条件（v5.3 加验收口径）**：第 4 步的 `adapt_log` 撤销能力已可用，且上线前必须完成一次端到端演练——**降档 → 用户点撤销 → 档位回到降档前 → `adapt_log` 对应条目标记 `revoked`**；演练须在五端各跑一次，任一端未通过则第 8 步不得上线。"写着可撤销但撤不动"视为阻塞缺陷。**未通过的端必须修至通过；若确需带病上线，须书面记录已知缺陷、影响范围与开发者签字确认，并列入下一版本必修复列表**——"不得上线"不接受口头 TODO。
9. **堡垒仪式参数联动** — 依赖第 8 步的负荷档；档位稳定后才接仪式参数，只调仪式参数，安全红线不变
10. 文案层（阿刺单角色、去 emoji）贯穿每步

**依赖链**：`4 → 8 → 9` 严格串行；7 与 8 之间无数据依赖（A\* 用默认档位即可先跑），但为控制变更面仍按 7→8→9 顺序上。v5.2 把原第 7 步一拆为三，禁止再合并发布。
