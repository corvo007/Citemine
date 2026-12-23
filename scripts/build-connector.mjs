import { build } from "esbuild";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
await build({
  entryPoints: ["extensions/citemine-connector/articleParser.mjs"],
  outfile: "extensions/citemine-connector/htmlParser.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "CiteMineHTML",
  target: "chrome128",
  // Emit escaped newlines in dependency strings for whitespace-clean generated code.
  supported: { "template-literal": false },
  minify: true,
  legalComments: "eof",
});

await build({
  entryPoints: ["extensions/citemine-connector/wengineCipher.mjs"],
  outfile: "extensions/citemine-connector/wengineCipher.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "CiteMineWengine",
  target: "chrome128",
  minify: true,
  legalComments: "eof",
});

// Keep dependency notices with the redistributed local parser bundle.
const packages = [
  "linkedom",
  "htmlparser2",
  "html-escaper",
  "css-select",
  "cssom",
  "uhyphen",
  "domutils",
  "domhandler",
  "domelementtype",
  "entities",
  "css-what",
  "nth-check",
  "boolbase",
];
const notices = packages.map((name) => {
  const root = `node_modules/${name}`;
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, "utf8"));
  const file = readdirSync(root).find((x) => /^(license|copying)(\.|$)/i.test(x));
  return `${name} ${pkg.version} (${pkg.license})\n${file ? readFileSync(`${root}/${file}`, "utf8") : JSON.stringify(pkg.author || pkg.contributors)}`;
});
writeFileSync("extensions/citemine-connector/HTML_PARSER_LICENSES.txt", notices.join("\n\n"));
