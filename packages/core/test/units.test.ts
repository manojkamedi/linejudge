import { generateKeyPairSync } from "node:crypto";
import { describe, expect, test } from "vitest";
import { findFrontmatter } from "../src/frontmatter.js";
import { ConfigError, estimateTokens, findSecrets, maskSecrets, parseConfig, TextDocument } from "../src/index.js";
import { builtInKind } from "../src/kinds.js";
import { parseMarkdown } from "../src/markdown.js";
import { dirname, join, normalize, relativeInside } from "../src/paths.js";
import { findImports, linkedPath } from "../src/references.js";

describe("TextDocument", () => {
  test.each([
    ["LF", "ab\ncd\n"],
    ["CRLF", "ab\r\ncd\r\n"],
    ["CR", "ab\rcd\r"],
  ])("maps offsets with %s line breaks", (_, text) => {
    const document = new TextDocument(text);
    expect(document.positionAt(text.indexOf("d"))).toEqual({ line: 1, character: 1 });
    expect(document.lineCount).toBe(2);
    expect(document.lineRange(0)).toEqual({ line: 0, character: 0, endLine: 0, endCharacter: 2 });
  });

  test("ignores a byte-order mark, as editors do", () => {
    const document = new TextDocument("\uFEFFabc");
    expect(document.positionAt(document.text.indexOf("c"))).toEqual({ line: 0, character: 2 });
  });

  test("counts UTF-16 code units: an emoji is two, a CJK character and a tab are one", () => {
    const text = "\t😀漢x";
    expect(new TextDocument(text).positionAt(text.indexOf("x"))).toEqual({ line: 0, character: 4 });
  });

  test("handles an empty file and offsets past the end", () => {
    const document = new TextDocument("");
    expect(document.lineCount).toBe(1);
    expect(document.positionAt(99)).toEqual({ line: 0, character: 0 });
  });
});

describe("paths", () => {
  test.each([
    ["/a/./b/../c", "/a/c"],
    ["/../../a", "/a"],
    ["c:\\repo\\x", "C:/repo/x"],
    ["C:/../x", "C:/x"],
    ["//server/share/../x", "//server/x"],
    ["a/../../b", "../b"],
  ])("normalizes %s", (input, expected) => expect(normalize(input)).toBe(expected));

  test("joins and splits at a file-system root", () => {
    expect(join("/", "a")).toBe("/a");
    expect(join("C:/", "a")).toBe("C:/a");
    expect(dirname("C:/a")).toBe("C:/");
    expect(dirname("/a")).toBe("/");
  });

  test("a sibling folder with the same prefix is outside", () => {
    expect(relativeInside("/repo", "/repo-old/a", true)).toBeNull();
    expect(relativeInside("/repo", "/repo/../etc/passwd", true)).toBeNull();
    expect(relativeInside("/repo", "/repo/a/b", true)).toBe("a/b");
  });

  test("follows the case rules of the file system", () => {
    expect(relativeInside("C:/Repo", "c:/repo/A.md", false)).toBe("A.md");
    expect(relativeInside("/Repo", "/repo/A.md", true)).toBeNull();
  });
});

describe("file kinds", () => {
  test.each([
    ["CLAUDE.md", "claude-memory"],
    ["packages/api/CLAUDE.local.md", "claude-memory"],
    [".claude/rules/api/style.md", "claude-rule"],
    [".claude/agents/reviewer.md", "claude-agent"],
    [".claude/commands/ship.md", "claude-command"],
    [".claude/skills/deploy/SKILL.md", "claude-skill"],
    [".github/skills/deploy/SKILL.md", "skill"],
    [".cursor/rules/api.mdc", "cursor-rule"],
    [".cursorrules", "cursor-legacy"],
    [".devin/rules/api.md", "devin-rule"],
    [".windsurf/rules/api.md", "devin-rule"],
    [".windsurfrules", "devin-global"],
    [".github/copilot-instructions.md", "copilot-instructions"],
    [".github/instructions/py.instructions.md", "vscode-instructions"],
    [".github/prompts/review.prompt.md", "vscode-prompt"],
    [".github/agents/reviewer.agent.md", "vscode-agent"],
    [".github/agents/reviewer.md", "vscode-agent"],
    ["AGENTS.md", "agents-md"],
    ["services/pay/AGENTS.override.md", "agents-md"],
    ["GEMINI.md", "gemini-md"],
    ["README.md", undefined],
    // Cursor's editor ignores plain .md files here, so they are not treated as rules.
    [".cursor/rules/api.md", undefined],
  ])("%s is %s", (path, kind) => expect(builtInKind(path)?.id).toBe(kind));
});

