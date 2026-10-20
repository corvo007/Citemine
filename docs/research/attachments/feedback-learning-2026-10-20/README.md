# 反馈学习机制复现实验

对应[调研报告](../../2026-10-20-feedback-learning-asreview.md)第 5 节。原始结果于 2026-10-20 在 Apple M5、macOS 27.0.1、Python 3.12.14 上生成。

## 内容

- `replay.py`：以 scikit-learn 实现 ASReview main 固定快照 u5 的核心特征、权重和分类参数，比较四种反馈频率/排序策略。
- `results.json`：版本、数据校验值、逐次指标和实际检查顺序；可据此重新核算发现数。
- `summary.csv`：三个起点的汇总。
- `datasets.json`：本次唯一使用的数据 URL、综述来源、数据许可与 SHA-256。
- `requirements.txt`：研究脚本的直接依赖版本；完整 ASReview 应用不在此环境中安装。

## 复现

将本目录复制到独立研究目录，用 Python 3.12 创建虚拟环境后执行：

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 .venv/bin/python replay.py
```

缺少 CSV 时脚本会从 `datasets.json` 的已记录地址下载，并检查 SHA-256。源站内容变化导致 hash 不符时停止，不能静默替换样本。运行将重写所在目录的 `results.json` 和 `summary.csv`；请在副本中执行以保留原始归档。

数据来自 Bannach-Brown 等人的 2019 年动物抑郁模型综述，通过旧版 ASReview systematic-review-datasets 的 `metadata-v1-final` 分支获取。索引记载许可为 CC-BY Attribution 4.0 International，原始数据入口为 [Zenodo 151190](https://doi.org/10.5281/zenodo.151190)，论文为 [Bannach-Brown et al. 2019](https://doi.org/10.1186/s13643-019-0942-7)。完整作者、标题和下载地址见清单。原始文本不重复打包。

每次运行提供三个正例、三个负例作为已知起点；所有检查预算包含这六条。未选记录标签供模拟评分使用，不加入训练。该实验使用最终纳入标签，假定用户标签无误，且不包含寻找起点的成本。主实验只有一个数据集和三个种子，未测自动停止、神经表示、CiteMine 原排序或真实用户行为。

ASReview 参考源码为 [79d5682](https://github.com/asreview/asreview/tree/79d568212b2b0a78f9fd7be3c5117dfb890489f9)，Apache-2.0。本文脚本为机制复现；特征使用全固定池的未标注标题摘要，分类器只使用当前已选择记录。不同 scikit-learn 版本、求解器、线程和硬件可能影响耗时及个别排序。
