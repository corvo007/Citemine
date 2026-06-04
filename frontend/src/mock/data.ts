export interface Evidence {
  contextId: string;
  rank: number;
  summary: string;
  score: number;
  rerankScore: number;
  sourceQuality: number;
  citationCount: number;
  docTitle: string;
  docAuthors: string[];
  docYear: number;
  docJournal: string;
  fullTextAvailable: boolean;
  objectType: string;
  pageNum: number | null;
}

export const MOCK_EVIDENCE: Evidence[] = [
  {
    contextId: "ctx-001", rank: 1,
    summary: "Recent clinical trials demonstrate that ibrutinib, a first-generation BTK inhibitor, achieves overall response rates of 87-90% in relapsed/refractory CLL patients. Long-term follow-up data from the RESONATE trial shows sustained progression-free survival benefits at 5 years.",
    score: 0.95, rerankScore: 0.95, sourceQuality: 1, citationCount: 342,
    docTitle: "BTK Inhibitors in Chronic Lymphocytic Leukemia: A Comprehensive Review",
    docAuthors: ["Smith J", "Zhang L", "Patel R"], docYear: 2024,
    docJournal: "Nature Reviews Drug Discovery", fullTextAvailable: true, objectType: "text", pageNum: 4,
  },
  {
    contextId: "ctx-002", rank: 2,
    summary: "BTK is a cytoplasmic tyrosine kinase that plays a critical role in B-cell receptor (BCR) signaling. Upon BCR engagement, BTK is activated through phosphorylation at Y551 by SYK, followed by autophosphorylation at Y223, leading to downstream activation of PLCγ2 and NF-κB pathways.",
    score: 0.91, rerankScore: 0.91, sourceQuality: 1, citationCount: 189,
    docTitle: "Molecular Mechanisms of BTK Signaling in B-cell Malignancies",
    docAuthors: ["Wang H", "Kim S"], docYear: 2023,
    docJournal: "Blood", fullTextAvailable: true, objectType: "text", pageNum: 7,
  },
  {
    contextId: "ctx-003", rank: 3,
    summary: "Cardiovascular toxicities associated with ibrutinib include atrial fibrillation (6-16%), hypertension (14-22%), and ventricular arrhythmias. A meta-analysis of 4 randomized trials found a 3.5-fold increased risk of AF compared to comparator arms.",
    score: 0.87, rerankScore: 0.87, sourceQuality: 2, citationCount: 156,
    docTitle: "Cardiovascular Complications of BTK Inhibitor Therapy: A Systematic Review",
    docAuthors: ["Chen Y", "Brown A", "Liu X"], docYear: 2024,
    docJournal: "European Heart Journal", fullTextAvailable: true, objectType: "text", pageNum: 12,
  },
  {
    contextId: "ctx-004", rank: 4,
    summary: "Acalabrutinib and zanubrutinib were designed as more selective BTK inhibitors with reduced off-target kinase inhibition. In vitro binding assays demonstrate >100-fold selectivity for BTK over EGFR, ITK, and TEC kinases compared to ibrutinib.",
    score: 0.84, rerankScore: 0.84, sourceQuality: 1, citationCount: 278,
    docTitle: "Next-Generation BTK Inhibitors: Selectivity, Efficacy, and Safety",
    docAuthors: ["Patel M", "Jones K", "Lee J", "Garcia S"], docYear: 2025,
    docJournal: "The Lancet Oncology", fullTextAvailable: true, objectType: "text", pageNum: 3,
  },
  {
    contextId: "ctx-005", rank: 5,
    summary: "The ELEVATE-RR trial (n=533) compared acalabrutinib vs ibrutinib in previously treated CLL. Median PFS was 38.4 months in both arms (HR 1.00, 95% CI 0.79-1.27), meeting the primary endpoint of non-inferiority. Cardiovascular adverse events were significantly lower with acalabrutinib.",
    score: 0.82, rerankScore: 0.82, sourceQuality: 1, citationCount: 412,
    docTitle: "ELEVATE-RR: Acalabrutinib vs Ibrutinib in Previously Treated CLL",
    docAuthors: ["Byrd JC", "Hillmen P", "Ghia P"], docYear: 2023,
    docJournal: "New England Journal of Medicine", fullTextAvailable: true, objectType: "text", pageNum: 5,
  },
  {
    contextId: "ctx-006", rank: 6,
    summary: "The C481S mutation in the BTK kinase domain is the most prevalent resistance mechanism, occurring in 60-80% of patients who relapse on ibrutinib. This mutation disrupts the covalent bond formation site, converting the drug-target interaction from irreversible to reversible.",
    score: 0.79, rerankScore: 0.79, sourceQuality: 2, citationCount: 198,
    docTitle: "Mechanisms of Resistance to Covalent BTK Inhibitors",
    docAuthors: ["Woyach JA", "Furman RR"], docYear: 2024,
    docJournal: "Journal of Clinical Oncology", fullTextAvailable: true, objectType: "text", pageNum: 9,
  },
  {
    contextId: "ctx-007", rank: 7,
    summary: "Pirtobrutinib, a non-covalent (reversible) BTK inhibitor, demonstrated a 73% overall response rate in the BRUIN trial among patients with CLL who had progressed on at least one prior covalent BTK inhibitor. Responses were observed regardless of C481S mutation status.",
    score: 0.76, rerankScore: 0.76, sourceQuality: 1, citationCount: 167,
    docTitle: "Pirtobrutinib in Relapsed/Refractory B-cell Malignancies (BRUIN)",
    docAuthors: ["Mato AR", "Shah NN", "Jurczak W"], docYear: 2025,
    docJournal: "The Lancet", fullTextAvailable: true, objectType: "text", pageNum: 6,
  },
  {
    contextId: "meta-001", rank: 8,
    summary: "[Abstract only] A network meta-analysis comparing all approved BTK inhibitors in treatment-naive CLL found zanubrutinib had the most favorable balance of efficacy and safety, though cross-trial comparisons should be interpreted cautiously.",
    score: 0.65, rerankScore: 0, sourceQuality: 2, citationCount: 45,
    docTitle: "Network Meta-Analysis of BTK Inhibitors in Treatment-Naive CLL",
    docAuthors: ["Rodriguez C", "Hoffman B"], docYear: 2025,
    docJournal: "Blood Advances", fullTextAvailable: false, objectType: "text", pageNum: null,
  },
];