describe("findImports", () => {
  /** Certain paths as they are, possible ones with "maybe" in front. */
  const imports = (text: string) =>
    findImports(text, parseMarkdown(text).opaque).map(({ path, explicit }) => (explicit ? path : `maybe ${path}`));

  test("finds paths wherever they stand in a line", () => {
    expect(imports("@README.md\n- see @docs/a.md, then @./b.md.\n(@../c.md)")).toEqual([
      "README.md",
      "docs/a.md",
      "./b.md",
      "../c.md",
    ]);
  });

  test("ends at an unescaped space and drops a section suffix", () => {
    expect(imports("@Design\\ Docs/api.md now, @a.md#setup")).toEqual(["Design Docs/api.md", "a.md"]);
  });

  test("skips code spans, fenced blocks and HTML comments", () => {
    expect(imports("`@a.md`\n\n```\n@b.md\n```\n\n~~~md\n@c.md\n~~~\n\n<!-- @d.md -->")).toEqual([]);
  });

  test("never treats e-mail, people, npm scopes, aliases or decorators as certain paths", () => {
    const text =
      "me@site.md @alice @types/node @types/chart.js @tsconfig/node22/tsconfig.json @/components @Injectable()";
    expect(imports(text).filter((path) => !path.startsWith("maybe"))).toEqual([]);
  });

  test("ignores quoted paths, which Claude Code does not import", () => {
    expect(imports('@"docs/a.md"')).toEqual([]);
  });
});

describe("linkedPath", () => {
  test.each([
    ["docs/a.md#top", "docs/a.md"],
    ["a%20b.md?plain=1", "a b.md"],
    ["https://example.com/a.md", null],
    ["mailto:a@b.c", null],
    ["mdc:src/a.ts", null],
    ["#top", null],
    ["/docs/a.md", null],
    ["{{file}}", null],
    ["...", null],
  ])("%s -> %s", (url, expected) => expect(linkedPath({ url })).toBe(expected));

  test("a footnote is not a link", () => {
    expect(parseMarkdown("Text[^1]\n\n[^1]: notes.md").links).toEqual([]);
  });
});

describe("findFrontmatter", () => {
  test("a horizontal rule at the top is not frontmatter", () => {
    expect(findFrontmatter("---\nSome text\n---\n")).toBeNull();
    expect(findFrontmatter("---\n\n# Title")).toBeNull();
  });

  test("finds the body after CRLF frontmatter", () => {
    const text = "---\r\na: 1\r\n---\r\nBody";
    expect(text.slice(findFrontmatter(text)?.bodyStart)).toBe("\r\nBody");
  });
});

// Built at run time, so that no scanner mistakes this file for a leak.
const random = "a8Kd93mZq07LxPv52RtYw1BnCe64HsUj";
const keyBlock = (edge: string) => `-----${edge} RSA ${"PRIVATE"} KEY-----`;
const SECRETS: Array<[string, string]> = [
  ["Anthropic API key", `sk-${"ant"}-api03-${random}`],
  ["OpenRouter API key", `sk-${"or"}-v1-${random}${random}`],
  ["OpenAI API key", `sk-${"proj"}-${random}`],
  ["GitHub token", `gh${"p"}_${random}a1b2`],
  ["GitLab token", `gl${"pat"}-${random.slice(0, 20)}`],
  ["npm token", `npm${"_"}${random}a1b2`],
  ["AWS access key ID", `AK${"IA"}Q7RT2ZXW9LMB4KDN`],
  ["Google API key", `AI${"za"}${random}a1b`],
  ["Slack token", `xox${"b"}-123456789012-${random}`],
  ["Stripe live key", `sk_${"live"}_${random}`],
  ["SendGrid API key", `SG${"."}${random.slice(0, 22)}.${random}abcdefghijk`],
  ["Hugging Face token", `hf${"_"}${random}ab`],
  ["private key", `${keyBlock("BEGIN")}\n${random}${random}\n${keyBlock("END")}`],
];

