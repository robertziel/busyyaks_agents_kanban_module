// The words a component writes itself instead of taking them from a catalogue (lib/i18n.ts): a test runs this over
// every .tsx of a tree and expects nothing. It reads the source with the TypeScript compiler and reports, with
// file:line, any JSX text with a letter in it, a string literal (or a template's text) placed as a JSX child, and a
// literal in an attribute a person reads (title, aria-label, placeholder, alt, label, aria-description, aria-roledescription).
// Text inside <code>, <kbd> or <samp> is an identifier (a tool name, a key, a command): left alone.
// Not exported from index.ts (it loads the compiler): a host's test imports this file itself.
import ts from "typescript";

const READ_ATTRS = new Set([
  "title",
  "aria-label",
  "placeholder",
  "alt",
  "label",
  "aria-description",
  "aria-roledescription",
]);
const CODE_TAGS = new Set(["code", "kbd", "samp"]);
const LETTER = /\p{L}/u;

function tagName(el: ts.JsxElement | ts.JsxSelfClosingElement): string {
  const tag = ts.isJsxElement(el) ? el.openingElement.tagName : el.tagName;
  return tag.getText();
}

function insideCode(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent)
    if ((ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p)) && CODE_TAGS.has(tagName(p))) return true;
  return false;
}

export function untranslated(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const report = (node: ts.Node, text: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    out.push(`${file}:${line + 1} ${JSON.stringify(text.trim().slice(0, 60))}`);
  };
  const literalText = (e: ts.Expression): string | null => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isTemplateExpression(e)) return [e.head.text, ...e.templateSpans.map((s) => s.literal.text)].join(" ");
    if (ts.isConditionalExpression(e))
      return [literalText(e.whenTrue), literalText(e.whenFalse)].filter((x) => x != null).join(" ");
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.BarBarToken) return literalText(e.right);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
      return literalText(e.right);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
      return literalText(e.right);
    if (ts.isParenthesizedExpression(e)) return literalText(e.expression);
    return null;
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && LETTER.test(node.text) && !insideCode(node)) report(node, node.text);
    else if (ts.isJsxExpression(node) && node.expression && ts.isJsxElement(node.parent) && !insideCode(node)) {
      const s = literalText(node.expression);
      if (s && LETTER.test(s)) report(node, s);
    } else if (ts.isJsxAttribute(node) && READ_ATTRS.has(node.name.getText()) && node.initializer) {
      const init = node.initializer;
      const s = ts.isStringLiteral(init)
        ? init.text
        : ts.isJsxExpression(init) && init.expression
          ? literalText(init.expression)
          : null;
      if (s && LETTER.test(s)) report(node, s);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}
