import { describe, it, expect } from "vitest";
import { SelfWrites } from "./self-writes";

describe("SelfWrites", () => {
  it("a version of ours arriving three versions late is still recognized as ours", () => {
    const selfWrites = new SelfWrites();
    for (const value of ["v1", "v2", "v3", "v4"]) selfWrites.record([value]);

    const isOwn = selfWrites.match("v1");

    expect(isOwn).toBe(true);
  });

  it("the same content arriving twice in a row is recognized as ours both times", () => {
    const selfWrites = new SelfWrites();
    selfWrites.record(["v1"]);
    selfWrites.record(["v2"]);

    const isFirstOwn = selfWrites.match("v1");
    const isSecondOwn = selfWrites.match("v1");

    expect([isFirstOwn, isSecondOwn]).toEqual([true, true]);
  });

  it("once a version has arrived, older versions are not taken as ours", () => {
    const selfWrites = new SelfWrites();
    for (const value of ["v1", "v2", "v3"]) selfWrites.record([value]);
    selfWrites.match("v2");

    const isOwn = selfWrites.match("v1");

    expect(isOwn).toBe(false);
  });

  it("after a version has arrived, newer versions are still recognized as ours", () => {
    const selfWrites = new SelfWrites();
    for (const value of ["v1", "v2", "v3"]) selfWrites.record([value]);
    selfWrites.match("v2");

    const isOwn = selfWrites.match("v3");

    expect(isOwn).toBe(true);
  });

  it("a large number of records does not push out the oldest version", () => {
    const selfWrites = new SelfWrites();
    for (let i = 0; i < 1000; i++) selfWrites.record([`v${i}`]);

    const isOwn = selfWrites.match("v0");

    expect(isOwn).toBe(true);
  });

  it("a pair of LF and the original line ending is recognized as ours in either form", () => {
    const selfWrites = new SelfWrites();
    selfWrites.record(["a\nb", "a\r\nb"]);
    selfWrites.record(["a\nbc", "a\r\nbc"]);

    const isOwn = selfWrites.match("a\r\nb");

    expect(isOwn).toBe(true);
  });

  it("after clearing, earlier versions are not taken as ours", () => {
    const selfWrites = new SelfWrites();
    selfWrites.record(["v1"]);
    selfWrites.clear();

    const isOwn = selfWrites.match("v1");

    expect(isOwn).toBe(false);
  });

  it("content that was never recorded is not taken as ours", () => {
    const selfWrites = new SelfWrites();
    selfWrites.record(["v1"]);

    const isOwn = selfWrites.match("theirs");

    expect(isOwn).toBe(false);
  });
});
