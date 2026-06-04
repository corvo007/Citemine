import { useState } from "react";
import {
  Cpu, Database, BarChart3, Globe, Settings2, FlaskConical,
  BookOpen, Eye, EyeOff, Plus, Check, ChevronDown, ChevronRight, GripVertical, Trash2,
} from "lucide-react";
import { MOCK_SETTINGS_PROVIDERS, MOCK_LLM_ROLES } from "../mock/data";

type Section = "models" | "providers" | "embedding" | "reranker" | "search" | "ocr" | "retrieval" | "dr" | "presets";

const NAV_ITEMS: Array<{ key: Section; label: string; icon: typeof Cpu; group: string }> = [
  { key: "models", label: "Models", icon: Cpu, group: "高频" },
  { key: "providers", label: "Providers", icon: Database, group: "高频" },
  { key: "embedding", label: "Embedding", icon: BarChart3, group: "高频" },
  { key: "reranker", label: "Reranker", icon: BarChart3, group: "高频" },
  { key: "search", label: "Search Sources", icon: Globe, group: "中频" },
  { key: "ocr", label: "OCR", icon: Eye, group: "中频" },
  { key: "retrieval", label: "Retrieval", icon: Settings2, group: "低频" },
  { key: "dr", label: "Deep Research", icon: FlaskConical, group: "低频" },
  { key: "presets", label: "Presets", icon: BookOpen, group: "低频" },
];

export function SettingsPage() {
  const [active, setActive] = useState<Section>("models");
  const [selectedProvider, setSelectedProvider] = useState("p1");
  const [showApiKey, setShowApiKey] = useState(false);
  const [drExpanded, setDrExpanded] = useState(false);
  const [activeOcrTab, setActiveOcrTab] = useState("local");

  let currentGroup = "";

  return (
    <div className="flex h-full">
      {/* Settings nav sidebar */}
      <nav className="w-48 shrink-0 border-r border-slate-200 bg-slate-50/50 p-3 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const showGroup = item.group !== currentGroup;
          currentGroup = item.group;
          return (
            <div key={item.key}>
              {showGroup && (
                <div className="mt-3 first:mt-0 mb-1 px-2 text-[10px] font-medium text-slate-400 uppercase tracking-wider">
                  {item.group}
                </div>
              )}
              <button
                onClick={() => setActive(item.key)}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors ${
                  active === item.key
                    ? "bg-blue-50 font-medium text-blue-700"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                <item.icon size={14} />
                {item.label}
              </button>
            </div>
          );
        })}
      </nav>

      {/* Detail panel */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-2xl">
          {active === "models" && <ModelsSection drExpanded={drExpanded} setDrExpanded={setDrExpanded} />}
          {active === "providers" && (
            <ProvidersSection
              selectedProvider={selectedProvider}
              setSelectedProvider={setSelectedProvider}
              showApiKey={showApiKey}
              setShowApiKey={setShowApiKey}
            />
          )}
          {active === "embedding" && <EmbeddingSection />}
          {active === "reranker" && <RerankerSection />}
          {active === "ocr" && <OcrSection activeTab={activeOcrTab} setActiveTab={setActiveOcrTab} />}
          {active === "search" && <PlaceholderSection name="Search Sources" desc="10 种搜索 Provider + PDF 下载 + 全文获取配置" />}
          {active === "retrieval" && <PlaceholderSection name="Retrieval" desc="FTS/ANN 权重、RRF K、minRerankScore、期刊质量阈值" />}
          {active === "dr" && <PlaceholderSection name="Deep Research" desc="maxRounds、maxStepsPerAgent、maxParallelAgents 等" />}
          {active === "presets" && <PresetsSection />}
        </div>
      </div>
    </div>
  );
}

