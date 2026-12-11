import { showNotification, setTaskPaneHidden, type ClosableTaskPane } from '../store/store';
import { CloseThinIcon } from './icons';

const PANE_NAMES: Record<ClosableTaskPane, string> = {
  notes: 'Notes',
  'changed-files': 'Changed files',
};

/**
 * Closes a supporting pane in every task, giving the agent terminal its room.
 * The notice offers Undo; Settings › Appearance brings the pane back later.
 */
export function closeTaskPane(pane: ClosableTaskPane): void {
  setTaskPaneHidden(pane, true);
  showNotification(`${PANE_NAMES[pane]} closed. Show it again in Settings › Appearance.`, {
    durationMs: 6_000,
    action: { label: 'Undo', run: () => setTaskPaneHidden(pane, false) },
  });
}

/** The quiet × at the end of a pane heading. */
export function ClosePaneButton(props: { pane: ClosableTaskPane }) {
  const label = () => `Close ${PANE_NAMES[props.pane].toLowerCase()} in all tasks`;
  return (
    <button
      type="button"
      class="task-pane-close"
      title={label()}
      aria-label={label()}
      // The pane's own pointer handler would take focus to a pane that is closing.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        closeTaskPane(props.pane);
      }}
    >
      <CloseThinIcon size={10} />
    </button>
  );
}
