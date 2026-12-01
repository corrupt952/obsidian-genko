// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from "vitest";
import { GenkoEditor } from "../editor/genko-editor";
import { viewToDomPoint } from "../editor/dom-position";
import { ManuscriptSession } from "./manuscript-session";
import { PluginState } from "./plugin-state";
import { DEFAULT_SETTINGS } from "./preferences";
import type { ManuscriptReference } from "./ports";
import { FakeDataStore, FakeSaveTarget, FakeSource, fileReference } from "../test/fakes";

const sessions: ManuscriptSession[] = [];

afterEach(() => {
  for (const session of sessions.splice(0)) session.dispose();
  document.body.innerHTML = "";
});

function setup() {
  const source = new FakeSource();
  const target = new FakeSaveTarget(source);
  const store = new FakeDataStore();
  const state = new PluginState(DEFAULT_SETTINGS);
  const scrollArea = document.body.createDiv();
  const session = new ManuscriptSession(
    (host) => new GenkoEditor(scrollArea, host, { estimate: () => 20 }),
    { source, target, store, state },
  );
  sessions.push(session);
  return { source, target, store, state, editor: session.editor, session };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function openWith(content: string, path = "a.txt") {
  const environment = setup();
  const file = fileReference(path);
  environment.source.disk.set(path, content);
  await environment.session.open(file);
  await settle();
  return { ...environment, file };
}

function typeAtEnd(editor: GenkoEditor, text: string): void {
  const paragraph = editor.manuscript.paragraphs[editor.manuscript.paragraphs.length - 1];
  editor.run(
    [
      {
        type: "replaceText",
        id: paragraph.id,
        from: paragraph.source.length,
        to: paragraph.source.length,
        insert: text,
      },
    ],
    "input",
  );
}

function typeInDom(editor: GenkoEditor, text: string): void {
  const paragraph = editor.manuscript.paragraphs[editor.manuscript.paragraphs.length - 1];
  editor.viewport.setPinned([paragraph.id]);
  editor.viewport.sync();
  editor.element.focus();
  const at = viewToDomPoint(editor.viewport.divOf(paragraph.id)!, paragraph.source.length);
  const selection = document.getSelection()!;
  selection.collapse(at.node, at.offset);
  document.dispatchEvent(new Event("selectionchange"));
  const node = selection.focusNode!;
  if (node.nodeType === Node.TEXT_NODE) {
    const textNode = node as Text;
    textNode.insertData(selection.focusOffset, text);
    selection.collapse(textNode, selection.focusOffset + text.length);
  } else {
    const textNode = document.createTextNode(text);
    const reference = node.childNodes[selection.focusOffset] ?? null;
    if (reference && (reference as HTMLElement).tagName === "BR") reference.remove();
    node.insertBefore(textNode, node.childNodes[selection.focusOffset] ?? null);
    selection.collapse(textNode, text.length);
  }
  editor.element.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: text }));
}

async function comeBack(session: ManuscriptSession): Promise<void> {
  session.activated();
  await settle();
}

async function modified(source: FakeSource, file: ManuscriptReference, content: string) {
  source.write(file, content);
  await settle();
}

describe("re-reading when brought to the front", () => {
  it("keeps the document when it returns to the front before a write finishes", async () => {
    const { session, editor, target } = await openWith("あいう");
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "え");
    await settle();

    await comeBack(session);

    expect(editor.manuscript.serialize()).toBe("あいうえ");
    target.releaseWrites();
    await settle();
  });

  it("keeps the document when it returns to the front before a later write finishes", async () => {
    const { session, editor, target, source, file } = await openWith("あいう");
    typeAtEnd(editor, "え");
    await settle();
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "お");
    await settle();

    await comeBack(session);
    expect(editor.manuscript.serialize()).toBe("あいうえお");

    target.shouldHoldWrites = false;
    target.releaseWrites();
    await settle();
    typeAtEnd(editor, "か");
    await settle();
    expect(source.disk.get(file.path)).toBe("あいうえおか");
  });

  it("does not take a CRLF manuscript as an external change on coming to the front", async () => {
    const { session, editor } = await openWith("一\r\n二\r\n");
    const applyExternal = vi.spyOn(editor, "applyExternal");

    await comeBack(session);

    expect(applyExternal).not.toHaveBeenCalled();
  });

  it("takes in the file when it comes to the front after changing outside", async () => {
    const { session, editor, source, file } = await openWith("あいう");
    source.disk.set(file.path, "かきく");

    await comeBack(session);

    expect(editor.manuscript.serialize()).toBe("かきく");
  });
});

