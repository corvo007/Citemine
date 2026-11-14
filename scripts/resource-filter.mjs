/**
 * Which files under resources/ a build copies. The discourse model's tokenizer fixture (7 MB) only checks a
 * delivered model (scripts/discourse-check-model.ts) and is not shipped; without models, nothing under
 * resources/models is.
 */
const CHECK_ONLY = ["/resources/models/discourse/tokenizer-fixture.jsonl"];

export function shipsResource(source, withModels = true) {
  const path = source.replace(/\\/g, "/");
  if (!withModels && path.includes("/resources/models")) return false;
  return !CHECK_ONLY.some((suffix) => path.endsWith(suffix));
}
