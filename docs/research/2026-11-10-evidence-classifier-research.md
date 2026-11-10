# 非证据段落识别：从正则改为版面信号 + 轻量分类器（调研简报）

> 日期：2026-11-10
> 状态：调研完成，待讨论（DISCUSS）；金标集 gold-1（780 段）已标完：用户人工 205 条，其余由 Haiku 盲标（与用户一致率 98%），结果见 §7
> 调研类型：方向型（Directional）
> 标注工具：`scripts/label-evidence.ts`（`78b9bdfd`），样本与标注在 `${DATA_DIR}/labels/evidence-gold-1.*`

## 1. 问题

起点：一篇 Wiley 论文（`10.1002/smll.202204044`，09-27 本地 PDF OCR 入库）的作者单位块、`[⁺]Present address` 脚注、`Supporting Information is available …` 三段都进了检索。用今天的代码重提取并过 `isSubstantiveTextBody`，三段照样会被切出来、也能被检索到：作者单位块只因作者名后多了 `[⁺]` 标记，就没被 11-07 加的 `isAuthorAffiliationBlock` 认出来。

`src/Lib/ChunkFilter.ts` 已改了 32 次，11-07 到 11-09 三天里有 7 次，大部分是在补参考文献的变体。教训 #70 说的就是这种情况：在有歧义的信号上加规则，只是在两类误差之间交换。用户 11-10 的判断是：

> “我们这样一直打游击也不是个事……启发式是修不完的”

## 2. 实测

### 2.1 漏网的规模（Claude 逐条判读，非人工）

对象是能通过运行时过滤（`hasView && isSubstantiveTextBody`）的文本段，共 112,704 段，分四层抽样：

| 分层 | 能通过过滤的段落 | 抽样 | 非证据 | 占比 |
| --- | --- | --- | --- | --- |
| PDF 第 1 页 | 4,743 | 80 | 45 | 56% |
| PDF 每篇最后 5 段 | 2,088 | 60 | 52 | 87% |
| PDF 其余段落 | 48,714 | 60 | 16 | 27% |
| HTML / JATS | 57,159 | 60 | 2 | 3% |

- 每层样本只有 60–80 段，95% 置信区间约 ±10–15 个百分点；判读人是 Claude，不是用户。量级可信，具体数字等 gold-1 人工标注后替换。
- 第 1 页漏掉的主要是作者名单、单位、通讯作者、版权、"To cite / Citation"、期刊页眉。
- 末尾段和其余段落漏掉的主要是参考文献残段（从条目中间切开的那种），另有行号、下载水印、致谢、COI。
- 之前按特定字样查到的"约 150 段"严重低估了实际规模。

### 2.2 版面模型其实已经认出来了

把 2.1 里判为非证据的样本逐条送回 PPV3，看原始标签：

| 分层 | 非证据 | `reference` / `reference_content` | `aside_text` | `footnote` / `vision_footnote` / `footer` | `text` | 其他 |
| --- | --- | --- | --- | --- | --- | --- |
| PDF 第 1 页 | 45 | 0 | 1 | 13 | 29 | 2 |
| PDF 末尾 | 52 | 30 | 4 | 4 | 10 | 4 |
| PDF 其余段落 | 16 | 7 | 3 | 2 | 4 | 0 |

根因在 [LocalExtractor.ts](../../src/Providers/OCR/LocalExtractor.ts) 的 `PPV3_TO_LAYOUT_LABEL`：

- `reference_content` 映射成 `Text`，`aside_text` 也映射成 `Text`。
- `reference` 映射成 `Reference`，但下游没有任何代码读这个标签。
- 这张映射表是 05-07 换原生 addon 时（`88a8cbb3`）写的。四月本地用的 DocLayout-YOLO 没有参考文献类，参考文献只能靠文字规则过滤（`docs/plans/2026-04-18-chunk-quality-redesign.md`）。换成 PPV3 后有了这个类，映射时沿用了旧前提，这就是第一原则 #20 说的前提漂移。此后参考文献正则的那串补丁（#14 说的连锁修补）追的就是这个被丢掉的信号。

在线 OCR（PaddleOCR、GLM-OCR、MinerU）已经按 `reference_content` 的前缀片段过滤参考文献（`OcrMetadataAnnotator.ts`），所以这个缺口只出现在本地 PDF 路径上。

### 2.3 用版面标签判非证据，准不准

在 18 篇本地 PDF（前 14 页）上收集 PPV3 的检测框，抽样逐条看：