describe("telling own saves from external changes", () => {
  it("does not mistake a late modify of an earlier own save for an external change", async () => {
    const { editor, source, target, file } = await openWith("あ");
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "い");
    await settle();
    typeAtEnd(editor, "う");
    await settle();

    await modified(source, file, "あい");

    expect(editor.manuscript.serialize()).toBe("あいう");
    target.releaseWrites();
    await settle();
  });

  it("does not mistake a modify arriving twice for an external change", async () => {
    const { editor, source, target, file } = await openWith("あ");
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "い");
    await settle();
    typeAtEnd(editor, "う");
    await settle();

    await modified(source, file, "あい");
    await modified(source, file, "あい");

    expect(editor.manuscript.serialize()).toBe("あいう");
  });

  it("does not mistake a modify of the opened version for an external change", async () => {
    const { editor, source, target, file } = await openWith("あ");
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "い");
    await settle();

    await modified(source, file, "あ");

    expect(editor.manuscript.serialize()).toBe("あい");
  });

  it("takes in a modify with unrecorded content as an external change", async () => {
    const { editor, source, file } = await openWith("あ");
    typeAtEnd(editor, "い");
    await settle();

    await modified(source, file, "かきく");

    expect(editor.manuscript.serialize()).toBe("かきく");
  });

  it("after an external change, treats older own versions as external changes", async () => {
    const { editor, source, file } = await openWith("あ");
    typeAtEnd(editor, "い");
    await settle();
    await modified(source, file, "かきく");

    await modified(source, file, "あい");

    expect(editor.manuscript.serialize()).toBe("あい");
  });

  it("after an external change, recognizes a version saved afterwards as ours", async () => {
    const { editor, source, target, file } = await openWith("あ");
    await modified(source, file, "かき");
    target.shouldHoldWrites = true;
    typeAtEnd(editor, "く");
    await settle();
    typeAtEnd(editor, "け");
    await settle();

    await modified(source, file, "かきく");

    expect(editor.manuscript.serialize()).toBe("かきくけ");
  });

  it("saves a CRLF manuscript to the Vault as CRLF and recognizes the save as ours", async () => {
    const { editor, source, file } = await openWith("一\r\n二");
    const applyExternal = vi.spyOn(editor, "applyExternal");
    typeAtEnd(editor, "三");
    await settle();

    expect(source.disk.get(file.path)).toBe("一\r\n二三");
    expect(applyExternal).not.toHaveBeenCalled();
    expect(editor.manuscript.serialize()).toBe("一\n二三");
  });

  it("keeps uncommitted typing on a modify of the just-opened version", async () => {
    const { editor, source, file } = await openWith("あ");
    typeInDom(editor, "い");

    await modified(source, file, "あ");

    expect(editor.manuscript.serialize()).toBe("あい");
  });

  it("keeps uncommitted typing on a modify of a just-opened CRLF manuscript", async () => {
    const { editor, source, file } = await openWith("一\r\n二");
    typeInDom(editor, "三");

    await modified(source, file, "一\r\n二");

    expect(editor.manuscript.serialize()).toBe("一\n二三");
  });

  it("does not retake the version just taken from an external change", async () => {
    const { editor, source, file } = await openWith("あ");
    await modified(source, file, "かき");
    const applyExternal = vi.spyOn(editor, "applyExternal");

    await modified(source, file, "かき");

    expect(applyExternal).not.toHaveBeenCalled();
  });

  it("does not take a modify with the opened version's content as an external change", async () => {
    const { editor, source, file } = await openWith("一\r\n二");
    const applyExternal = vi.spyOn(editor, "applyExternal");

    await modified(source, file, "一\r\n二");

    expect(applyExternal).not.toHaveBeenCalled();
  });
});

