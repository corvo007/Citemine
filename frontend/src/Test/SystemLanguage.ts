// The suite reads the interface in Chinese: the system language of a Chinese researcher, which the
// interface follows when no language was chosen (Lib/I18n). jsdom reports en-US. Imported before the i18n setup.
Object.defineProperty(navigator, "languages", { value: ["zh-CN", "en"], configurable: true });
