// pure: runs in every host's vitest too (no DOM); the stored choice is test/send-key.test.tsx's (jsdom)
import { describe, expect, it } from "vitest";
import { isSendKey } from "./sendKey";

const key = (over: Partial<Parameters<typeof isSendKey>[0]> = {}) => ({
  key: "Enter",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...over,
});

describe("isSendKey", () => {
  it("enter: Enter sends; Shift+Enter and Alt+Enter are a new line; Ctrl/⌘+Enter sends too", () => {
    expect(isSendKey(key(), "enter")).toBe(true);
    expect(isSendKey(key({ shiftKey: true }), "enter")).toBe(false);
    expect(isSendKey(key({ altKey: true }), "enter")).toBe(false);
    expect(isSendKey(key({ ctrlKey: true }), "enter")).toBe(true);
    expect(isSendKey(key({ metaKey: true }), "enter")).toBe(true);
  });
  it("mod: Enter and Shift+Enter are a new line; only Ctrl/⌘+Enter sends", () => {
    expect(isSendKey(key(), "mod")).toBe(false);
    expect(isSendKey(key({ shiftKey: true }), "mod")).toBe(false);
    expect(isSendKey(key({ ctrlKey: true }), "mod")).toBe(true);
    expect(isSendKey(key({ metaKey: true }), "mod")).toBe(true);
    expect(isSendKey(key({ ctrlKey: true, shiftKey: true }), "mod")).toBe(false);
    expect(isSendKey(key({ ctrlKey: true, altKey: true }), "mod")).toBe(false);
  });
  it("never while an input method composes (Enter picks the candidate), nor on another key", () => {
    expect(isSendKey(key({ isComposing: true }), "enter")).toBe(false);
    expect(isSendKey(key({ keyCode: 229 }), "enter")).toBe(false); // Safari's composition Enter
    expect(isSendKey(key({ isComposing: true, ctrlKey: true }), "mod")).toBe(false);
    expect(isSendKey(key({ key: "a" }), "enter")).toBe(false);
  });
});
