# 移植 MinerU para_split 到 TypeScript

> Date: 2026-04-01
> Status: 设计稿
> Source: `D:\onedrive\codelab\MinerU\mineru\backend\pipeline\para_split.py` (442 行)
> Source: `D:\onedrive\codelab\MinerU\mineru\backend\pipeline\pipeline_middle_json_mkcontent.py` (L245-374)
> License: Apache 2.0（可移植算法）

## 目标

替换 `PostProcessor.ts` 中的简化版段落合并（~80 行），移植 MinerU 的完整 `para_split` 管线。

## MinerU 源码结构 → TypeScript 映射

### 数据结构对照

```
MinerU (Python)                    CiteMine (TypeScript)
─────────────────                  ─────────────────────
preproc_block                      ContentRegion
  .type: BlockType                   .type + .layoutLabel
  .bbox: [x0,y0,x1,y1]              .bbox: {x1,y1,x2,y2}
  .bbox_fs: [x0,y0,x1,y1]           (新增) .bboxFs: 从 lines 聚合
  .page_num: int                     .pageNum
  .page_size: [w, h]                 (从 raw cache 获取)
  .lines[]:                          .lines[]:
    .bbox: [x0,y0,x1,y1]              .bbox: {x1,y1,x2,y2}
    .spans[]:                          (MuPDF line ≈ span 聚合，一个 line 一个 font)
      .type: ContentType               → line.text
      .content: str                    → line.text
      (font info in MuPDF)             → line.font: {name, family, size, weight, style}
```

**数据完整性**：MuPDF `toStructuredText().asJSON()` 实际上返回了完整的 font 信息（name/family/size/weight/style），但 `PdfTextExtractor.ts` 之前丢弃了这些字段（教训 #13）。修复后 TextLine 将包含 font 信息，MinerU 的所有 span 级判断都可以实现：
- font size 变化 → heading vs body 区分
- font weight bold → section heading 检测
- `last_span['content'].endswith(LINE_STOP_FLAG)` → 用 line 末尾字符（MuPDF line 已聚合 spans）
- `__is_list_or_index_block()` 的文本分析 → 用 line text（MuPDF line ≈ MinerU 的 span 聚合）

### 函数移植清单

| MinerU 函数 | 行数 | TypeScript 目标 | 移植策略 |
|-------------|------|----------------|---------|
| `__process_blocks()` | 40 | `groupBlocksByStructure()` | 按 Title/Equation 分组 + 计算 bboxFs |
| `__is_list_or_index_block()` | 200 | `classifyListBlock()` | 完整移植——左右对齐统计、数字检测、居中检测 |
| `__merge_2_text_blocks()` | 40 | `shouldMergeTextBlocks()` | 完整移植 7 条件 + 跨页标记 |
| `__merge_2_list_blocks()` | 10 | `mergeListBlocks()` | 直接移植 |
| `__is_list_group()` | 8 | `isListGroup()` | 直接移植 |
| `__para_merge_page()` | 43 | `paraMergePage()` | 完整移植——倒序遍历 + 分类型合并 |
| `para_split()` | 20 | `paraSplit()` | 完整移植——展平→合并→分回 |
| `_merge_para_text()` | 33 | `assembleBlockText()` | 简化——line 级拼接替代 span 级 |
| `_join_rendered_span()` | 28 | `joinLines()` | CJK 检测 + 去连字符 |

### MinerU `__merge_2_text_blocks` 的 7 个条件（精确移植）

```python
# 原始 Python（L281-296）
if (
    # 1. 上一个 block 的最后一行右边界接近 block 右边界（行末填满）
    abs(block2['bbox_fs'][2] - last_line['bbox'][2]) < line_height
    # 2. 上一个 block 的最后一个 span 不以句末标点结尾
    and not last_span['content'].endswith(LINE_STOP_FLAG)
    # 3. 两个 block 宽度差距不超过 min(width1, width2)
    and abs(block1_weight - block2_weight) < min_block_weight
    # 4. 下一个 block 的首字符不是数字
    and not span_start_with_num
    # 5. 下一个 block 的首字符不是大写字母
    and not span_start_with_big_char
    # 6. block1 的 y0 < block2 的 y3（垂直顺序正确）
    and block1['bbox'][1] < block2['bbox'][3]
    # 7. 至少一个 block 有 > 1 行
    and (len(block1['lines']) > 1 or len(block2['lines']) > 1)
):
```

