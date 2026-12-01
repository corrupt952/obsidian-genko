export type Boundary = "paragraphStart" | "paragraphEnd" | "documentStart" | "documentEnd";
export type Shortcut = "undo" | "redo" | "selectAll";

export function boundaryKey(event: KeyboardEvent, isMac = false): Boundary | null {
  if (event.altKey) return null;
  if (event.metaKey && !event.ctrlKey) {
    switch (event.key) {
      case "ArrowUp":
        return "paragraphStart";
      case "ArrowDown":
        return "paragraphEnd";
      case "ArrowRight":
        return "documentStart";
      case "ArrowLeft":
        return "documentEnd";
    }
    return null;
  }
  if (isMac && event.ctrlKey && !event.metaKey) {
    const key = event.key.toLowerCase();
    if (key === "a") return "paragraphStart";
    if (key === "e") return "paragraphEnd";
  }
  if (event.key === "Home") return event.ctrlKey ? "documentStart" : "paragraphStart";
  if (event.key === "End") return event.ctrlKey ? "documentEnd" : "paragraphEnd";
  return null;
}

export function shortcutKey(event: KeyboardEvent, isMac = false): Shortcut | null {
  if (event.altKey) return null;
  const key = event.key.toLowerCase();
  if (isMac) {
    if (!event.metaKey || event.ctrlKey) return null;
    if (key === "z") return event.shiftKey ? "redo" : "undo";
    if (key === "a" && !event.shiftKey) return "selectAll";
    return null;
  }
  if (!event.ctrlKey || event.metaKey) return null;
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (key === "y" && !event.shiftKey) return "redo";
  if (key === "a" && !event.shiftKey) return "selectAll";
  return null;
}
