import type { ManuscriptSession } from "./manuscript-session";
import type { GenkoSettings } from "./preferences";

export type StateEvent = "settings" | "current" | "focus" | "count" | "headings";

export class PluginState {
  private currentSession: ManuscriptSession | null = null;
  private isSessionFocused = false;
  private readonly listeners = new Set<(event: StateEvent) => void>();

  constructor(private currentSettings: GenkoSettings) {}

  get settings(): GenkoSettings {
    return this.currentSettings;
  }

  get current(): ManuscriptSession | null {
    return this.currentSession;
  }

  get isFocused(): boolean {
    return this.isSessionFocused;
  }

  subscribe(listener: (event: StateEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setSettings(settings: GenkoSettings): void {
    this.currentSettings = settings;
    this.emit("settings");
  }

  activate(session: ManuscriptSession): void {
    if (this.currentSession !== session) {
      this.currentSession = session;
      this.isSessionFocused = true;
      this.emit("current");
      return;
    }
    if (!this.isSessionFocused) {
      this.isSessionFocused = true;
      this.emit("focus");
    }
  }

  leave(): void {
    if (!this.isSessionFocused) return;
    this.isSessionFocused = false;
    this.emit("focus");
  }

  closed(session: ManuscriptSession): void {
    if (this.currentSession !== session) return;
    this.currentSession = null;
    this.isSessionFocused = false;
    this.emit("current");
  }

  countChanged(session: ManuscriptSession): void {
    if (session === this.currentSession && this.isSessionFocused) this.emit("count");
  }

  headingsChanged(session: ManuscriptSession): void {
    if (session === this.currentSession) this.emit("headings");
  }

  private emit(event: StateEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
