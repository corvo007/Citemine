import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { zValidator } from "@/Lib/Server/Validator";
import { localModelsStatus, startLocalModelDownload } from "@/Lib/LocalModels/Download";
import { localModelsActionSchema, type LocalModelsStatus } from "@/Types/LocalModels";

export const localModelsRoute = new Hono();

/** GET /api/local-models — where the local models are and how their download is going. */
localModelsRoute.get(
  "/",
  describeRoute({
    tags: ["System"],
    summary: "本地模型（版面、表格、字形、句子标注）的位置与下载进度",
    description:
      "source: bundled（构建自带）/ downloaded（下载到数据目录）/ override（CITEMINE_MODELS_DIR）；state: missing / downloading / ready / failed；extractionReady 为本地 PDF 提取所需文件已齐，discourseReady 为句子标注模型已齐。",
    responses: { 200: { description: "LocalModelsStatus" } },
  }),
  (c) => {
    const status: LocalModelsStatus = localModelsStatus();
    return c.json(status);
  },
);

/** POST /api/local-models { action: "download" } — start the download, or retry it; a no-op when nothing is missing. */
localModelsRoute.post(
  "/",
  describeRoute({
    tags: ["System"],
    summary: "开始或重试下载本地模型",
    description:
      "模型不在数据目录或已齐全时不做任何事。下载在后台进行，不属于任何任务，用 GET 读进度；文件逐个按 sha256 校验，中断后从已下载的部分续传。",
    responses: { 200: { description: "LocalModelsStatus" } },
  }),
  zValidator("json", localModelsActionSchema),
  (c) => {
    c.req.valid("json");
    startLocalModelDownload();
    const status: LocalModelsStatus = localModelsStatus();
    return c.json(status);
  },
);
