import { Component, type ReactNode } from "react";
import { Button } from "./ui.js";

/**
 * Catches a page that failed to draw or download, so one broken screen says so and leaves the
 * menu working instead of blanking the whole app. Give it a `key` per place to clear it.
 */
export class PageError extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-md space-y-3 px-4 py-16 text-center">
        <p className="font-medium">This page could not open.</p>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Your chats and settings are safe on the server.
        </p>
        <Button variant="primary" onClick={() => window.location.reload()}>
          Reload
        </Button>
        <details className="text-sm text-slate-600 dark:text-slate-300">
          <summary className="cursor-pointer py-2">More details</summary>
          <p className="break-words">{error.message}</p>
        </details>
      </div>
    );
  }
}
