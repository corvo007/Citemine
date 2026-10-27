# 报告图片浮窗预览

日期：2026-10-27。状态：已实现。

## 需求与选型

DR 报告中的时间线、流程图和普通图片受正文宽度限制，需要点击打开浮窗并缩放、拖动查看。

| 已有能力 / 候选 | 浮窗 | 缩放与拖动 | 接入成本 |
| --- | --- | --- | --- |
| 现有 Markdown / MermaidFigure | 无 | 无 | 原有正文渲染 |
| 现有 Radix Dialog | 有 | 无 | 需自行实现图片手势 |
| react-photo-view | 有 | 有 | 需要适配触发器和工具栏 |
| yet-another-react-lightbox + Zoom | 有 | 有 | 内置工具栏、键盘、滚轮及触摸手势 |

采用 `yet-another-react-lightbox@3.32.2`（MIT），使用 Zoom 插件。原有 Dialog 没有图片缩放与拖动能力，增加这个依赖直接满足用户要求。
官方依据：[组件 API](https://yet-another-react-lightbox.com/documentation)、[Zoom API](https://yet-another-react-lightbox.com/plugins/zoom)；于 2026-10-27 核对。

## 实现

- `ImagePreview` 复用正文中的 figure / img 作为触发器，支持点击、Enter 和空格；浮窗打开后提供缩放按钮、滚轮缩放、拖动、触摸手势及 Esc / 遮罩关闭。
- `MermaidFigure` 在打开时将已由 Mermaid strict 模式生成的 SVG 序列化为独立矢量图片，保留 viewBox 尺寸和 HTML 标签。缩放不栅格化，正文图形继续使用原来的渲染结果。
- `Markdown` 的普通图片使用同一组件。预览数据及浮窗在点击时创建，关闭时卸载；不提前为全部图片复制 SVG。
- 按现有中英文设置显示操作标签，工具栏加深色底保证放大白底图后仍可识别。

## 验证

- 以 `14939bb` 为基线、仅加入此次改动的独立副本：生产构建、改动文件 ESLint、33 个测试文件 / 105 项现有前端测试通过。
- 在真实 PG–B₄C 报告中检查截图所示时间线与带 HTML 标签的纵向流程图：图片加载成功、文字完整，按钮缩放和键盘打开 / Esc 关闭可用。
- 独立浏览器页使用同一 Markdown 组件加载普通 PNG：空格键打开、按钮缩放、拖动平移、滚轮缩放、Esc 关闭及焦点返回原图均已验证。
- 主目录同期存在其他会话的改动，独立副本用于排除其构建中间状态。

## 下一步

本次范围已完成；无新增后端接口、报告内容或数据迁移。
