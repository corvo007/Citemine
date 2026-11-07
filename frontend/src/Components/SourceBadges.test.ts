import { describe, expect, it } from "vitest";
import { studyTagTone } from "./SourceBadges";

describe("studyTagTone", () => {
  it("colours human clinical designs and populations green", () => {
    for (const tag of ["临床 III 期", "临床 I/II 期", "RCT", "队列研究", "病例报告", "临床研究", "健康受试者", "实体瘤患者", "胶质母细胞瘤患者", "Phase II"])
      expect(studyTagTone(tag), tag).toBe("ok");
  });

  it("warns on animal and other preclinical evidence, preclinical included", () => {
    for (const tag of ["动物: 小鼠", "动物: 大鼠", "动物: 其他", "临床前", "F98胶质瘤模型", "xenograft"])
      expect(studyTagTone(tag), tag).toBe("warn");
  });

  it("marks bench and computational work without catching tumour names that contain 细胞", () => {
    for (const tag of ["体外细胞", "细胞系", "计算模拟", "in vitro"]) expect(studyTagTone(tag), tag).toBe("struct");
    expect(studyTagTone("胶质母细胞瘤患者")).toBe("ok");
  });

  it("keeps secondary literature grey and leaves anything else uncoloured", () => {
    expect(studyTagTone("综述")).toBe("neutral");
    expect(studyTagTone("Meta分析")).toBe("neutral");
    expect(studyTagTone("实体瘤")).toBe("outline");
  });
});