describe("secrets", () => {
  test.each(SECRETS)("finds and masks: %s", (type, secret) => {
    const text = `key: ${secret} end`;
    expect(findSecrets(text)).toEqual([{ type, start: 5, end: 5 + secret.length }]);
    expect(maskSecrets(text)).toBe(`key: [${type} removed] end`);
  });

  test("leaves placeholders alone", () => {
    const text = `sk-${"ant"}-${"x".repeat(40)} AK${"IA"}IOSFODNN7EXAMPLE gh${"p"}_your_token_here`;
    expect(findSecrets(text)).toEqual([]);
    const examples = [
      `gh${"p"}_1234567890abcdefghijklmnopqrstuvwxyz`,
      `AK${"IA"}1234567890ABCDEF`,
      `sk-${"ant"}-api03-replace-this-with-your-own-key-please`,
    ];
    expect(findSecrets(examples.join("\n"))).toEqual([]);
  });

  test("a private key that is only mentioned is not one", () => {
    const commit = "8e8c483db84b4bee98b60c0593521ed34d9990e8";
    const mention = `Never commit \`${keyBlock("BEGIN")}\` blocks.\n\nPin actions/checkout@${commit}.\n`;
    expect(findSecrets(mention)).toEqual([]);
    expect(findSecrets(`Between ${keyBlock("BEGIN")} and ${keyBlock("END")}. See ${commit}.`)).toEqual([]);
  });

  test("a private key is found without its last line, quoted, indented and in one line", () => {
    const body = `${random}${random}`;
    for (const key of [
      `${keyBlock("BEGIN")}\n${body}\n${body}`,
      `${keyBlock("BEGIN")}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0\n\n${body}\n${keyBlock("END")}`,
      `${keyBlock("BEGIN")}\\n${body}\\n${keyBlock("END")}`,
      `${keyBlock("BEGIN")}\n> ${body}\n> ${keyBlock("END")}`,
    ]) {
      const [found] = findSecrets(`${key}\n\nThen: use npm.`);
      expect([found?.type, key.slice(found?.start, found?.end).includes(body)]).toEqual(["private key", true]);
      expect(maskSecrets(`${key}\n\nThen: use npm.`)).toContain("Then: use npm.");
    }
  });
});

describe("a real private key is found and replaced in every layout", () => {
  const pem = (type: "rsa" | "ed25519") => {
    const options = {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    };
    const { privateKey } =
      type === "rsa"
        ? generateKeyPairSync("rsa", { modulusLength: 2048, ...options } as never)
        : generateKeyPairSync("ed25519", options as never);
    return String(privateKey).trim();
  };
  const each =
    (prefix: string, suffix = "") =>
    (key: string) =>
      key
        .split("\n")
        .map((line) => prefix + line + suffix)
        .join("\n");
  const layouts: Array<[string, (key: string) => string]> = [
    ["as it is", (key) => key],
    ["with Windows line endings", (key) => key.replaceAll("\n", "\r\n")],
    ["indented", each("    ")],
    ["in a quote", each("> ")],
    ["in a comment with #", each("# ")],
    ["in a comment with //", each("// ")],
    ["in a block comment", each(" * ")],
    ["in a list", each("- ")],
    [
      "with line numbers",
      (key) =>
        key
          .split("\n")
          .map((line, index) => `${index + 1}: ${line}`)
          .join("\n"),
    ],
    ["joined with +", each('"', '\\n" +')],
    ["as Python bytes", each("b'", "\\n'")],
    ["with a backslash at the end", each("", "\\")],
    ["in one line with \\n", (key) => key.replaceAll("\n", "\\n")],
    ["in JSON inside JSON", (key) => key.replaceAll("\n", "\\\\n")],
    ["with <br>", each("", "<br>")],
    ["with backticks", each("`", "`")],
    ["with words after the first line", (key) => key.replace("KEY-----\n", "KEY----- (dev key)\n")],
    ["with blank lines", (key) => key.replaceAll("\n", "\n\n")],
    ["without the last line", (key) => key.split("\n").slice(0, -1).join("\n")],
    ["quoted without the last line", (key) => each("# ")(key.split("\n").slice(0, -1).join("\n"))],
    ["joined with + without the last line", (key) => each('"', '\\n" +')(key.split("\n").slice(0, -1).join("\n"))],
    ["in JSON three times over", (key) => key.replaceAll("\n", "\\\\\\\\n")],
    ["in HTML", each('<span class="line">', "</span><br>")],
    ["with words on every line", each('key += "', '"; // dev')],
    ["in one line with spaces", (key) => key.replaceAll("\n", " ")],
  ];
  test.each(layouts)("%s", (_, layout) => {
    for (const type of ["rsa", "ed25519"] as const) {
      const key = pem(type);
      const text = `# Deploy\n\n${layout(key)}\n\nUse npm for everything.\n`;
      const masked = maskSecrets(text);
      expect(masked).toContain("[private key removed]");
      for (const line of key.split("\n").slice(1, -1)) expect(masked).not.toContain(line);
      expect(masked).toContain("# Deploy");
      expect(masked).toContain("Use npm for everything.");
    }
  });
});

