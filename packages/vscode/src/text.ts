/** The configuration file with one rule turned off. Throws when the file is not a JSON object. */
export function turnOffRule(config: string | null, ruleId: string): string {
  const parsed: unknown = JSON.parse(config?.trim() || "{}");
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("Not a JSON object");
  const { rules = {}, ...rest } = parsed as { rules?: Record<string, string> };
  return `${JSON.stringify({ ...rest, rules: { ...rules, [ruleId]: "off" } }, null, 2)}\n`;
}

/** The JSON in a model's answer, with or without a Markdown code block around it. Null when there is none. */
export function findJson(answer: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n\s*```/.exec(answer)?.[1];
  const braces = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
  for (const candidate of [answer, fenced, braces]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next form.
    }
  }
  return null;
}

/**
 * The editor turns "[text](command:...)" in a message into a link that runs a command. Text from a server or
 * from a file must never do that.
 */
export function withoutLinks(text: string): string {
  return text.replaceAll("](", "] (");
}

/** One line of at most this many characters. Three dots show that the text goes on. */
export function shorten(text: string, most = 60): string {
  const characters = [...text.replace(/\s+/g, " ").trim()];
  if (characters.length <= most) return characters.join("");
  return `${characters
    .slice(0, most - 3)
    .join("")
    .trimEnd()}...`;
}

/** "a.md, b.md and 3 more" */
export function shortList(names: readonly string[], most = 5): string {
  if (names.length <= most) return names.join(", ");
  return `${names.slice(0, most).join(", ")} and ${names.length - most} more`;
}
