# CiteMine MCP 黑盒真实文献验收（2026-10-21）

结论：本次路径成功，首次 search_online 返回 12 篇候选，直接比较随机试验 SURMOUNT-5 排名第 1；验证当前库中已有全文，随后检索、读取到方法和结果正文。未读 CiteMine 源码，未切换库、删除数据、修改设置或运行 DR。

## 首次搜索
- 同一次 search_online 传 3 个同主题改写查询，minYear=2020、excludeRetracted=true、maxResults=12，sources 省略（使用默认启用来源）。
- 查询：
  1. semaglutide tirzepatide head-to-head randomized trial obesity adults without diabetes
  2. tirzepatide versus semaglutide weight reduction non-diabetic obese adults randomized trial
  3. SURMOUNT-5 tirzepatide semaglutide obesity without type 2 diabetes
- 耗时 23.318 s；12 candidates found；无 isError 或可见错误。
- 首次无空结果；没有后续改词重试。未隐藏或替换首次结果。
- 第 1 名 cand-68b50bab，Tirzepatide as Compared with Semaglutide for the Treatment of Obesity，2025，DOI 10.1056/nejmoa2416394，610 cit，[OA]。
- 第 2 名 cand-ae17e3f9，JAMA Internal Medicine 2024，DOI 10.1001/jamainternmed.2024.2525，为含 T2D 的观察队列。
- 第 3 名 SURMOUNT-2 为 T2D 人群及安慰剂比较；第 4 名 STEP 8 对照为 liraglutide。首次结果可见人群/对照药物不匹配，须研究者筛选。

## 调用链与耗时
1. search_online（23.318 s）及 list_libraries（0.261 s）并行。
2. list_papers 当前库（0.028 s），找到 SURMOUNT-5 已有全文。
3. get_paper_details（0.008 s）及限制该 paperId 的 search_library（3.006 s）并行。
4. read_paper chunks 9–13（0.019 s）；读取至 Methods 首段，含页眉与拆行噪声。
5. read_paper chunks 14–18（0.026 s）和 chunk 23（0.014 s）并行，确认人群/随机设计/结果。
6. list_libraries 末次核验（0.013 s）；active 始终 lib-33696697aeb5，28 papers。
- 没有调用 ingest_papers，因为当前库已有选中文献，并已验证；本次因此未覆盖新文献下载、OCR 或入库路径。
- paperId: online-1792425089738-6-leo6；Full text: yes (pdf_ocr)；Type: article；2025；DOI 10.1056/nejmoa2416394。

## 证据小结
SURMOUNT-5 是 2025 年发表的开放标签、多中心、平行分组随机直接比较试验（751 人）。正文纳入条件为成人 ≥18 岁，BMI ≥30，或 BMI ≥27 且有至少一项肥胖相关并发症；排除确诊糖尿病，因此符合无糖尿病成人减重及药物直接比较，入组范围同时涵盖部分超重伴并发症人群。两组每周接受最大耐受剂量 tirzepatide 10/15 mg 或 semaglutide 1.7/2.4 mg，治疗 72 周。体重平均百分比变化分别为 −20.2% 与 −13.7%，组间差 −6.5 个百分点（95% CI −8.1 至 −4.9，P<0.001）。DOI: 10.1056/nejmoa2416394。设计证据 ctx-e08035d3dcf3（chunk 13）；人群/排除标准及随机分配证据 ctx-e0cd7f0494b5（chunk 14）；结果证据 ctx-11f66c24c2bd（chunk 23）。

## 可见问题及验收边界
- 搜索返回部分不同对照药物、T2D 人群、间接综述与会议摘要；排名第 1 的真实目标论文命中良好，候选集合仍需筛选。
- search_online 输出仅有合并候选文本；未暴露每个 provider 的请求、命中数、规划查询、警告及耗时。因此不能仅凭这次黑盒输出确认全部 provider 成功，也不能判断内部 query planner 具体行为。
- 同一 DOI 的在线引用数 610 与库内 420 不一致；这是当前工具可见的元数据差异，未据此推断原因。
- 库内类型为 article，尽管正文明确 randomized controlled trial；若未来仅用 includePaperTypes=["clinical-trial"]，存在需另外验证的召回风险。本次没有施加该过滤。
- 候选中个别标题/摘要保留 <scp>、<jats:...> 标签；read_paper chunks 9/15/16 包含页眉或推广片段，chunk 10/11 将首字母 T 与 irzepatide 拆开。未阻断本次可核查答案，但清洗仍有可见噪声。
- 没有工具异常、首次空结果或修正步骤；成功范围限于当前实际搜索与已有全文的证据读取路径。

## 原始 MCP 记录
完整保留于同目录 JSON：[mcp-raw.json](mcp-raw.json)（原始临时路径：/tmp/citemine-query-planning-mcp-raw.json）。
