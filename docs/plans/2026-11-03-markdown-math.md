# 前端 LaTeX 公式显示

## 原因与选择

用户报告快搜 BNCT 回答中的 `$^{10}\text{B}$`、`$\alpha$`、`$^{7}\text{Li}$` 原样显示。
共用 `Markdown` 组件只有 GFM / 中文标点扩展，缺少数学语法解析及排版。
在已有 react-markdown / unified 管线上增加 remark-math + rehype-katex，复用标准解析器。
KaTeX CSS 与字体跟随 Vite 本地打包；无需外部 CDN 或后端生成请求。

## 实现

- `$…$` 行内公式、独立行 `$$…$$` 块级公式及 `math` 代码围栏。
- 快搜回答、DR 报告、追问、研究笔记等共用 Markdown 的页面同时生效。
- 引用替换跳过 KaTeX 子树与代码，公式中的 `[1]` 不生成引用按钮。
- 标题读取 KaTeX 的原始 TeX annotation 一次，保持与报告目录的 slug 对齐。
- 超宽块级公式在自身区域横向滚动；未闭合 / 非法公式不使页面崩溃。
- Markdown 数据及历史记录保持原始内容；HTML / Word 导出仍沿原有导出管线处理。

## 当前状态与验证

2026-11-03 已完成，生产前端已通过 `stageFrontend` 更新到本机 :3000 的静态资源目录。
此次只更新前端资源，无需重启守护进程。

- 62 个测试文件、238 项前端测试全部通过；新增 5 项公式集成测试。
- 前端类型检查、改动文件 ESLint、前端生产构建、`git diff --check` 通过。
- Edge 打开原记录 `q-1793690741302-z1bdqm`：5 处公式均渲染，错误节点 0，公式内引用按钮 0，本地字体加载成功。
- 实际页面目视确认 ¹⁰B、α、⁷Li 与相邻引用正常显示；另两处为 ¹⁰B₄C 和 ¹⁸F。
- 构建仍提示原有 `::highlight` CSS 兼容及大 chunk 警告，未导致失败。

## 下一步

本项无待完成工作。浏览器已打开的旧页面刷新后使用新资源；安装包未重新制作。

参考：[remark-math](https://github.com/remarkjs/remark-math/tree/main/packages/remark-math)、[rehype-katex](https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex)。