| 标签 | 检测框 | 抽看 | 是非证据 |
| --- | --- | --- | --- |
| `reference` / `reference_content` | 692 | 50 | 50 |
| `aside_text` | 66 | 33 | 33（全是 "Downloaded from …" 水印） |
| 第 1 页 `footnote` | 87 | 32 | 32（通讯作者、单位、ORCID、SI 声明、收稿日期、更正说明） |
| 其他页 `footnote` | 54 | 全看 | 多数是表注（"a Determined by …"、"P-value < 0.05 …"），这些是证据 |

- 由三分之一法则，零误判时，参考文献类误判率的 95% 上界约 6%，`aside_text` 约 9%。
- 这 18 篇里同一课题组（Komatsu 组）的论文占比高，出版社偏 Wiley、ACS、Elsevier，所以精度要在 gold-1 上重测。
- 其他页的脚注要继续受保护（现在 `removeWatermarks` 就是这么做的），只能对第 1 页放开。

### 2.4 剩下的才需要模型

被 PPV3 标成 `text` 的非证据有：作者名单（含上标、†、*、数字标记）、单位与地址、通讯作者、"Citation / To cite / How to cite"、版权与许可、期刊页眉、收稿历史、SI 声明、COI、致谢、作者简介、投稿须知、标成 text 的参考文献。这些类别各有很明显的用词，但单靠正则做不到全覆盖，这正是分类器该接的部分。

## 3. 外部调研

### 3.1 现成工具（D1）

- **版面检测模型都没有 author / affiliation 类。** DocLayNet（11 类）、Docling Heron（17 类）、PP-DocLayout 全系、DocLayout-YOLO、MinerU2.5、Surya 都没有。DocLayNet 的论文说明了原因：这两类往往只能靠文字区分，所以故意不设。（High）
- **GROBID 的标签最全**：segmentation 模型分 front、headnote、footnote、listBibl、annex（含 acknowledgment、funding、availability），header 模型分作者、单位、邮箱、版权。在 PMC 上作者 F1 为 92.9。但它跑在 Java 上，深度模型还要 Python，不在我们的运行时约束里，最多当标注老师。（High）
- **I-VILA（GROTOAP2 微调的 LayoutLM，约 113M 参数，22 类）**：PMC 域内 F1 在 91–99，可以导出 ONNX。但只适用于 PDF，权重没有声明许可证，跨学科泛化差（S2-VL 上作者 F1 约 70）。（Medium）
- **GROTOAP2 数据集**（CC-BY，13,210 篇 PMC，22 类区块标签，人工核查准确率 93%）：标签体系和我们的分类几乎一一对应，可以拿来做预训练语料。（Medium）
- **没有找到专门的"科学论文非证据段落"文本分类器。** Unstructured 的地址 / 邮箱识别也是正则，和我们现在是同一条路。（Medium-High）

来源：https://arxiv.org/html/2206.01062 ，https://grobid.readthedocs.io/en/latest/training/segmentation/ ，https://grobid.readthedocs.io/en/latest/benchmarks/Benchmarking-pmc/ ，https://ar5iv.labs.arxiv.org/html/2106.00676 ，https://huggingface.co/allenai/ivila-block-layoutlm-finetuned-grotoap2/raw/main/config.json ，https://dlib.org/dlib/november14/tkaczyk/11tkaczyk.html

### 3.2 模型类型（D2）

| 方案 | 准确度预期 | Node 里的成本 | 问题 |
| --- | --- | --- | --- |
| 已存向量（Qwen3-Embedding-8B）上的逻辑回归 | 强：MTEB 分类就是这个协议，Qwen3-8B 英文 90.4 | 每段不到 1 ms，但查询时要读回向量（每条 16 KB，现在特意不读） | 和嵌入模型绑定，用户换模型就要重训；文档侧向量没有加 instruction |
| 哈希字符 / 词 n-gram + 结构特征，线性模型，纯 TS | 在易 / 中等难度任务上与 Transformer 差 0–3 分；字符 n-gram 天然覆盖 `[⁺]`、`E-mail:` | 每段微秒级，没有新依赖 | 纯文本对脚注类弱（VILA 实测），必须加结构特征 |
| 小编码器（MiniLM / ModernBERT）导出 ONNX | 标注够多时域内最好 | 每段 10–20 ms，只能在入库时跑；需要 onnxruntime-node，或把模型塞进 docext | 打包和第二份 ORT 的冲突风险 |
| 零样本（NLI / 重排器 / LLM） | macro-F1 只有 0.5–0.72，远低于有监督 | 走 API，每次数百 ms | 做不了高精度过滤 |
| GBDT（结构 + 文本分数） | CERMINE 风格，各类 F1 约 94–97（但它用了 35 万个区块训练） | 微秒级，纯 TS 遍历树 | 要自己复现 base_score |

