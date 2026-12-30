import type { Page } from "@playwright/test";

interface RenderedCopy {
  source: string;
  text: string;
}

export const collectRenderedCopy = async (page: Page): Promise<RenderedCopy[]> =>
  page.evaluate(() => {
    const copy: RenderedCopy[] = [];
    const context = {
      attributes: ["aria-label", "title", "placeholder", "alt"],
      paintedText: "",
      range: document.createRange(),
      verbatim: "code, kbd, pre, samp, script, style, template, title",
    };

    const add = (source: string, value: string): void => {
      const text = value.replaceAll(/\s+/gu, " ").trim();
      if (text) {
        copy.push({ source, text });
      }
    };

    const flush = (block: Element): void => {
      add(block.localName, context.paintedText);
      context.paintedText = "";
    };

    const collectVisibleAttributes = (element: Element, visible: boolean): void => {
      if (
        visible &&
        [...element.getClientRects()].some(({ height, width }) => height > 0 && width > 0)
      ) {
        for (const attribute of context.attributes) {
          add(`${element.localName}[${attribute}]`, element.getAttribute(attribute) ?? "");
        }
      }
    };

    const visitPaintedChildren = (
      element: Element,
      paint: { block: Element; clipped: boolean; visible: boolean },
    ): void => {
      // In Chromium, descendants of closed details can still report nonempty layout rectangles.
      const closed = element instanceof HTMLDetailsElement && !element.open;
      const summary = closed
        ? [...element.children].find((child) => child.localName === "summary")
        : undefined;
      const visitChild = (child: ChildNode): void => {
        if (closed && child !== summary) {
          return;
        }
        if (child instanceof Element) {
          visit(child, paint.block, paint.clipped);
        } else if (child instanceof Text && paint.visible) {
          context.range.selectNodeContents(child);
          if (
            [...context.range.getClientRects()].some(({ height, width }) => height > 0 && width > 0)
          ) {
            context.paintedText += child.data;
          }
        }
      };
      for (const child of element.childNodes) {
        visitChild(child);
      }
    };

    const visitVisibleElement = (
      element: Element,
      block: Element,
      {
        style,
        visible,
        visuallyClipped,
      }: { style: CSSStyleDeclaration; visible: boolean; visuallyClipped: boolean },
    ): void => {
      collectVisibleAttributes(element, visible);
      // Inline markup can split one painted word across several DOM text nodes.
      const inline = style.display === "inline" || style.display === "contents";
      const textBlock = inline ? block : element;
      if (visible && (!inline || element.matches("br, img, input, svg, textarea"))) {
        flush(block);
      }
      visitPaintedChildren(element, { block: textBlock, clipped: visuallyClipped, visible });
      if (!inline && !visuallyClipped) {
        flush(textBlock);
      }
    };

    const visit = (element: Element, block: Element, clipped = false): void => {
      const style = getComputedStyle(element);
      if (
        style.display === "none" ||
        style.contentVisibility === "hidden" ||
        style.opacity === "0"
      ) {
        return;
      }
      // Tailwind's sr-only text can still name a visible control, but it isn't painted text.
      const visuallyClipped =
        clipped || style.getPropertyValue("clip") === "rect(0px, 0px, 0px, 0px)";
      const visible = style.visibility === "visible" && !visuallyClipped;
      if (element.matches(context.verbatim)) {
        if (visible) {
          context.paintedText += " ";
        }
        return;
      }
      visitVisibleElement(element, block, { style, visible, visuallyClipped });
    };

    visit(document.body, document.body);
    return copy;
  });
