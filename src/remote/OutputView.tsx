import { For, Index, Show, createEffect, createSignal, on, onMount } from 'solid-js';
import type { OutputLine } from './outputLines';

// Chat-style reading view of an agent's terminal: text wraps to the phone's
// width and the page scrolls natively (momentum, rotation, and all), instead of
// a fixed desktop-width terminal grid.

/** How many lines to render at first, and per "Show earlier" tap. Keeps the
 *  DOM small on phones even with a full scrollback. */
const PAGE = 1500;
/** Within this many px of the bottom counts as "following" new output. */
const STICKY_PX = 48;

interface OutputViewProps {
  lines: OutputLine[];
  fontSize: number;
  /** Set to a new value to jump to the latest output. */
  scrollToEndSignal: number;
  onAtBottomChange: (atBottom: boolean) => void;
}

export function OutputView(props: OutputViewProps) {
  let scroller: HTMLDivElement | undefined;
  const [limit, setLimit] = createSignal(PAGE);
  let following = true;

  const hidden = () => Math.max(0, props.lines.length - limit());
  const visible = () => (hidden() > 0 ? props.lines.slice(hidden()) : props.lines);

  function toEnd(): void {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  function onScroll(): void {
    if (!scroller) return;
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    following = gap < STICKY_PX;
    props.onAtBottomChange(following);
  }

  // New output (or a font change): stay pinned to the bottom if the reader was
  // already there; otherwise leave their position alone.
  createEffect(
    on(
      () => [props.lines, props.fontSize],
      () => {
        if (following) requestAnimationFrame(toEnd);
      },
    ),
  );

  createEffect(
    on(
      () => props.scrollToEndSignal,
      () => {
        following = true;
        props.onAtBottomChange(true);
        requestAnimationFrame(toEnd);
      },
      { defer: true },
    ),
  );

  function showEarlier(): void {
    if (!scroller) return;
    // Keep the current text in place while older lines are added above it.
    const fromBottom = scroller.scrollHeight - scroller.scrollTop;
    setLimit((n) => n + PAGE);
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight - fromBottom;
    });
  }

  onMount(() => requestAnimationFrame(toEnd));

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      class="mobile-output-view"
      style={{ 'font-size': `${props.fontSize}px` }}
    >
      <Show when={hidden() > 0}>
        <button type="button" class="mobile-button mobile-output-earlier" onClick={showEarlier}>
          Show earlier output ({hidden()} lines)
        </button>
      </Show>
      <Show when={props.lines.length === 0}>
        <p class="mobile-output-waiting">Waiting for output…</p>
      </Show>
      <Index each={visible()}>
        {(line) => (
          <Show when={!line().rule} fallback={<hr class="mobile-output-rule" />}>
            <div class="mobile-output-line">
              <For each={line().runs}>
                {(run) => (run.style ? <span style={run.style}>{run.text}</span> : run.text)}
              </For>
            </div>
          </Show>
        )}
      </Index>
    </div>
  );
}