阈值用 Neyman-Pearson 法定：在留出的证据段上取分数的次序统计量。要保证"误删证据 ≤ α 的把握有 1−δ"，至少需要 log δ / log(1−α) 段证据，α = 1%、δ = 5% 时约 299 段。

来源：https://ar5iv.labs.arxiv.org/html/2210.07316 ，https://arxiv.org/html/2506.05176 ，https://ar5iv.labs.arxiv.org/html/1607.01759 ，https://aclanthology.org/2020.coling-main.481 ，https://ar5iv.labs.arxiv.org/html/1710.10201 ，https://arxiv.org/html/2406.08660 ，https://pmc.ncbi.nlm.nih.gov/articles/PMC5804623

### 3.3 标签与评测（D3）

- **少量干净标签胜过复杂的弱监督。** 每类超过 10 条干净样本时，直接在干净样本上训练多数情况更好；推荐的顺序是先在弱标签上训，再在干净标签上续训。我们的正则只算一个弱标签来源，Snorkel 式的标签模型帮不上什么。（High / Medium）
- **LLM 标签便宜，但对少数类不可靠。** GPT-4 在 27 个任务上，有 9 个的精确率或召回率低于 0.5。FinerWeb 用 GPT-4o-mini 标网页行的质量，人工与 LLM 的一致性只有 kappa 0.73。两个模型都错时，有 60% 的情况会错成同一个答案。所以 LLM 标签必须在人工集上量过误差才能用。（High）
- **评测要按论文 / 出版社切分**，防止同一篇论文或同一出版社模板的段落同时出现在训练和测试里。（Medium）
- **报告指标**：被判为非证据的段数 × 误判率的 Clopper-Pearson 95% 上界，即"最多丢了多少证据"；另外按子类别报精确率；召回率要把"正则抓得到的"和"正则抓不到的"分开报，以检验模型是不是只学会了复述正则。
- **项目惯用的 40 条人工抽检**只够用来核对 LLM 判官，不够给这个过滤器定性：40 条里 0 错，误判率上界仍有 7.2%。

来源：https://pmc.ncbi.nlm.nih.gov/articles/PMC7075849/ ，https://arxiv.org/html/2305.17442v3 ，https://ar5iv.labs.arxiv.org/html/2306.00176 ，https://arxiv.org/html/2501.07314 ，https://arxiv.org/html/2506.07962v1 ，https://ar5iv.labs.arxiv.org/html/2207.07048

### 3.4 管线集成（D4，读代码得出）

- **入库时（`ObjectProjection.generateViews`）**：手里有 `ContentRegion` 的完整结构：版面标签、页码、bbox、行与字体。但 `evidence_objects.raw_payload` 只存了 `{content, imagePath}`，版面标签在这一步丢了，违背第一原则 #13。
- **运行时（`EvidenceQuality.filterEvidenceCandidates` → `EvidenceViewPolicy`）**：只有正文、章节标题、题名、对象类型。`source_page` 与段序号在表里，查一下就能拿到；向量特意不读回。
- **推论**：纯文本特征的分类器可以放在 `ChunkFilter` 现在的位置，入库和运行时共用，对已入库的段落立即生效。结构特征只有新入库的段落才有，除非重提取；而重提取受 10-26 "存量不回填"决定约束。

## 4. 待讨论的方案（推荐，未定）

**第 0 层：先把已有的版面信号用起来（确定性规则，不需要模型）**

- PDF 本地路径上，`reference` / `reference_content`、`aside_text`、第 1 页的 `footnote` 判为非证据。
- 版面标签与页码写进 `raw_payload`，让运行时也能用。
- 精度要在 gold-1 上复核：重提取样本所在的页，对照人工标签。
- 只对新入库的论文生效。

**第 1 层：只针对剩下的段落训练分类器**

- 推荐纯 TS 线性模型：哈希字符 + 词 n-gram，加上结构特征（页码、在全文中的相对位置、版面标签、章节标题、来源类型）。入库和运行时共用同一个函数，不加新依赖。
- 嵌入向量上的逻辑回归分数只作为可选特征，不作为主力，因为它和嵌入模型绑定。
- 训练数据：gold-1 人工标签做干净集；跨公司两个 LLM 都同意的标签做规模；GROTOAP2 可选，作预训练。
- 输出是分数，不是硬闸门（教训 #81）。入库时保留这段，运行时按阈值过滤，阈值用 Neyman-Pearson 在留出的证据段上定，可以调。

**不推荐**

