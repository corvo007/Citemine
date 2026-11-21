/**
 * Turn straight double quotes in Chinese prose into paired “” quotes. Purely typographic: a line is
 * changed only when its straight quotes pair up, and table rows and Markdown links are left alone.
 */
export function pairStraightQuotes(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const count = line.split('"').length - 1;
      if (count === 0 || count % 2 !== 0) return line;
      if (line.trimStart().startsWith("|") || line.includes("](")) return line;
      let open = true;
      return line.replace(/"/gu, () => {
        const mark = open ? "“" : "”";
        open = !open;
        return mark;
      });
    })
    .join("\n");
}