function ModelsSection({ drExpanded, setDrExpanded }: { drExpanded: boolean; setDrExpanded: (v: boolean) => void }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-slate-900">LLM Roles</h2>
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">Default profile:</span>
          <select className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-400 focus:outline-none">
            <option>DeepSeek-V3.2 (SiliconFlow)</option>
            <option>Claude Sonnet 4.6 (OpenRouter)</option>
            <option>Qwen-Plus (SiliconFlow)</option>
          </select>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 overflow-hidden">
        {/* Core roles */}
        <div className="border-b border-slate-100 bg-slate-50 px-3 py-1.5">
          <span className="text-xs font-medium text-slate-500">Core (3)</span>
        </div>
        {MOCK_LLM_ROLES.filter((r) => r.group === "core").map((r) => (
          <div key={r.role} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-0">
            <span className="w-24 text-sm text-slate-700 shrink-0">{r.role}</span>
            <select className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-400 focus:outline-none">
              <option>{r.model} ({r.provider})</option>
            </select>
            <button className="text-[10px] text-slate-400 hover:text-blue-600">Override</button>
          </div>
        ))}

        {/* DR roles */}
        <button
          onClick={() => setDrExpanded(!drExpanded)}
          className="flex w-full items-center gap-1 border-b border-slate-100 bg-slate-50 px-3 py-1.5 hover:bg-slate-100"
        >
          {drExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <span className="text-xs font-medium text-slate-500">Deep Research (4)</span>
        </button>
        {drExpanded &&
          MOCK_LLM_ROLES.filter((r) => r.group === "dr").map((r) => (
            <div key={r.role} className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-0">
              <span className="w-24 text-sm text-slate-700 shrink-0 text-xs">{r.role}</span>
              <select className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-400 focus:outline-none">
                <option>{r.model} ({r.provider})</option>
              </select>
              <button className="text-[10px] text-slate-400 hover:text-blue-600">Override</button>
            </div>
          ))}
      </div>

      <div className="mt-4 flex justify-end">
        <button className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors">
          Save
        </button>
      </div>
    </div>
  );
}

