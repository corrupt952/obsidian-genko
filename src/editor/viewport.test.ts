// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import { Manuscript } from "../model/manuscript";
import { PARAGRAPH_ID_ATTRIBUTE } from "./render";
import { GAP_CLASS, SHEET_CLASS, Viewport } from "./viewport";

function setup(lines: number) {
  const scrollArea = document.createElement("div");
  const editorElement = scrollArea.appendChild(document.createElement("div"));
  document.body.appendChild(scrollArea);
  const manuscript = Manuscript.load(
    Array.from({ length: lines }, (_, i) => `段落${i}`).join("\n"),
  );
  const viewport = new Viewport(editorElement, scrollArea, { estimate: () => 10 });
  return { manuscript, viewport, editorElement, scrollArea };
}

function shape(editorElement: HTMLElement): string[] {
  return Array.from(editorElement.children).map((child) =>
    child.classList.contains(GAP_CLASS)
      ? `s:${(child as HTMLElement).dataset.from}-${(child as HTMLElement).dataset.to}`
      : child.getAttribute(PARAGRAPH_ID_ATTRIBUTE)!,
  );
}

describe("Viewport", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders the window with spacers for the rest", () => {
    const { manuscript, viewport, editorElement } = setup(100);
    viewport.load(manuscript, 50, 2);
    expect(shape(editorElement)).toEqual(["s:0-48", "48", "49", "50", "51", "52", "s:53-100"]);
    expect(
      (editorElement.firstElementChild as HTMLElement).style.getPropertyValue("--genko-gap-width"),
    ).toBe("480px");
  });

  it("keeps pinned paragraphs rendered between spacers", () => {
    const { manuscript, viewport, editorElement } = setup(100);
    viewport.load(manuscript, 50, 1);
    viewport.setPinned([0, 99]);
    viewport.sync();
    expect(shape(editorElement)).toEqual(["0", "s:1-49", "49", "50", "51", "s:52-99", "99"]);
  });

  it("re-renders only changed paragraphs and keeps elements across syncs", () => {
    const { manuscript, viewport, editorElement } = setup(10);
    viewport.load(manuscript, 5, 5);
    const fourthDiv = viewport.divOf(3)!;
    const fifthDiv = viewport.divOf(4)!;
    manuscript.apply({
      operations: [{ type: "replaceText", id: 4, from: 0, to: 0, insert: "新" }],
      origin: "input",
    });
    fourthDiv.setAttribute("data-mark", "kept");
    viewport.sync();
    expect(viewport.divOf(3)).toBe(fourthDiv);
    expect(fourthDiv.getAttribute("data-mark")).toBe("kept");
    expect(viewport.divOf(4)).toBe(fifthDiv);
    expect(fifthDiv.textContent).toBe("新段落4");

    manuscript.apply({
      operations: [{ type: "replaceText", id: 3, from: 0, to: 0, insert: "X" }],
      origin: "input",
    });
    fourthDiv.firstChild!.textContent = "X段落3";
    const textNode = fourthDiv.firstChild;
    viewport.acceptDom(3);
    viewport.sync();
    expect(fourthDiv.firstChild).toBe(textNode);
    expect(shape(editorElement)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  });

  it("follows splits, joins and removals", () => {
    const { manuscript, viewport, editorElement } = setup(6);
    viewport.load(manuscript, 2, 10);
    manuscript.apply({
      operations: [{ type: "split", id: 2, at: 1, newId: 100 }],
      origin: "input",
    });
    viewport.sync();
    expect(shape(editorElement)).toEqual(["0", "1", "2", "100", "3", "4", "5"]);
    manuscript.apply({ operations: [{ type: "removeParagraphs", ids: [3, 4] }], origin: "input" });
    viewport.sync();
    expect(shape(editorElement)).toEqual(["0", "1", "2", "100", "5"]);
    expect(viewport.divOf(2)!.textContent).toBe("段");
  });

  it("keeps the spacers as wide as the paragraphs they stand for", () => {
    const { manuscript, viewport, editorElement } = setup(100);
    viewport.load(manuscript, 50, 2);
    const gapWidths = () =>
      Array.from(editorElement.querySelectorAll<HTMLElement>(`.${GAP_CLASS}`)).map((gap) =>
        gap.style.getPropertyValue("--genko-gap-width"),
      );
    expect(gapWidths()).toEqual(["480px", "470px"]);
    manuscript.apply({
      operations: [
        { type: "split", id: 10, at: 1, newId: 100 },
        { type: "removeParagraphs", ids: [80, 81, 82] },
      ],
      origin: "input",
    });
    viewport.sync();
    expect(gapWidths()).toEqual(["490px", "440px"]);
    manuscript.apply({ operations: [{ type: "join", id: 10, nextId: 100 }], origin: "input" });
    viewport.sync();
    expect(gapWidths()).toEqual(["480px", "440px"]);
  });

  it("widens the spacers by the margins and spines of manuscript paper", () => {
    const { manuscript, viewport, editorElement } = setup(100);
    viewport.setPaper(20);
    viewport.load(manuscript, 50, 2);
    const gapWidths = Array.from(editorElement.querySelectorAll<HTMLElement>(`.${GAP_CLASS}`)).map(
      (gap) => gap.style.getPropertyValue("--genko-gap-width"),
    );
    const line = 40;
    const period = 26 * line;
    const before = 2 * period + 2 * line + 8 * line;
    const after = 4 * period + 2 * line + 21 * line - (2 * period + 2 * line + 14 * line);
    expect(gapWidths).toEqual([`${before}px`, `${after}px`]);
  });

  it("lays the sheets of manuscript paper in view, and takes them away", () => {
    const { manuscript, viewport, scrollArea } = setup(200);
    Object.defineProperty(scrollArea, "clientWidth", { value: 900, configurable: true });
    viewport.setPaper(20);
    viewport.load(manuscript, 0, 10);
    const pages = () =>
      Array.from(scrollArea.querySelectorAll<HTMLElement>(`.${SHEET_CLASS}`)).map(
        (sheet) => sheet.dataset.page,
      );
    expect(pages()).toEqual(["1", "2"]);
    scrollArea.scrollLeft -= 3 * 26 * 40;
    viewport.didScroll();
    expect(pages()).toEqual(["3", "4", "5"]);
    viewport.setPaper(null);
    viewport.typesettingChanged();
    expect(pages()).toEqual([]);
  });

  it("leaves frozen (composing) paragraphs untouched", () => {
    const { manuscript, viewport } = setup(4);
    viewport.load(manuscript, 1, 4);
    const div = viewport.divOf(1)!;
    viewport.frozen.add(1);
    manuscript.apply({
      operations: [{ type: "replaceText", id: 1, from: 0, to: 0, insert: "変" }],
      origin: "input",
    });
    viewport.sync();
    expect(div.textContent).toBe("段落1");
    viewport.frozen.clear();
    viewport.sync();
    expect(div.textContent).toBe("変段落1");
  });

  it("positions initial scrollLeft at the right edge (start of manuscript) on load", () => {
    const { manuscript, viewport, scrollArea } = setup(200);
    Object.defineProperty(scrollArea, "clientWidth", { value: 500, configurable: true });
    Object.defineProperty(scrollArea, "clientHeight", { value: 600, configurable: true });
    viewport.load(manuscript, 0, 10);
    expect(scrollArea.scrollLeft).toBe(1500);
  });

  it("scrolls using the caret rect rather than snapping a wide paragraph back to its right edge", () => {
    const { manuscript, viewport, scrollArea } = setup(5);
    Object.defineProperty(scrollArea, "clientWidth", { value: 400, configurable: true });
    viewport.load(manuscript, 0, 5);
    scrollArea.scrollLeft = 200;
    scrollArea.getBoundingClientRect = () =>
      ({ left: 0, right: 400, top: 0, bottom: 600, width: 400, height: 600 }) as DOMRect;
    const firstDiv = viewport.divOf(0)!;
    firstDiv.getBoundingClientRect = () =>
      ({ left: -100, right: 900, top: 0, bottom: 600, width: 1000, height: 600 }) as DOMRect;
    const caretRect = {
      left: 150,
      right: 150,
      top: 20,
      bottom: 40,
      width: 0,
      height: 20,
    } as DOMRect;

    viewport.scrollIntoView(0, caretRect);
    expect(scrollArea.scrollLeft).toBe(200);
  });

  it("expands the window ahead of the caret with ensureAround", () => {
    const { manuscript, viewport } = setup(200);
    viewport.load(manuscript, 100, 10);
    expect(viewport.windowRange).toEqual({ low: 90, high: 110 });
    viewport.ensureAround(108, 5, 10);
    expect(viewport.windowRange).toEqual({ low: 98, high: 118 });
  });
});