export const MOCK_ANSWER_PARTS = [
  "BTK (Bruton's tyrosine kinase) inhibitors have revolutionized the treatment ",
  "of chronic lymphocytic leukemia (CLL) over the past decade ",
  "[ctx-001]. These targeted therapies work by irreversibly binding to the BTK protein, ",
  "disrupting the B-cell receptor signaling pathway that drives CLL cell proliferation ",
  "and survival [ctx-002].\n\n",
  "## First-Generation: Ibrutinib\n\n",
  "Ibrutinib was the first BTK inhibitor approved for CLL treatment, ",
  "demonstrating unprecedented response rates of 87-90% in relapsed/refractory patients ",
  "[ctx-001]. However, long-term follow-up studies have revealed significant cardiovascular ",
  "toxicities, including atrial fibrillation (6-16%) and hypertension [ctx-003].\n\n",
  "## Next-Generation Inhibitors\n\n",
  "Second-generation BTK inhibitors, particularly acalabrutinib and zanubrutinib, ",
  "were developed to improve selectivity and reduce off-target effects [ctx-004]. ",
  "The ELEVATE-RR trial showed acalabrutinib achieved non-inferior PFS compared to ",
  "ibrutinib with significantly fewer cardiovascular adverse events [ctx-005].\n\n",
  "## Resistance Mechanisms\n\n",
  "Despite high initial response rates, acquired resistance remains a clinical challenge. ",
  "The most common mechanism involves C481S mutations in the BTK binding site, which ",
  "prevent covalent binding of irreversible inhibitors [ctx-006]. Non-covalent (reversible) ",
  "BTK inhibitors such as pirtobrutinib have shown activity in patients who progressed ",
  "on covalent BTK inhibitors, achieving a 73% ORR regardless of mutation status [ctx-007].",
];

export interface DrEvent {
  id: string;
  type: string;
  time: string;
  title: string;
  detail?: string;
  color: string;
  agent?: string;
  isCheckpoint?: boolean;
  checkpointOptions?: string[];
}

