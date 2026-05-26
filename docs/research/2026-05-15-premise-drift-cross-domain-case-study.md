# 前提漂移跨领域案例研究：从 NGINX CVE 到航空事故

> 日期：2026-05-15
> 状态：讨论沉淀
> 关联：CLAUDE.md 第一原则 #20（前提漂移检测）

## 1. 起因

从 CVE-2026-42945（NGINX 18 年堆溢出 → RCE）的技术分析出发，结合 Akari 自主 agent 数据丢失事故、航空/铁路安全案例，归纳出第一原则 #20 的跨领域普适性和理论根基。

## 2. 案例矩阵

四个案例 + 四个航空案例覆盖了前提漂移的**所有已知维度**：

### 2.1 软件/系统案例

| 案例 | 漂移维度 | 潜伏期 | 独立正确的组件数 | 修复复杂度 |
|------|---------|--------|----------------|-----------|
| CVE-2025-0927（Linux kernel） | 跨时间（同一代码库） | 9 年（3 个 commit） | 3 | 回退前提（恢复 src≠dst） |
| Shai-Hulud（npm 供应链蠕虫） | 跨组织（4 个产品） | 同时存在 | 4 | 最小权限配置（无等价 grep） |
| **CVE-2026-42945（NGINX）** | **跨执行阶段**（同一请求内） | **18 年** | 4 | 一行：`le.is_args = e.is_args` |
| **Akari .akari 数据丢失** | **跨抽象层**（git + fs + agent） | **13 分钟** | 4 | 一行：`.gitignore` 加 `/.akari` |

### 2.2 航空案例

| 案例 | 漂移维度 | 独立正确的组件 | 接口修复 |
|------|---------|--------------|---------|
| **特内里费（1977，583 人）** | 通信语义歧义 | 炸弹转降 / 大雾 / 权威梯度 / 无线电遮盖 / "at takeoff" 歧义 | takeoff 仅用于放飞许可；CRM；地面雷达 |
| **法航 447（2009，228 人）** | 系统反馈与认知模型冲突 | 皮托管结冰 / 自动驾驶断开 / 副驾拉杆本能 / 失速警报在极低速停止 / 机长轮休 | 失速警报逻辑重设计 |
| **乌伯林根（2002，71 人）** | **跨文化**前提漂移 | TCAS 配对协调（一升一降）/ 空管指令下降 / 俄航训练"空管优先" / DHL 训练"TCAS 优先" | ICAO 强制 TCAS RA 绝对优先于空管 |
| **737 MAX（2018-19，346 人）** | **商业压力扭曲工程决策** | 发动机前移 / MCAS 补偿 / 单 AoA 传感器 / 飞行员不知 MCAS 存在 / MCAS 可覆盖操纵 | 全球停飞 20 月 + FAA 收回委托认证 |

## 3. CVE-2026-42945 技术分析

### 3.1 根因：四个独立正确的机制

| # | 机制 | 行为 | 设计意图 |
|---|------|------|---------|
| 1 | 两遍 script engine | 先算长度再分配，避免浪费 | 标准内存优化 |
| 2 | `is_args` 标志 | rewrite 含 `?` 时在主引擎上永久置 1 | 标记进入 query string 区域 |
| 3 | Length pass 用零化 sub-engine `le` | `ngx_memzero(&le, sizeof(...))` 隔离长度计算 | 不污染主引擎状态 |
| 4 | `ngx_escape_uri(NGX_ESCAPE_ARGS)` | `is_args=1` 时特殊字节扩展为 3 字节（`%XX`） | 正确的 URL 编码 |

**触发配置：**

```nginx
location ~ ^/api/(.*)$ {
    rewrite ^/api/(.*)$ /internal?migrated=true;   # ? 设置 is_args=1
    set $original_endpoint $1;                       # 触发 complex_value_code
}
```

### 3.2 溢出路径

```
攻击者发送: GET /api/+++...+++ (100 个 + 号)

rewrite 执行 → ngx_http_script_start_args_code → e->is_args = 1

set $original_endpoint $1 → ngx_http_script_complex_value_code:

  Length pass (sub-engine le):
    ngx_memzero(&le, ...) → le.is_args = 0
    ngx_http_script_copy_capture_len_code:
      if (e->is_args && request->plus_in_uri)  // 0 && 1 = false
      → else 分支：return raw_length = 100
    分配 buffer: ngx_palloc(pool, 100)

  Copy pass (main engine e):
    e->is_args = 1 (rewrite 设置的，未重置)
    ngx_http_script_copy_capture_code:
      if (e->is_args && request->plus_in_uri)  // 1 && 1 = true
      → escape 分支：ngx_escape_uri(pos, data, len, NGX_ESCAPE_ARGS)
      每个 + (0x2B) → %2B (3 bytes)
    写入 300 bytes → 100 bytes buffer → overflow 200 bytes
```

