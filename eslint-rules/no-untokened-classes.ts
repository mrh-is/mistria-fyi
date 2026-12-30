// Keep app-authored Tailwind classes on the design tokens in src/app.css. This rule inspects
// Svelte class attributes (including expressions) and class: directives, where Stylelint cannot.

import type { Rule } from "eslint";
import type { AST } from "svelte-eslint-parser";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { hasText } from "#lib/utils/has-text.ts";

type Expression = AST.SvelteMustacheTagText["expression"];

interface ClassText {
  readonly loc: DeepReadonly<AST.SourceLocation> | null | undefined;
  readonly text: string;
}

const PALETTE_HUES =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";
const PALETTE_CLASS = new RegExp(
  `(?:^|:)(?:bg|text|border|ring|outline|fill|stroke|decoration|from|via|to)-(?:${PALETTE_HUES})-(?:50|[1-9]00|950)(?:/\\d{1,3})?$`,
  "u",
);
const ARBITRARY_FONT_SIZE = /(?:^|:)text-\[(?:-?\d+(?:\.\d+)?(?:px|rem|em|pt)|length:[^\]]+)\]$/u;

/** A call's arguments or an array's elements. */
const listedExpressions = (expression: Expression) => {
  if (expression.type === "CallExpression") {
    return expression.arguments;
  }
  return expression.type === "ArrayExpression" ? expression.elements : [];
};

/** The expressions inside one whose static text can reach the class attribute. */
const nestedExpressions = (expression: Expression): (Expression | null | undefined)[] => {
  if (expression.type === "ConditionalExpression") {
    return [expression.consequent, expression.alternate];
  }
  if (expression.type === "LogicalExpression" || expression.type === "BinaryExpression") {
    const { left, right } = expression;
    return left.type === "PrivateIdentifier" ? [right] : [left, right];
  }
  if (expression.type === "ObjectExpression") {
    // In `cn({ "text-red-700": danger })`, the keys are the classes; the values are conditions.
    return expression.properties.map((property) =>
      property.type === "Property" && property.key.type === "Literal" ? property.key : undefined,
    );
  }
  return listedExpressions(expression).map((item) =>
    item?.type === "SpreadElement" ? item.argument : item,
  );
};

// Walks the static parts of a class expression. Identifiers, member access, & other dynamic
// values yield runtime strings the rule can't see, so they're skipped.
const classTextIn = function* classTextIn(expression: Expression): Generator<ClassText> {
  if (expression.type === "Literal" && typeof expression.value === "string") {
    yield { loc: expression.loc, text: expression.value };
  }
  if (expression.type === "TemplateLiteral") {
    for (const quasi of expression.quasis) {
      yield { loc: quasi.loc, text: quasi.value.cooked ?? "" };
    }
  }
  for (const nested of nestedExpressions(expression)) {
    if (nested) {
      yield* classTextIn(nested);
    }
  }
};

const classMessageId = (className: string): string | undefined => {
  if (ARBITRARY_FONT_SIZE.test(className)) {
    return "arbitraryFontSize";
  }
  if (PALETTE_CLASS.test(className)) {
    return "rawPaletteClass";
  }
  return undefined;
};

const isSvelteAttribute = (node: Readonly<{ type: string }>): node is AST.SvelteAttribute =>
  node.type === "SvelteAttribute";

const isClassDirective = (node: Readonly<{ type: string }>): node is AST.SvelteClassDirective =>
  node.type === "SvelteDirective" && "kind" in node && node.kind === "Class";

const rule: Rule.RuleModule = {
  create(context) {
    const reportClasses = ({ loc, text }: ClassText, fallback: Rule.Node): void => {
      const reportClass = (className: string): void => {
        const messageId = className === "" ? undefined : classMessageId(className);
        if (!hasText(messageId)) {
          return;
        }
        const data = { className: JSON.stringify(className) };
        if (loc) {
          context.report({ data, loc, messageId });
        } else {
          context.report({ data, messageId, node: fallback });
        }
      };
      for (const className of text.split(/\s+/u)) {
        reportClass(className);
      }
    };

    return {
      SvelteAttribute(listenerNode: Rule.Node) {
        const node: { type: string } = listenerNode;
        if (!isSvelteAttribute(node) || node.key.name !== "class") {
          return;
        }
        for (const part of node.value) {
          if (part.type === "SvelteLiteral") {
            reportClasses({ loc: part.loc, text: part.value }, listenerNode);
          } else {
            for (const text of classTextIn(part.expression)) {
              reportClasses(text, listenerNode);
            }
          }
        }
      },
      SvelteDirective(listenerNode: Rule.Node) {
        const node: { type: string } = listenerNode;
        if (!isClassDirective(node)) {
          return;
        }
        reportClasses({ loc: node.key.loc, text: node.key.name.name }, listenerNode);
      },
    };
  },
  meta: {
    docs: { description: "require design tokens instead of raw palette or font-size classes" },
    messages: {
      arbitraryFontSize: "Arbitrary font size {{className}}; use a type-scale utility.",
      rawPaletteClass: "Raw palette class {{className}}; use a semantic design token.",
    },
    schema: [],
    type: "problem",
  },
};

export default rule;