describe("open, save, switch, close", () => {
  it("opening shows the file as LF and puts the caret at the saved position", async () => {
    const environment = setup();
    const file = fileReference("a.txt");
    environment.source.disk.set(file.path, "一\r\n二\r\n");
    environment.store.carets.set(file.path, 2);

    await environment.session.open(file);

    expect(environment.editor.manuscript.serialize()).toBe("一\n二\n");
    expect(environment.editor.caretSourceOffset()).toBe(2);
  });

  it("opening another file during a load shows the file opened last", async () => {
    const environment = setup();
    const a = fileReference("a.txt");
    const b = fileReference("b.txt");
    environment.source.disk.set(a.path, "あ");
    environment.source.disk.set(b.path, "び");

    const first = environment.session.open(a);
    const second = environment.session.open(b);
    const results = await Promise.all([first, second]);

    expect({
      results,
      text: environment.editor.manuscript.serialize(),
      file: environment.session.currentFile,
    }).toEqual({
      results: [false, true],
      text: "び",
      file: b,
    });
  });

  it("unloading during a load shows no file", async () => {
    const environment = setup();
    const a = fileReference("a.txt");
    environment.source.disk.set(a.path, "あ");

    const opening = environment.session.open(a);
    environment.session.unload();
    const isOpened = await opening;

    expect({
      isOpened,
      text: environment.editor.manuscript.serialize(),
      file: environment.session.currentFile,
    }).toEqual({
      isOpened: false,
      text: "",
      file: null,
    });
  });

  it("merges synchronous consecutive edits into one Vault write", async () => {
    const { editor, target, source, file } = await openWith("あ");
    for (const text of ["い", "う", "え", "お"]) typeAtEnd(editor, text);
    await settle();

    expect(target.writes).toEqual([{ path: file.path, content: "あいうえお" }]);
    expect(source.disk.get(file.path)).toBe("あいうえお");
  });

  it("does not write to the Vault when save() runs with no changes", async () => {
    const { session, target } = await openWith("あいう");

    await session.save();

    expect(target.writes).toEqual([]);
  });

  it("save() awaits both the disk write of uncommitted typing and the caret save", async () => {
    const { editor, session, source, target, store, file } = await openWith("あ");
    target.shouldHoldWrites = true;
    typeInDom(editor, "い");

    let isResolved = false;
    const saving = session.save()!.then(() => {
      isResolved = true;
    });
    await settle();
    expect(isResolved).toBe(false);

    target.releaseWrites();
    await saving;
    expect(isResolved).toBe(true);
    expect(source.disk.get(file.path)).toBe("あい");
    expect(store.caretWrites.at(-1)).toEqual({ path: file.path, offset: 2 });
  });

  it("save does nothing when no file is open", () => {
    const { session, store } = setup();

    const result = session.save();

    expect({ result, writes: store.caretWrites.length }).toEqual({ result: null, writes: 0 });
  });

  it("saves uncommitted typing to the original file when switching files", async () => {
    const { editor, session, source, file } = await openWith("あ");
    const b = fileReference("b.txt");
    source.disk.set(b.path, "び");
    typeInDom(editor, "い");

    await session.save();
    session.unload();
    await session.open(b);
    await settle();

    expect({ a: source.disk.get(file.path), b: source.disk.get(b.path) }).toEqual({
      a: "あい",
      b: "び",
    });
  });

  it("does not write back to the Vault after taking in an external change", async () => {
    const { source, target, file } = await openWith("あ");

    await modified(source, file, "かきく");

    expect(target.writes).toEqual([]);
  });

  it("stops showing a deleted file and announces a file event", async () => {
    const { session, editor, source, file } = await openWith("あ");
    const heard: string[] = [];
    session.subscribe((event) => heard.push(event));

    source.delete(file);

    expect({ file: session.currentFile, text: editor.manuscript.serialize(), heard }).toEqual({
      file: null,
      text: "",
      heard: ["file"],
    });
  });

  it("a disposed session ignores modify events and leaves the active state", async () => {
    const { session, source, state, file } = await openWith("あ");
    session.activated();
    session.dispose();
    const reads = source.reads.length;

    await modified(source, file, "かきく");

    expect(source.reads.length).toBe(reads);
    expect(state.current).toBeNull();
  });

  it("returns the focus to the editor after the heading toggle command", async () => {
    const { session, editor } = await openWith("第一章");
    const focus = vi.spyOn(editor, "focus");
    editor.setCaretSourceOffset(0);

    session.toggleHeading("large");

    expect(editor.manuscript.paragraphs[0].heading).toBe("large");
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("passes the settings to the editor as options as they are", async () => {
    const { session, editor } = await openWith("あ");
    const setOptions = vi.spyOn(editor, "setOptions");
    const settings = {
      typesetting: { ...DEFAULT_SETTINGS.typesetting, fontSize: 26 },
      headings: DEFAULT_SETTINGS.headings,
      inputRules: { ...DEFAULT_SETTINGS.inputRules, fullWidthSpace: false },
      reveal: { ...DEFAULT_SETTINGS.reveal, ruby: false },
    };

    session.applySettings(settings);

    expect(setOptions).toHaveBeenCalledTimes(1);
    expect(setOptions.mock.calls[0][0]).toEqual(settings);
  });
});
