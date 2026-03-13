/** PaddleOCR sync service API types */

/** A single parsed block from layout detection */
export interface ParsingBlock {
  block_label: string;
  block_content: string;
  block_bbox: [number, number, number, number];
  block_id: number;
  block_order: number | null;
  group_id: number;
  block_polygon_points: number[][];
}

/** Pruned result for a single page */
export interface PagePrunedResult {
  width: number;
  height: number;
  page_count: number;
  parsing_res_list: ParsingBlock[];
  layout_det_res: { boxes: LayoutBox[] };
  model_settings: Record<string, unknown>;
}

/** Layout detection box */
export interface LayoutBox {
  order: string;
  label: string;
  score: number;
  coordinate: [number, number, number, number];
  cls_id: number;
  polygon_points: number[][];
}

/** Response from POST /restructure-pages (infer + restructure in one call) */
export interface RestructureResponse {
  logId: string;
  errorCode: number;
  errorMsg: string;
  result: {
    layoutParsingResults: Array<{
      prunedResult: PagePrunedResult;
      markdown: {
        text: string;
        images: Record<string, string>;
      };
      outputImages: Record<string, string> | null;
    }>;
  };
}
