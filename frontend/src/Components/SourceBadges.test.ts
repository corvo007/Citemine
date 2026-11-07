import { describe, expect, it } from "vitest";
import { studyTagTone } from "./SourceBadges";

describe("studyTagTone", () => {
  it("colours human clinical designs and populations green", () => {
    for (const tag of ["临床 III 期", "临床 I/II 期", "RCT", "队列研究", "病例报告", "临床研究", "健康受试者", "实体瘤患者", "胶质母细胞瘤患者", "Phase II"])
      expect(studyTagTone(tag), tag).toBe("ok");
  });

  it("warns on animal and other preclinical evidence, preclinical included", () => {
    for (const tag of ["动物: 小鼠", "小鼠模型", "临床前", "F98胶质瘤模型", "帕金森病模型", "mouse model", "xenograft"])
      expect(studyTagTone(tag), tag).toBe("warn");
  });

  it("marks bench and computational work without catching tumour names that contain 细胞", () => {
    for (const tag of ["体外细胞", "体外细胞实验", "细胞系", "计算模拟", "in vitro", "cell culture"]) expect(studyTagTone(tag), tag).toBe("struct");
    expect(studyTagTone("胶质母细胞瘤患者")).toBe("ok");
  });

  it("keeps secondary literature grey and leaves anything else uncoloured", () => {
    for (const tag of ["综述", "系统综述", "Meta分析", "文献转述", "cited findings"]) expect(studyTagTone(tag), tag).toBe("neutral");
    for (const tag of ["实体瘤", "fMRI 实验", "面板调查", "benchmark"]) expect(studyTagTone(tag), tag).toBe("outline");
  });

  it("does not read a statistical or language model as an animal", () => {
    for (const tag of ["大语言模型", "联立方程模型", "神经认知模型"]) expect(studyTagTone(tag), tag).toBe("outline");
  });
});
