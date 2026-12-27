/** A LanceDB filter `column IN (...)` over string values, each quoted as an SQL literal. */
export function lanceInFilter(column: string, values: readonly string[]): string {
  return `${column} IN (${values.map((value) => `'${value.replace(/'/g, "''")}'`).join(",")})`;
}
