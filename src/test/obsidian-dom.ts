export {};

const XHTML = "http://www.w3.org/1999/xhtml";

type ElementSpecification =
  | string
  | {
      cls?: string | string[];
      text?: string;
      attr?: Record<string, string | number | boolean | null>;
    };

function provide(target: object, members: Record<string, PropertyDescriptor>): void {
  for (const [name, descriptor] of Object.entries(members)) {
    if (name in target) continue;
    Object.defineProperty(target, name, { configurable: true, ...descriptor });
  }
}

function method(run: (...args: never[]) => unknown): PropertyDescriptor {
  return { value: run, writable: true };
}

function makeElement(
  ownerDocument: Document,
  tag: string,
  specification?: ElementSpecification,
): HTMLElement {
  const element = ownerDocument.createElementNS(XHTML, tag);
  if (typeof specification === "string") {
    element.className = specification;
  } else if (specification) {
    const classes = Array.isArray(specification.cls)
      ? specification.cls
      : (specification.cls ?? "").split(/\s+/);
    element.classList.add(...classes.filter(Boolean));
    if (specification.text !== undefined) element.textContent = specification.text;
    for (const [name, value] of Object.entries(specification.attr ?? {})) {
      if (value !== null) element.setAttribute(name, String(value));
    }
  }
  return element;
}

function documentOf(node: Node): Document {
  return node.nodeType === Node.DOCUMENT_NODE ? (node as Document) : node.ownerDocument!;
}

if (typeof Node !== "undefined") {
  provide(Node.prototype, {
    instanceOf: method(function (this: Node, type: abstract new (...args: never[]) => unknown) {
      return Function.prototype[Symbol.hasInstance].call(type, this);
    }),
    win: {
      get(this: Node): Window {
        return documentOf(this).defaultView ?? window;
      },
    },
    empty: method(function (this: Node) {
      this.textContent = "";
    }),
    appendText: method(function (this: Node, text: string) {
      this.appendChild(documentOf(this).createTextNode(text));
    }),
    setText: method(function (this: Node, text: string) {
      this.textContent = text;
    }),
  });

  provide(HTMLElement.prototype, {
    createEl: method(function (
      this: HTMLElement,
      tag: string,
      specification?: ElementSpecification,
    ) {
      return this.appendChild(makeElement(documentOf(this), tag, specification));
    }),
    createDiv: method(function (this: HTMLElement, specification?: ElementSpecification) {
      return this.appendChild(makeElement(documentOf(this), "div", specification));
    }),
    createSpan: method(function (this: HTMLElement, specification?: ElementSpecification) {
      return this.appendChild(makeElement(documentOf(this), "span", specification));
    }),
    setCssProps: method(function (this: HTMLElement, properties: Record<string, string>) {
      for (const [name, value] of Object.entries(properties)) {
        if (value === "") this.style.removeProperty(name);
        else this.style.setProperty(name, value);
      }
    }),
    show: method(function (this: HTMLElement) {
      this.setCssProps({ display: "" });
    }),
    hide: method(function (this: HTMLElement) {
      this.setCssProps({ display: "none" });
    }),
    isShown: method(function (this: HTMLElement) {
      return this.style.getPropertyValue("display") !== "none";
    }),
    addClass: method(function (this: HTMLElement, ...classes: string[]) {
      this.classList.add(...classes);
    }),
    toggleClass: method(function (this: HTMLElement, className: string, isOn: boolean) {
      this.classList.toggle(className, isOn);
    }),
  });

  provide(window, {
    createDiv: method((specification?: ElementSpecification) =>
      makeElement(document, "div", specification),
    ),
  });
}