- GROBID、CERMINE：要 Java。
- I-VILA：只适用于 PDF、权重许可证不明、PMC 以外泛化差。可以留作 PDF 第 1 页的备选。
- 零样本重排器 / LLM：准确度与延迟都不够。
- 查询时跑小编码器：延迟不够。
- 以嵌入向量逻辑回归为主力：和嵌入模型绑定。

## 5. 金标集 gold-1

`scripts/label-evidence.ts` 冻结 780 段，覆盖 603 篇论文（种子 20261110，每篇论文每层最多 2 段，顺序打乱，页面上不显示分层）：

| 分层 | 段数 | 抽样池 |
| --- | --- | --- |
| PDF 第 1 页 | 160 | 4,743 |
| PDF 每篇最后 5 段 | 100 | 2,088 |
| PDF 其余段落 | 220 | 48,714 |
| HTML / JATS | 180 | 57,159 |
| 当前被过滤掉、≥ 60 字（量正则误删了多少） | 120 | 20,633 |

- 标签分"是 / 不是 / 部分 / 跳过"。"部分"记录正文中无效部分的字符区间。
- 标注追加写入 `evidence-gold-1.labels.jsonl`，同一段以最后一行为准。
- 局限：gold-1 是现状分布上的抽样，不是"分类器判为非证据的"那一批。分类器做出来后，要按 D3 的建议，在它判为非证据的段落里再抽约 300 段补标，才能给误删率定上界。

## 6. 剩余不确定性

- 2.1 的比例是 Claude 判读的，等人工标注后替换。
- 2.3 的版面标签精度样本偏向少数出版社。
- 在线 OCR 路径的漏网情况没有单独量。
- 当前过滤器误删证据的比例未知（gold-1 的 `filtered_out` 层会给出）。
- GROTOAP2 的区块切法和我们的段落切法能否对上，未验证。

## 7. gold-1 标注结果（11-10 下午）

**用户人工标注了 205 条**（是 130、不是 73、跳过 2）。之后按用户要求，10 个 Claude Haiku 代理在**看不到用户标签**的情况下，标注了全部 780 条。

- 机器标签单独写在 `evidence-gold-1.llm-haiku.jsonl`，字段里记着标注者，和人工标签分开存放。
- 代理在用户已标的 203 条上**一致率为 98%**（199 条一致）。5 层分别是：HTML 42/42、PDF 其余段落 67/67、第 1 页 31/31、末尾 25/28、被过滤段落 34/35。代理自报"低把握"的 11 条，也全部和用户一致。
- 4 条分歧都是"用户标是、代理标不是 / 部分"：作者贡献、作者简介、参考文献残段、正文后接 REFERENCES。用户审阅后决定"按代理的改"：4 条改正记录已追加进人工标签文件，原记录保留，每条注明采纳原因。
- 两条"部分"标签，代理只抄了无效部分的开头，区间被截短了，已手工修正为完整区间。
- **用户 11-10 定下两条边界规则**："单行论文标题、关键词行不算（证据），因为不是正文"。据此把机器标签里的 9 条标题（含 1 条 "Title:" 残段）和 4 条关键词行改为"不是"，并在记录里注明修订原因。用户已标的条目里没有与这条规则冲突的。

**合并后的估计**：用户标签优先，其余用机器标签；比例括号内是 Wilson 95% 置信区间。

| 分层 | 已标 | 不是证据（或部分） | 折合全库 |
| --- | --- | --- | --- |
| PDF 第 1 页 | 160 | 54%（46–61） | 约 2,500 段 |
| PDF 每篇最后 5 段 | 100 | 81%（72–87） | 约 1,700 段 |
| PDF 其余段落 | 220 | 22%（17–28） | 约 10,600 段 |
| HTML / JATS | 180 | 4%（2–9） | 约 2,500 段 |
| **能进检索的段落合计（按层加权）** | — | **约 15%** | **约 17,000 段 / 112,704** |
| 被现有规则过滤掉的段落（≥ 60 字） | 120 | **24% 其实是证据**（17–33） | 约 5,000 段被误删 |

**结论**：现有正则两头都在出错。

- 放进来的非证据约 15%，大头在 PDF 的"其余段落"，主要是参考文献残段。
- 误删的真证据有三类：单独成段的表题（11-07 加的规则会删；用户判表题算证据）、被切断的半句正文或小标题（被"短且没有句末标点 → 当成标题"的规则删掉）、几条完整的结果句（原因待查）。
- 2.1 节里 Claude 的估计值（第 1 页 56%、末尾 87%、其余 27%、HTML 3%）与这次结果方向一致；数字以本节为准。

## 8. 讨论记录

（待 DISCUSS 阶段填写）
