import { afterEach, expect, it } from 'vitest';
import { render } from 'solid-js/web';
import { ClosePaneButton } from './ClosePaneButton';
import { store, setStore } from '../store/core';
import { clearNotification, notificationAction } from '../store/store';

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
  clearNotification();
  setStore({ hideTaskNotes: false, hideTaskChangedFiles: false });
});

function mount(pane: 'notes' | 'changed-files'): HTMLButtonElement {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <ClosePaneButton pane={pane} />, container);
  const button = container.querySelector('button');
  if (!button) throw new Error('no close button');
  return button;
}

it('closes the pane in every task and offers Undo', () => {
  const button = mount('changed-files');
  expect(button.getAttribute('aria-label')).toBe('Close changed files in all tasks');

  button.click();

  expect(store.hideTaskChangedFiles).toBe(true);
  expect(store.hideTaskNotes).toBe(false);
  const undo = notificationAction();
  expect(undo?.label).toBe('Undo');

  undo?.run();
  expect(store.hideTaskChangedFiles).toBe(false);
});

it("keeps the pane's own pointer handler from taking focus to a closing pane", () => {
  let reachedPane = false;
  const container = document.createElement('div');
  document.body.append(container);
  // The panes use Solid handlers too, so this is the propagation the button has to stop.
  dispose = render(
    () => (
      <div onPointerDown={() => (reachedPane = true)}>
        <ClosePaneButton pane="notes" />
      </div>
    ),
    container,
  );

  container.querySelector('button')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));

  expect(reachedPane).toBe(false);
});
