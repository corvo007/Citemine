# CORE 检索全部失败：根因与修复

日期：2026-10-27（日本时间）。状态：已修复、构建并在本地服务生效。

## 根因

`src/Providers/Search/Core.ts` 给每个用户查询追加了以下条件：

```text
(用户查询) NOT documentType:(thesis OR dataset OR patent OR presentation OR slides)
```

CORE 返回记录中的 `documentType` 元数据，不代表其检索索引支持对该字段查询。这个排除条件导致 CORE 返回 HTTP 500；所有查询共享该条件，因此会整体失败。

旧日志 `data/logs/app.2026-09-30.2.log` 已记录服务端的具体原因：

```text
Azure search failed with status code: 400.
code=OperationNotAllowed
documentType is not a searchable field.
```

目前相同故障被 CORE 包装为 `500 {"message":"The HTTP status code \"0\" is not valid."}`，掩盖了底层原因。

## 控制实验

同一机器、同一端点 `https://api.core.ac.uk/v3/search/works/`、同一查询，分别使用现有 API key 和不带 key 的请求：

| 查询 | 不带 key | 现有 key |
| --- | --- | --- |
| `graphene` | 200，返回记录 | 200，返回记录 |
| `graphene` 加原排除条件 | 500 | 500 |
| `boron neutron capture therapy` | 200，返回记录 | 200，返回记录 |
| BNCT 查询加原排除条件 | 500 | 500 |

这组实验将故障定位到追加条件；更换 key、增加超时或重复请求无法解决该错误。后续匿名诊断请求另遇到 429，属于独立的限流现象。

## 修复及验证

- CORE 请求直接传原查询，不再发送无效字段条件。
- 按用户要求，仅在 CORE provider 内对响应的 `documentType` 做后过滤：排除学位论文、数据集、专利、演示文稿和幻灯片；兼容大小写、复数、camelCase 与 URI 类型。
- 保留 `documentType` 缺失、null、空字符串或其他类型的记录；不根据标题或摘要推断类型。不额外分页补足被过滤的数量。
- 18 个输入记录的管线检查通过：排除 10 个目标类型，保留 8 个正常或未知类型；请求查询保持原文。
- TypeScript 类型检查、CORE 文件 ESLint、Prettier 和后端构建通过。
- 重启前确认查询和追问均无运行中任务；当前服务已加载新构建。
- 通过现有 MCP `search_online` 仅启用 CORE 检索 BNCT，成功返回 5 个候选，未出现 CORE 故障诊断。

后过滤依赖 CORE 提供的类型元数据，无法排除类型缺失的学位论文等记录。原始对照结果保存在本次调查聊天的 `work/core-query-comparison.json` 与 `work/core-query-auth-comparison.json`，均不含 API key。