**注意**：MinerU 是**倒序遍历**的——从最后一个 block 向前合并。`block1` 是当前 block（下方），`block2` 是前一个 block（上方）。合并方向是 block1 的 lines 追加到 block2。

### 额外添加（MinerU 没有但我们需要的）

1. **出版商模板过滤**：检测 "Contents lists available at ScienceDirect"、"Available online at www." 等首页固定文本
2. **空表格过滤**：table 类型 region 如果内容只有 `| | |` 和 `---`，删除
3. **短文本过滤**（embedding 前）：section heading 如果 < 30 字符且后面跟着 text region，合并为下一个 region 的 caption

## 文件组织

```
src/Providers/OCR/
  PostProcessor.ts        → 保留现有的 watermark/dup/abstract 检测
  ParaSplit.ts            → 新文件：MinerU para_split 移植
  TextAssembler.ts        → 新文件：CJK-aware 文本组装 + 去连字符
```

`PostProcessor.ts` 的管线变为：
```typescript
export function postProcessRegions(regions: ContentRegion[], pageCount: number, pageSize?: {w:number,h:number}): ContentRegion[] {
  let result = regions;
  result = removeEmptyRegions(result);
  result = removeWatermarks(result, pageCount);
  result = removePublisherBoilerplate(result);     // 新增
  result = paraSplit(result, pageSize);             // 新增（替换旧的 mergeAdjacentTextBlocks）
  result = assembleBlockText(result);               // 新增（CJK 文本组装 + 去连字符）
  result = filterShortRegions(result);              // 新增（embedding 前过滤）
  result = filterEmptyTables(result);               // 新增
  result = removeDuplicateRegions(result);
  result = detectAbstract(result);
  return result;
}
```

## 依赖

- `fast-langdetect` 的 TypeScript 替代：用 `Intl.Segmenter` + Unicode range 检测 CJK（`/[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/`）
- 无需额外 npm 依赖

## 数据层变更

### TextLine 加 font 信息

```typescript
// Types/Retrieval.ts
export const textLineSchema = z.object({
  text: z.string(),
  bbox: bboxSchema,
  font: z.object({
    name: z.string(),
    family: z.string(),
    size: z.number(),
    weight: z.string(),
    style: z.string(),
  }).optional(),  // optional: online providers 没有 font 信息
});
```

### PdfTextExtractor.ts 保留 font 信息

```typescript
// 当前（丢弃 font）:
textLines.push({ text, x: line.bbox.x, y: line.bbox.y, w: line.bbox.w, h: line.bbox.h });

// 改为（保留 font）:
textLines.push({
  text,
  x: line.bbox.x, y: line.bbox.y, w: line.bbox.w, h: line.bbox.h,
  font: line.font,  // { name, family, size, weight, style }
});
```

### matchTextLinesInBox 传递 font

```typescript
// LocalExtractor.ts matchTextLinesInBox 返回值加 font
return matched.map((m) => ({
  text: m.text,
  bbox: { x1: m.x * z, y1: m.y * z, x2: (m.x + m.w) * z, y2: (m.y + m.h) * z },
  font: m.font,
}));
```

## 实施步骤

1. **PdfTextExtractor.ts**：TextLine 接口加 font 字段，提取时保留 MuPDF 返回的 font 信息
2. **Types/Retrieval.ts**：TextLine schema 加 optional font
3. **LocalExtractor.ts**：matchTextLinesInBox 传递 font 到 ContentRegion.lines
4. 创建 `ParaSplit.ts`：移植 `__process_blocks` + `__is_list_or_index_block` + `__merge_2_text_blocks` + `__para_merge_page` + `para_split`
5. 创建 `TextAssembler.ts`：CJK line 拼接 + 去连字符
6. 更新 `PostProcessor.ts`：替换简化版函数，加出版商模板 + 空表格 + 短文本过滤
7. 更新 `LocalExtractor.ts`：传入 pageSize 到 PostProcessor
8. 清空 OCR 缓存 + 重新导入测试
