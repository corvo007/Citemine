import { isLikelyHeading, isNonEvidenceSection, isReferenceContent } from "@/Lib/ChunkFilter";

const tests = [
  "米尔贝肟对犬、猫恶丝虫的感染都能起到预防和治疗效果",
  "米尔贝肟对鞭虫有良好的治疗效果。对犬自然感染鞭虫成虫治疗有效率为97%-100%",
  "表 2.2 仪器和设备 Table 2.2 Instruments and equipment",
  "3.4 Methods and materials",
  "第四章 关键质量指标建立及检测方法验证",
  "浙江大学硕士学位论文第四章关键质量指标建立及检测方法验证",
  "结论：三批中试样品含量均匀度结果均符合规定",
  "对米尔贝肟咀嚼片进行空白辅料干扰试验，结果见图 4.1、图 4.2 和图 4.3",
  "由表 4.26 可看出，该溶液在 52 小时内稳定性较好",
  "Polymeric nanoparticles for drug delivery",
  "The IC50 was 4.2 nM",
  "Smith J, Doe A. Title. J Pharm. 2020;580:123-456. doi:10.1234/test",
];

for (const t of tests) {
  const h = isLikelyHeading(t);
  const ne = isNonEvidenceSection(t);
  const ref = isReferenceContent(t);
  const status = h ? "heading" : ne ? "non-evidence" : ref ? "reference" : "KEPT";
  console.log(`${status.padEnd(12)} | ${String(t.length).padStart(3)}c | ${t.slice(0, 80)}`);
}
process.exit(0);