**溢出大小线性可控**：`overflow = 2 × N`（N = escapable 字符数）。

### 3.3 利用链：两通道互补

核心困难：URI overflow 的字节经过 `ngx_escape_uri` 处理，不能含 `\x00`，无法直接伪造指针。

**解法：POST body（任意字节）种 payload，URI overflow 改指针（URI-safe 字节）。**

1. **喷射**：多条连接发送 POST body，内容是伪造的 `ngx_pool_cleanup_s` 结构体（含 `system()` 地址 + 命令字符串）。POST body 不经解析/转义，直接 `read()` 到堆上。

2. **布局**：利用 NGINX pool allocator（bump pointer，顺序分配）+ fork 架构（地址空间确定性），攻击者控制连接顺序使 overflow buffer 与 victim pool header 相邻。

3. **覆写**：overflow 覆写 victim pool 的 `cleanup` 指针低位字节。攻击者调整喷射量，直到 fake 结构落在低位字节全为 URI-safe 的地址（概率 ~14%，fork 架构允许无限重试）。

4. **触发**：关闭 victim 连接 → `ngx_destroy_pool` → 遍历 `cleanup` 链表 → `c->handler(c->data)` → `system("/bin/sh")`。

**关键洞察**：堆上没有类型标签。C 语言的 `cleanup` 指针只是一个 8 字节整数，CPU 不检查"这块内存当初是被谁、以什么名义分配的"。POST body 的字节和合法 cleanup 结构的字节在内存里没有任何区别。这不是代码注入（在堆上执行数据），而是**控制流劫持**（把已有的间接调用机制导向已有的 `system()` 函数）。DEP/NX 无法防御。

### 3.4 同构关系：NGINX CVE vs Akari 事故

```
CVE-2026-42945:
  隔离机制: sub-engine le 与 main engine e
  跨边界桥接: $1 capture group 在两个 engine 间共享
  状态不一致: le.is_args=0 vs e.is_args=1
  后果: 堆溢出 → RCE

Akari .akari 数据丢失:
  隔离机制: git worktree 与 main repo
  跨边界桥接: symlink 在两个工作目录间共享
  状态不一致: symlink 目标路径 = checkout 目标路径（自引用）
  后果: 目录被文件覆写 → 数据全毁
```

Akari 案例的独特之处：**agent 既是"攻击者"也是"受害者"**。每一步（创建 symlink → git add → merge）都是 Akari 自主做的合理决策。自主 agent 在每步都做了合理决策的情况下，仍然可以通过机制组合摧毁自己的状态。

## 4. 航空/铁路安全的方法论

### 4.1 乌伯林根与 NGINX CVE 的精确同构

```
TCAS 设计前提:    两架飞机都遵从 TCAS → 一升一降 → 分离
实际:            图-154 听空管(下降) + DHL 听 TCAS(下降) → 相撞

NGINX 设计前提:  length pass 和 copy pass 对 escape 的判断一致
实际:            le.is_args=0(不 escape) + e.is_args=1(escape) → 溢出
```

两者的核心：**两个执行者对同一个条件的判断不同，且没有机制检测这个分歧。**

### 4.2 指差確認：在单人内部造 Swiss Cheese

日本国铁发明（1900 年代初），研究显示单独使用降低错误率 85%。

```
纯目视确认（单通道）:
  眼睛看 → 大脑判断 → 执行
  一条链路，任何一环出错就失误

指差確認（三通道并行）:
  眼睛看信号 → 视觉确认
  手指向信号 → 运动确认（身体指向错误目标会感觉不对）
  口呼"信号，绿！" → 听觉确认（说出错误信息会自己听到）
  三条独立神经通路 → 大脑判断 → 执行
```

**本质：把隐式认知变成显式动作。** 和软件里的显式断言 / grep 全项目 / readback 确认是同一个原理——不可观测的假设不可纠正。

### 4.3 防御手段的层次

| 防御手段 | 在哪个接口 | 防什么 | 类比 |
|---------|-----------|--------|------|
| 指差確認 | 人**内部**（感官→判断） | 单人认知错误 | 代码内 assert |
| 复诵确认 | 人**之间**（发令→执行） | 双方理解不一致 | code review |
| TCAS 优先于空管 | 系统**之间**（自动化 vs 人工） | 指令来源冲突 | 接口契约 |
| grep 全项目 | 代码模块**之间** | 前提漂移 | — |

### 4.4 行业成熟度对比

