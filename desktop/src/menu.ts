import { Menu, type MenuItemConstructorOptions } from "electron";

export type ShellLanguage = "zh" | "en";

/** The page keeps its language under this key (frontend/src/Lib/I18n/index.ts). */
export const PAGE_LANGUAGE_KEY = "citemine.lang";

/** The page's saved language, else its default (Chinese), so menus and page read the same. */
export function shellLanguage(saved: unknown): ShellLanguage {
  return saved === "en" ? "en" : "zh";
}

const LABELS = {
  zh: {
    about: "关于 CiteMine",
    services: "服务",
    hide: "隐藏 CiteMine",
    hideOthers: "隐藏其他",
    showAll: "全部显示",
    quit: "退出 CiteMine",
    file: "文件",
    closeWindow: "关闭窗口",
    edit: "编辑",
    undo: "撤销",
    redo: "重做",
    cut: "剪切",
    copy: "复制",
    paste: "粘贴",
    selectAll: "全选",
    view: "显示",
    reload: "重新加载",
    devTools: "开发者工具",
    actualSize: "实际大小",
    zoomIn: "放大",
    zoomOut: "缩小",
    fullScreen: "切换全屏",
    window: "窗口",
    minimize: "最小化",
    zoom: "缩放",
    front: "前置全部窗口",
  },
  en: {
    about: "About CiteMine",
    services: "Services",
    hide: "Hide CiteMine",
    hideOthers: "Hide Others",
    showAll: "Show All",
    quit: "Quit CiteMine",
    file: "File",
    closeWindow: "Close Window",
    edit: "Edit",
    undo: "Undo",
    redo: "Redo",
    cut: "Cut",
    copy: "Copy",
    paste: "Paste",
    selectAll: "Select All",
    view: "View",
    reload: "Reload",
    devTools: "Developer Tools",
    actualSize: "Actual Size",
    zoomIn: "Zoom In",
    zoomOut: "Zoom Out",
    fullScreen: "Toggle Full Screen",
    window: "Window",
    minimize: "Minimize",
    zoom: "Zoom",
    front: "Bring All to Front",
  },
} as const;

/** The application menu with labels of its own: Electron's role menus name themselves in English only. */
export function applicationMenu(language: ShellLanguage): Menu {
  const l = LABELS[language];
  const mac = process.platform === "darwin";
  const separator: MenuItemConstructorOptions = { type: "separator" };
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: "CiteMine",
            submenu: [
              { role: "about", label: l.about },
              separator,
              { role: "services", label: l.services },
              separator,
              { role: "hide", label: l.hide },
              { role: "hideOthers", label: l.hideOthers },
              { role: "unhide", label: l.showAll },
              separator,
              { role: "quit", label: l.quit },
            ] satisfies MenuItemConstructorOptions[],
          },
        ]
      : []),
    { label: l.file, submenu: [mac ? { role: "close", label: l.closeWindow } : { role: "quit", label: l.quit }] },
    {
      label: l.edit,
      submenu: [
        { role: "undo", label: l.undo },
        { role: "redo", label: l.redo },
        separator,
        { role: "cut", label: l.cut },
        { role: "copy", label: l.copy },
        { role: "paste", label: l.paste },
        { role: "selectAll", label: l.selectAll },
      ],
    },
    {
      label: l.view,
      submenu: [
        { role: "reload", label: l.reload },
        { role: "toggleDevTools", label: l.devTools },
        separator,
        { role: "resetZoom", label: l.actualSize },
        { role: "zoomIn", label: l.zoomIn },
        { role: "zoomOut", label: l.zoomOut },
        separator,
        { role: "togglefullscreen", label: l.fullScreen },
      ],
    },
    {
      label: l.window,
      submenu: [
        { role: "minimize", label: l.minimize },
        { role: "zoom", label: l.zoom },
        ...(mac ? [separator, { role: "front" as const, label: l.front }] : [{ role: "close" as const, label: l.closeWindow }]),
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}
