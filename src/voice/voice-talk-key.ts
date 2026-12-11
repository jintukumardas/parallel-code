/**
 * The talk shortcut's bridge: the app's shortcut handler calls `pressVoiceTalk`,
 * and the voice of the task on screen registers what a press does. Kept apart
 * from the voice itself so App.tsx needs no voice code to wire the key.
 */
type TalkHandler = (event: KeyboardEvent) => void;

let handler: TalkHandler | null = null;

/** The shortcut went down: the registered voice starts or sends; nothing happens without one. */
export function pressVoiceTalk(event: KeyboardEvent): void {
  handler?.(event);
}

/** Makes `next` the voice the talk key reaches; returns a function that unregisters it. */
export function registerVoiceTalk(next: TalkHandler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}