| | 航空 | 软件 |
|---|---|---|
| 审计成本 | 制造商承担（法律要求） | 无人承担 |
| 不审计的后果 | 不能卖 | 照样卖 |
| 出事的代价 | 制造商（诉讼 + 停飞） | 用户（EULA 免责） |
| 方法论积累 | 70 年系统化（NTSB/CRM/Swiss Cheese/ASRS） | 补丁文化 |
| 737 MAX 的启示 | 当软件缺陷进入航空惩罚框架，后果 = 停飞 20 月 + 200 亿美元 + 刑事指控 |

**代价的不可逆性决定了行业对这个问题的认知深度。** 飞机掉下来没有 `git revert`。

## 5. 理论根基

### 5.1 "局部正确性不能组合出全局正确性"

这不是某个学科的定理，而是一个在多个学科被**独立发现**的跨领域原理：

| 学科 | 名称 | 表述 |
|------|------|------|
| 形式验证 / 并发理论 | Compositionality problem | 两个分别通过验证的并发进程组合后可以死锁 |
| 经济学 | Fallacy of composition（合成谬误） | 每个人省钱是理性的，所有人同时省钱经济崩溃（凯恩斯） |
| 博弈论 | Arrow 不可能定理 / 囚徒困境 | 每条规则/每个玩家局部最优，全局结果最差 |
| 安全工程 | Normal Accident Theory（Perrow 1984） | 复杂 + 紧耦合 = 事故是数学必然，不是概率低 |
| 复杂系统 | Emergence（涌现） | 系统层面性质无法从组件性质预测（同一现象的正面表述） |
| 分布式系统 | FLP 不可能定理 / CAP 定理 | 局部保证组合不出全局保证，必须在全局做取舍 |
| 哲学 | 亚里士多德 | "整体大于部分之和" |

### 5.2 不是"局部最优 vs 全局最优"

**用户洞察**：讨论中区分了两个容易混淆的概念——

| | 局部最优 vs 全局最优（优化理论） | 局部正确 vs 全局正确（本讨论） |
|---|---|---|
| 问题在哪 | 搜索过程被困在局部山丘 | 组合本身产生涌现行为 |
| 组件状态 | 每个组件**可以更好** | 每个组件**已经证明正确** |
| 解法 | 更好的搜索（退火、随机重启） | **不存在通用解法**——组合空间指数增长 |

NGINX CVE 中 `memzero` 不需要"优化"——它就是正确的做法。问题不在任何组件，在组合。

### 5.3 根本原因：组合爆炸

N 个组件，每个 k 种状态，组合空间 k^N。每个组件的设计者验证了 k 种，无人验证 k^N 种。`grep 全项目` 的价值：用线性成本扫描，在指数级组合空间里找到受影响的子集。不能穷举所有组合，但可以沿着被改动的前提追溯依赖链。

## 6. CiteMine 的起源

CiteMine（本项目）于 2026-03-06 启动，最初目的是为 Akari（自主研究 agent）提供更好的文献检索工具。2026-03-08（两天后），Akari 因 git worktree + symlink + merge 组合导致 `.akari` 数据全毁。Akari 的数据丢失事故报告成为 CLAUDE.md 第一原则 #20 的早期案例之一，间接塑造了 CiteMine 整个项目的工程纪律。给 Akari 造的工具活下来了，Akari 自己没活下来。

## 7. 信息来源

**CVE / 安全：**
- CVE-2026-42945 技术写入：https://depthfirst.com/research/nginx-rift-achieving-nginx-rce-via-an-18-year-old-vulnerability
- CVE-2026-42945 PoC：https://github.com/depthfirstdisclosures/nginx-rift
- F5 安全公告：https://my.f5.com/manage/s/article/K000160932
- CVE-2025-0927（CLAUDE.md #20 已记录）
- Shai-Hulud npm 供应链蠕虫（CLAUDE.md #20 已记录）

**航空安全：**
- 特内里费空难（1977）：ICAO 通话用语改革（takeoff/departure 区分）
- 法航 447（2009）：BEA 最终调查报告
- 乌伯林根空难（2002）：BFU 调查报告，ICAO TCAS RA 绝对优先规则
- 波音 737 MAX（2018-2019）：FAA ODA 委托认证改革

**铁路安全：**
- 指差確認（指差呼称）：日本国铁 1900 年代初发明，研究显示降低错误率 85%

**理论：**
- Charles Perrow, *Normal Accidents: Living with High-Risk Technologies* (1984)
- Nancy Leveson, STAMP/STPA 安全模型
- James Reason, Swiss Cheese Model (1990)
- Arrow's Impossibility Theorem (1951)
- 亚里士多德, *Metaphysica* — "整体大于部分之和"

**项目内部：**
- Akari 数据丢失事故报告：`docs/research/incident-report-akari-data-loss.md`
- Akari 设计文档：`docs/research/design.md`
- CLAUDE.md 第一原则 #20