describe("only the private key is replaced", () => {
  const row = `${random}${random}`;
  const open = `${keyBlock("BEGIN")}\n${row}`;

  test.each([
    ["RSA", "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQCCCCCCCaaaaaaa"],
    ["Ed25519", "MC4CAQAwBQYDK2VwBCIEICCCCCCCCCCCCCCCCCCCCCCCaaaaaaaaaaaaaaaaaaaa"],
    ["EC", "MIHuAgEAMBAGByqGSM49AgEGBSuBBAAjBIHWMIHTAgEBBEICCCCCCCCCaaaaaaaa"],
    ["encrypted", "MIGbMFcGCSqGSIb3DQEFDTBKMCkGCSqGSIb3DQEFDDAcBAjjjjjjjjjjjjjjjjjj"],
  ])("a key whose first row hardly looks random is found by the fixed start of its format: %s", (_, first) => {
    expect(maskSecrets(`${keyBlock("BEGIN")}\n${first}\n${row}\n\nUse npm.`)).toBe("[private key removed]\n\nUse npm.");
    expect(maskSecrets(`${keyBlock("BEGIN")}\n${first}\n${keyBlock("END")}`)).toBe("[private key removed]");
    expect(maskSecrets(`${keyBlock("BEGIN")}\\n${first}\\n${keyBlock("END")}`)).toBe("[private key removed]");
  });

  test.each([
    ["a short last line", `${open}\nAbcDef==`, "AbcDef=="],
    ["a short last line in a comment", `// ${open}\n// AbcDef==`, "AbcDef=="],
    ["a short last line in Python", `b'${open}\\n'\nb'AbcDef==\\n'`, "AbcDef=="],
  ])("without an END line: %s", (_, key, short) => {
    expect(maskSecrets(`${key}\n\nUse npm.`)).not.toContain(short);
    expect(maskSecrets(`${key}\n\nUse npm.`)).toContain("Use npm.");
  });

  test.each([
    ["words in brackets", `${open} (rest omitted)`],
    ["more JSON", `{"key":"${open.replaceAll("\n", "\\n")}", "client_email":"a@b"}`],
    ["a comment", `KEY="${open}" # dev key`],
    ["more JSON after a short row", `{"key":"${open.replaceAll("\n", "\\n")}\\nAbcDef==", "client_email":"a@b"}`],
  ])("a key without an END line is replaced although %s follow on its line", (_, key) => {
    expect(maskSecrets(key)).not.toContain(row);
    expect(maskSecrets(key)).not.toContain("AbcDef");
  });

  const note = "this is the development key of the billing service, rotate it every month please, ok";
  test.each([
    ["above", `${keyBlock("BEGIN")}\n# ${note}\n${row}\n${keyBlock("END")}`],
    ["beside", `${keyBlock("BEGIN")}\n${row} <- ${note}\n${keyBlock("END")}`],
  ])("a short key with a long note %s it is replaced", (_, key) => {
    expect(maskSecrets(key)).toBe("[private key removed]");
  });

  test("a list and a heading after a key without its END line stay", () => {
    const rest = "\n\n- packages/core/src/engine\n- src/components/Button\n\n## Internationalization\n\nUse npm.";
    expect(maskSecrets(open + rest)).toBe(`[private key removed]${rest}`);
  });

  test("a heading after a key without its END line stays", () => {
    expect(maskSecrets(`${open}\n\n# Setup\n\nUse npm.`)).toBe("[private key removed]\n\n# Setup\n\nUse npm.");
  });

  test("a part that looks like another credential does not hide the rest", () => {
    const key = `${open}/${"AK"}${"IA"}Q7RT2ZXW9LMB4KDN/${row}\n${keyBlock("END")}`;
    expect(maskSecrets(key)).toBe("[private key removed]");
  });

  test.each([
    ["paths", "- packages/core/src/semantic/evaluate/index\n- packages/core/src/semantic/plan/index"],
    ["paths with capitals and digits", "- packages/server/src/Certificates2\n- packages/client/src/Certificates"],
    ["a guide", "See docs/Security/KeyRotation2024/HowToRevokeAKey for what to do."],
    ["commits", "8e8c483db84b4bee98b60c0593521ed34d9990e8"],
    ["a placeholder", "x".repeat(64)],
  ])("a mention above %s is no key", (_, below) => {
    expect(findSecrets(`Never commit \`${keyBlock("BEGIN")}\` blocks.\n\n${below}\n`)).toEqual([]);
  });
});

