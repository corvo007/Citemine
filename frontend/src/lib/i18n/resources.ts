export const resources = {
  zh: {
    translation: {
      nav: {
        search: "快搜",
        deepResearch: "Deep Research",
        settings: "设置",
        papers: "论文库",
        recent: "最近查询",
      },
      shell: {
        loading: "正在连接 CiteMine",
        demoMode: "Demo 模式",
        offline: "已离线，后台任务仍会继续运行",
        reindex: "索引需要重建，检索会暂时降级为 FTS",
        noQueries: "暂无查询",
        currentLibrary: "当前库",
      },
      step: {
        init: "初始化",
        planning: "分析中",
        retrieval: "检索中",
        online_search: "在线搜索",
        reranking: "排序中",
        evidence: "整理证据",
        answering: "生成中",
        reconnected: "已重连",
        ingesting: "入库中",
      },
    },
  },
  en: {
    translation: {
      nav: {
        search: "Search",
        deepResearch: "Deep Research",
        settings: "Settings",
        papers: "Papers",
        recent: "Recent",
      },
      shell: {
        loading: "Connecting to CiteMine",
        demoMode: "Demo mode",
        offline: "Offline. Background tasks continue on the backend.",
        reindex: "Vector index needs rebuilding. Search may use FTS fallback.",
        noQueries: "No queries yet",
        currentLibrary: "Current library",
      },
      step: {
        init: "Starting",
        planning: "Planning",
        retrieval: "Retrieving",
        online_search: "Online search",
        reranking: "Reranking",
        evidence: "Evidence",
        answering: "Answering",
        reconnected: "Reconnected",
        ingesting: "Ingesting",
      },
    },
  },
} as const;