export const MOCK_DR_EVENTS: DrEvent[] = [
  { id: "1", type: "progress", time: "0:00", title: "Coordinator 开始调研 PROTAC degraders 领域...", color: "blue" },
  { id: "2", type: "decomposed", time: "0:32", title: "分解为 3 个子问题", detail: "1. PROTAC degraders 的临床试验进展\n2. 靶向蛋白降解的分子机制\n3. 与传统抑制剂的疗效对比", color: "blue", isCheckpoint: true, checkpointOptions: ["按计划研究", "修改计划"] },
  { id: "3", type: "role_handoff", time: "1:05", title: "Coordinator → Researcher", color: "slate" },
  { id: "4", type: "agent_start", time: "1:06", title: "正在搜索 PROTAC 临床试验...", agent: "agent-r1-1", color: "emerald", detail: "search_online × 3 · ingest_papers × 12" },
  { id: "5", type: "agent_start", time: "1:06", title: "正在搜索靶向蛋白降解机制...", agent: "agent-r1-2", color: "violet", detail: "search_online × 2 · ingest_papers × 8" },
  { id: "6", type: "agent_start", time: "1:06", title: "正在对比 PROTAC vs 抑制剂...", agent: "agent-r1-3", color: "amber", detail: "search_online × 2 · search_library × 1 · ingest_papers × 6" },
  { id: "7", type: "agent_done", time: "4:23", title: "agent-r1-1 完成", agent: "agent-r1-1", color: "emerald", detail: "12 篇论文入库 · confidence: high · $0.08" },
  { id: "8", type: "agent_done", time: "5:10", title: "agent-r1-2 完成", agent: "agent-r1-2", color: "violet", detail: "8 篇论文入库 · confidence: medium · $0.06" },
  { id: "9", type: "agent_done", time: "6:45", title: "agent-r1-3 完成", agent: "agent-r1-3", color: "amber", detail: "6 篇论文入库 · confidence: high · $0.05" },
  { id: "10", type: "role_handoff", time: "6:46", title: "Researcher → Evaluator", color: "slate" },
  { id: "11", type: "evaluation", time: "8:12", title: "Evaluator: 证据基本充分", detail: "1 个 gap: PROTAC 的安全性数据尚不完整", color: "yellow", isCheckpoint: true, checkpointOptions: ["研究 gap", "直接写报告"] },
  { id: "12", type: "role_handoff", time: "8:30", title: "→ Writer 开始写报告", color: "slate" },
  { id: "13", type: "writing", time: "8:31", title: "生成报告大纲", detail: "6 个 section: Introduction · Mechanism · Clinical Trials · Comparative Efficacy · Safety · Conclusion", color: "blue" },
  { id: "14", type: "writing_section", time: "9:00", title: "正在写 Section 1: Introduction", color: "blue" },
  { id: "15", type: "writing_section", time: "11:20", title: "正在写 Section 2: Mechanism", color: "blue" },
  { id: "16", type: "writing_section", time: "13:45", title: "正在写 Section 3: Clinical Trials", color: "blue" },
  { id: "17", type: "audit", time: "18:30", title: "证据审计完成", detail: "47/52 evidence cited · 覆盖率 90.4% · 26 篇论文引用", color: "emerald" },
  { id: "18", type: "done", time: "18:32", title: "✓ 报告完成", detail: "总用时 18m 32s · 总成本 $0.34 · 26 篇论文", color: "emerald" },
];

export const MOCK_RECENT_QUERIES = [
  { id: "q-0", question: "Zanubrutinib vs acalabrutinib in CLL", mode: "online" as const, status: "running" as const, createdAt: "刚刚" },
  { id: "q-1", question: "BTK inhibitors in CLL", mode: "online" as const, status: "done" as const, createdAt: "2 分钟前" },
  { id: "q-2", question: "PROTAC degraders clinical trials", mode: "deep_research" as const, status: "running" as const, createdAt: "18 分钟前" },
  { id: "q-3", question: "Metformin and longevity mechanisms", mode: "online" as const, status: "done" as const, createdAt: "3 小时前" },
  { id: "q-4", question: "mRNA vaccine stability optimization", mode: "local" as const, status: "done" as const, createdAt: "昨天" },
  { id: "q-5", question: "CRISPR base editing off-target effects", mode: "online" as const, status: "done" as const, createdAt: "昨天" },
  { id: "q-6", question: "PD-1 checkpoint therapy resistance", mode: "deep_research" as const, status: "done" as const, createdAt: "2 天前" },
  { id: "q-7", question: "Lipid nanoparticle delivery systems", mode: "local" as const, status: "done" as const, createdAt: "3 天前" },
];

export const MOCK_SETTINGS_PROVIDERS = [
  { id: "p1", name: "SiliconFlow", type: "openai", enabled: true, models: ["DeepSeek-V3.2", "Qwen-Plus", "Step-2-Mini"] },
  { id: "p2", name: "OpenRouter", type: "openai", enabled: true, models: ["Claude Sonnet 4.6", "GPT-5.4"] },
  { id: "p3", name: "Local vLLM", type: "openai", enabled: false, models: ["Qwen3-32B"] },
];

export const MOCK_LLM_ROLES = [
  { role: "Planner", model: "Step-2-Mini", provider: "SiliconFlow", group: "core" },
  { role: "Answer", model: "DeepSeek-V3.2", provider: "SiliconFlow", group: "core" },
  { role: "Summarizer", model: "Step-2-Mini", provider: "SiliconFlow", group: "core" },
  { role: "DR Coordinator", model: "DeepSeek-V3.2", provider: "SiliconFlow", group: "dr" },
  { role: "DR Researcher", model: "DeepSeek-V3.2", provider: "SiliconFlow", group: "dr" },
  { role: "DR Evaluator", model: "DeepSeek-V3.2", provider: "SiliconFlow", group: "dr" },
  { role: "DR Writer", model: "Claude Sonnet 4.6", provider: "OpenRouter", group: "dr" },
];