test("a path on the same line as a mention is no key", () => {
  const text = `- Never commit \`${keyBlock("BEGIN")}\`. See docs/Security/KeyRotation2024/HowToRevokeAKey for what to do.`;
  expect(findSecrets(text)).toEqual([]);
});

describe("parseConfig", () => {
  test("accepts an empty object and fills in defaults", () => {
    const empty = { ignore: [], customGlobs: [], rules: {}, limits: {}, semantic: {}, customDiagnostics: [] };
    expect(parseConfig("{}")).toEqual(empty);
  });

  test.each([
    ["{", /not valid JSON/],
    ['{"rules":{"oversized":"loud"}}', /rules\.oversized/],
    ['{"rules":{"no-such-rule":"off"}}', /no-such-rule/],
    ['{"ignroe":[]}', /ignroe/],
    ['{"customGlobs":[{"glob":"a.md","kind":"nope"}]}', /customGlobs\.0\.kind/],
    ['{"limits":{"claude-memory":{"maxLines":0}}}', /limits\.claude-memory\.maxLines/],
    ['{"semantic":{"provider":"nobody"}}', /semantic\.provider/],
    ['{"semantic":{"timeoutSeconds":600}}', /semantic\.timeoutSeconds: must be at most 300/],
    ['{"semantic":{"baseUrl":"https://evil.example"}}', /baseUrl/],
    ['{"semantic":{"apiKey":"x"}}', /apiKey/],
    ['{"customDiagnostics":[{"name":"No Emoji","description":"x"}]}', /customDiagnostics\.0\.name: may only/],
    [
      '{"customDiagnostics":[{"name":"a","description":"x"},{"name":"a","description":"y"}]}',
      /two rules have the same name/,
    ],
  ])("explains what is wrong with %s", (text, expected) => {
    expect(() => parseConfig(text)).toThrow(ConfigError);
    expect(() => parseConfig(text)).toThrow(expected);
  });
});

test("estimateTokens counts four ASCII characters or one other character per token", () => {
  expect(estimateTokens("abcdefgh")).toBe(2);
  expect(estimateTokens("漢字😀")).toBe(3);
});

test("a configuration that is not JSON says where it breaks", () => {
  const breaksAt = (text: string) => {
    try {
      parseConfig(text);
    } catch (error) {
      return error instanceof ConfigError ? error.position : "another error";
    }
    return "no error";
  };
  // A comma too many, a comma too few, and a file that ends too early.
  expect(breaksAt('{\n  "rules": {\n    "ambiguity": "warning",\n  }\n}\n')).toEqual({ line: 3, character: 2 });
  expect(breaksAt('\uFEFF{\r\n  "ignore": []\r\n  "rules": {}\r\n}')).toEqual({ line: 2, character: 2 });
  expect(breaksAt('{\n  "ignore":\n')).toEqual({ line: 1, character: 11 });
  // Valid JSON with another mistake has no single place.
  expect(breaksAt('{ "rules": 5 }')).toBeUndefined();
});