function ProvidersSection({
  selectedProvider, setSelectedProvider, showApiKey, setShowApiKey,
}: {
  selectedProvider: string;
  setSelectedProvider: (v: string) => void;
  showApiKey: boolean;
  setShowApiKey: (v: boolean) => void;
}) {
  const provider = MOCK_SETTINGS_PROVIDERS.find((p) => p.id === selectedProvider) ?? MOCK_SETTINGS_PROVIDERS[0];

  return (
    <div>
      <h2 className="text-base font-semibold text-slate-900 mb-4">Providers</h2>
      <div className="flex gap-4">
        {/* Provider list */}
        <div className="w-48 shrink-0">
          <div className="rounded-lg border border-slate-200 overflow-hidden">
            {MOCK_SETTINGS_PROVIDERS.map((p) => (
              <button
                key={p.id}
                onClick={() => setSelectedProvider(p.id)}
                className={`flex w-full items-center gap-2 border-b border-slate-100 px-3 py-2 text-sm last:border-0 ${
                  selectedProvider === p.id ? "bg-blue-50 text-blue-700 font-medium" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className={`h-2 w-2 rounded-full ${p.enabled ? "bg-emerald-500" : "bg-slate-300"}`} />
                {p.name}
              </button>
            ))}
          </div>
          <button className="mt-2 flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 py-1.5 text-xs text-slate-500 hover:border-slate-400 hover:text-slate-600">
            <Plus size={12} /> Add Provider
          </button>
        </div>

        {/* Provider detail */}
        <div className="flex-1 rounded-lg border border-slate-200 p-4">
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-500">Name</label>
              <input defaultValue={provider.name} className="mt-1 block w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-sm focus:border-blue-400 focus:outline-none" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">Type</label>
              <select defaultValue={provider.type} className="mt-1 block w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-sm focus:border-blue-400 focus:outline-none">
                <option value="openai">OpenAI Compatible</option>
                <option value="anthropic">Anthropic</option>
              </select>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">API Host</label>
              <input defaultValue="https://api.siliconflow.cn/v1" className="mt-1 block w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 focus:border-blue-400 focus:outline-none" />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-500">API Key</label>
              <div className="relative mt-1">
                <input
                  type={showApiKey ? "text" : "password"}
                  defaultValue="sk-xxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="block w-full rounded-md border border-slate-200 px-2.5 py-1.5 pr-8 text-sm focus:border-blue-400 focus:outline-none"
                />
                <button
                  onClick={() => setShowApiKey(!showApiKey)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {/* Models */}
            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-500">Models ({provider.models.length})</label>
                <div className="flex items-center gap-2">
                  <button className="text-[10px] text-blue-600 hover:text-blue-800">Fetch from /models</button>
                  <button className="flex items-center gap-0.5 text-[10px] text-slate-500 hover:text-slate-700">
                    <Plus size={10} /> Add
                  </button>
                </div>
              </div>
              <div className="mt-1 rounded-md border border-slate-200">
                {provider.models.map((m, i) => (
                  <div key={i} className="flex items-center gap-2 border-b border-slate-100 px-2.5 py-1.5 text-sm text-slate-700 last:border-0">
                    <Check size={12} className="text-emerald-500" />
                    {m}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex justify-end">
            <button className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors">
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmbeddingSection() {
  const [showReindexModal, setShowReindexModal] = useState(false);
  return (
    <div>
      <h2 className="text-base font-semibold text-slate-900 mb-4">Embedding</h2>
      <div className="space-y-3 max-w-md">
        <Field label="Provider" value="siliconflow" type="select" options={["siliconflow", "vllm", "openai"]} />
        <Field label="Base URL" value="https://api.siliconflow.cn/v1" />
        <Field label="API Key" value="sk-xxxx" password />
        <Field label="Model" value="Qwen/Qwen3-VL-Embedding-8B" />
        <Field label="Dimensions" value="4096" />
      </div>
      <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 max-w-md">
        <p className="text-xs text-amber-800">
          <strong>⚠</strong> 修改 Model 或 Dimensions 将触发全库重索引（5-30 分钟），期间搜索走 FTS 降级模式。
        </p>
      </div>
      <div className="mt-4 flex justify-end gap-2 max-w-md">
        <button className="rounded-md border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors">Cancel</button>
        <button
          onClick={() => setShowReindexModal(true)}
          className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors"
        >
          Save
        </button>
      </div>

      {/* Reindex confirmation modal */}
      {showReindexModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[420px] rounded-lg bg-white p-5 shadow-2xl border border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 mb-2">⚠ 确认触发重索引</h3>
            <p className="text-xs text-slate-600 leading-relaxed mb-4">
              修改 Embedding 模型或维度将重建向量索引。<br />
              预计耗时 5-30 分钟（取决于论文数量）。<br />
              索引期间搜索将走 FTS-only 降级模式。
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowReindexModal(false)}
                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => setShowReindexModal(false)}
                className="rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-700 hover:bg-blue-100"
              >
                Save (defer reindex)
              </button>
              <button
                onClick={() => setShowReindexModal(false)}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
              >
                Save and reindex now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function RerankerSection() {
  return (
    <div>
      <h2 className="text-base font-semibold text-slate-900 mb-4">Reranker</h2>
      <div className="space-y-3 max-w-md">
        <Field label="Provider" value="siliconflow" type="select" options={["siliconflow", "vllm", "openai"]} />
        <Field label="Base URL" value="https://api.siliconflow.cn/v1" />
        <Field label="API Key" value="sk-xxxx" password />
        <Field label="Model" value="Qwen/Qwen3-Reranker-8B" />
        <Field label="Top N" value="100" />
      </div>
      <div className="mt-4 flex justify-end max-w-md">
        <button className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors">Save</button>
      </div>
    </div>
  );
}

function OcrSection({ activeTab, setActiveTab }: { activeTab: string; setActiveTab: (v: string) => void }) {
  const tabs = ["local", "paddleocr", "mineru", "glm"];
  return (
    <div>
      <h2 className="text-base font-semibold text-slate-900 mb-4">OCR Providers</h2>
      {/* Tabs */}
      <div className="flex border-b border-slate-200 mb-4">
        {tabs.map((t) => (
          <button
            key={t}
            onClick={() => setActiveTab(t)}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition-colors ${
              activeTab === t ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
          >
            {t === "local" ? "Local Docling" : t === "paddleocr" ? "PaddleOCR" : t === "mineru" ? "MinerU" : "GLM OCR"}
          </button>
        ))}
      </div>

      <div className="space-y-3 max-w-md">
        {activeTab === "local" && (
          <>
            <div className="flex items-center gap-2">
              <input type="checkbox" defaultChecked className="rounded" />
              <span className="text-sm text-slate-700">Enabled</span>
            </div>
            <Field label="Confidence Threshold" value="0.25" />
            <Field label="Table Recognizer" value="tatr" type="select" options={["slanet", "tatr"]} />
          </>
        )}
        {activeTab === "paddleocr" && (
          <>
            <div className="flex items-center gap-2">
              <input type="checkbox" className="rounded" />
              <span className="text-sm text-slate-700">Enabled</span>
            </div>
            <Field label="Service URL" value="" placeholder="http://localhost:8868" />
            <Field label="Token" value="" password />
          </>
        )}
        {activeTab === "mineru" && (
          <>
            <div className="flex items-center gap-2">
              <input type="checkbox" className="rounded" />
              <span className="text-sm text-slate-700">Enabled</span>
            </div>
            <Field label="Token" value="" password placeholder="MinerU API Token" />
            <Field label="Model Version" value="pipeline" type="select" options={["pipeline", "vlm"]} />
            <Field label="API URL" value="" placeholder="https://mineru.net/api/v4" />
            <Field label="Timeout (ms)" value="180000" />
          </>
        )}
        {activeTab === "glm" && (
          <>
            <div className="flex items-center gap-2">
              <input type="checkbox" className="rounded" />
              <span className="text-sm text-slate-700">Enabled</span>
            </div>
            <Field label="API Key" value="" password placeholder="GLM OCR API Key" />
            <Field label="Timeout (ms)" value="60000" />
          </>
        )}
      </div>

      {/* Fallback chain */}
      <div className="mt-6">
        <h3 className="text-sm font-medium text-slate-700 mb-2">Fallback Chain</h3>
        <div className="rounded-lg border border-slate-200 max-w-md">
          {["Local Docling", "PaddleOCR (disabled)"].map((name, i) => (
            <div key={i} className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 last:border-0">
              <GripVertical size={12} className="text-slate-300 cursor-grab" />
              <span className="text-xs text-slate-600">{i + 1}</span>
              <span className={`text-sm ${name.includes("disabled") ? "text-slate-400" : "text-slate-700"}`}>{name}</span>
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-3">
          <span className="text-xs text-slate-500">Mode:</span>
          <div className="flex rounded-md border border-slate-200 overflow-hidden">
            <button className="bg-blue-600 px-3 py-1 text-xs font-medium text-white">Fallback</button>
            <button className="bg-white px-3 py-1 text-xs text-slate-600 hover:bg-slate-50">Race</button>
          </div>
        </div>
      </div>

      <div className="mt-4 flex justify-end max-w-md">
        <button className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors">Save</button>
      </div>
    </div>
  );
}

function PresetsSection() {
  const [showApplyModal, setShowApplyModal] = useState(false);
  const [keepKeys, setKeepKeys] = useState(true);
  const presets = [
    { name: "Production", desc: "SiliconFlow + DeepSeek-V3.2 全角色", date: "2026-04-25" },
    { name: "Budget", desc: "Step-2-Mini planner + DeepSeek answer", date: "2026-04-20" },
    { name: "Research", desc: "Claude Sonnet writer + 高并发 DR", date: "2026-04-18" },
  ];
  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-base font-semibold text-slate-900">Presets</h2>
        <button className="flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700">
          <Plus size={12} /> Save Current
        </button>
      </div>
      <div className="rounded-lg border border-slate-200 max-w-lg">
        {presets.map((p, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-slate-800">{p.name}</div>
              <div className="text-[11px] text-slate-500">{p.desc}</div>
            </div>
            <span className="text-[10px] text-slate-400 shrink-0">{p.date}</span>
            <button
              onClick={() => setShowApplyModal(true)}
              className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10px] font-medium text-blue-700 hover:bg-blue-100"
            >
              Apply
            </button>
            <button className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-500">
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      {/* Apply diff modal */}
      {showApplyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[460px] rounded-lg bg-white p-5 shadow-2xl border border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">Apply Preset "Production"</h3>
            <div className="space-y-2 mb-4">
              <div className="rounded-md border border-slate-100 bg-slate-50 p-2.5 text-xs text-slate-700">
                <div className="flex justify-between"><span>Providers</span><span className="text-amber-600">2 → 3 (replace)</span></div>
              </div>
              <div className="rounded-md border border-slate-100 bg-slate-50 p-2.5 text-xs text-slate-700">
                <div className="flex justify-between"><span>LLM Roles</span><span className="text-amber-600">7 roles reassigned</span></div>
              </div>
              <div className="rounded-md border border-red-100 bg-red-50 p-2.5 text-xs text-red-700">
                <div className="flex justify-between"><span>API Keys</span><span>⚠ will be overwritten</span></div>
              </div>
            </div>
            <label className="flex items-center gap-2 mb-4 cursor-pointer">
              <input type="checkbox" checked={keepKeys} onChange={(e) => setKeepKeys(e.target.checked)} className="rounded" />
              <span className="text-xs text-slate-700">Keep my current API keys (recommended)</span>
            </label>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowApplyModal(false)} className="rounded-md border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={() => setShowApplyModal(false)} className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700">Apply</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PlaceholderSection({ name, desc }: { name: string; desc: string }) {
  return (
    <div className="py-16 text-center">
      <Settings2 size={40} className="mx-auto text-slate-300 mb-3" />
      <h2 className="text-base font-medium text-slate-700">{name}</h2>
      <p className="mt-1 text-sm text-slate-500">{desc}</p>
      <p className="mt-4 text-xs text-slate-400">[Demo placeholder — 正式版将包含完整表单]</p>
    </div>
  );
}

function Field({
  label, value, placeholder, password, type = "text", options,
}: {
  label: string;
  value: string;
  placeholder?: string;
  password?: boolean;
  type?: "text" | "select";
  options?: string[];
}) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label className="text-xs font-medium text-slate-500">{label}</label>
      {type === "select" ? (
        <select defaultValue={value} className="mt-1 block w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-sm focus:border-blue-400 focus:outline-none">
          {options?.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : (
        <div className="relative mt-1">
          <input
            type={password && !show ? "password" : "text"}
            defaultValue={value}
            placeholder={placeholder}
            onBlur={() => { if (password) setShow(false); }}
            className="block w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-sm focus:border-blue-400 focus:outline-none"
          />
          {password && (
            <button onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              {show ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
