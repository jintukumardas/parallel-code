import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentVoiceBar } from './AgentVoiceBar';
import type { AgentVoice, PendingPrompt } from '../voice/create-agent-voice';
import type { VoiceLine } from '../voice/create-voice-player';

vi.mock('../voice/create-agent-voice', () => ({ createAgentVoice: vi.fn() }));

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.innerHTML = '';
});

function fakeVoice() {
  const [line, setLine] = createSignal<VoiceLine | null>(null);
  const [pending, setPending] = createSignal<PendingPrompt | null>(null);
  const [listening, setListening] = createSignal(false);
  const [speaking, setSpeaking] = createSignal(false);
  const [canTalk, setCanTalk] = createSignal(true);
  const voice = {
    line,
    dismissLine: vi.fn(() => setLine(null)),
    download: vi.fn(() => Promise.resolve()),
    pending,
    sendNow: vi.fn(() => Promise.resolve()),
    edit: vi.fn(),
    cancelPending: vi.fn(),
    talk: {
      listening,
      canTalk,
      press: vi.fn(() => Promise.resolve()),
      release: vi.fn(() => Promise.resolve()),
      cancel: vi.fn(),
      toggle: vi.fn(() => Promise.resolve()),
    },
    speaking,
    stopSpeaking: vi.fn(),
  } satisfies AgentVoice;
  return { voice, setLine, setPending, setListening, setSpeaking, setCanTalk };
}

function mount(voice: AgentVoice): HTMLElement {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <AgentVoiceBar voice={voice} />, container);
  return container;
}

const buttonNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === name || button.getAttribute('aria-label') === name,
  );

it('says how to talk while idle', () => {
  const { voice } = fakeVoice();
  const container = mount(voice);

  expect(container.textContent).toMatch(/Voice on · (Cmd|Ctrl)\+Shift\+Space to talk/);
  expect(buttonNamed(container, 'Talk to the agent')).toBeDefined();
});

it('shows what was heard with send, edit and cancel', () => {
  const { voice, setPending } = fakeVoice();
  const container = mount(voice);
  setPending({ text: 'run the tests', sendsAt: Date.now() + 1_000 });

  expect(container.textContent).toContain('“run the tests”');
  expect(container.textContent).toContain('Sending…');
  buttonNamed(container, 'Send now')?.click();
  buttonNamed(container, 'Edit')?.click();
  buttonNamed(container, 'Cancel')?.click();
  expect(voice.sendNow).toHaveBeenCalledOnce();
  expect(voice.edit).toHaveBeenCalledOnce();
  expect(voice.cancelPending).toHaveBeenCalledOnce();
});

it('says a prompt waits for a busy agent, with no Send now', () => {
  const { voice, setPending } = fakeVoice();
  const container = mount(voice);
  setPending({ text: 'and then deploy', sendsAt: null });

  expect(container.textContent).toContain('Sends when the agent finishes');
  expect(buttonNamed(container, 'Send now')).toBeUndefined();
});

it('offers the download and shows its progress', () => {
  const { voice, setLine } = fakeVoice();
  const container = mount(voice);
  setLine({ kind: 'offer', totalBytes: 114_000_000 });

  expect(container.textContent).toContain('one-time download (114 MB)');
  buttonNamed(container, 'Download')?.click();
  expect(voice.download).toHaveBeenCalledWith(114_000_000);

  setLine({ kind: 'downloading', bytes: 57_000_000, totalBytes: 114_000_000 });
  expect(container.textContent).toContain('57 of 114 MB');
});

it('shows listening on the pressed mic, and speaking with a Stop', () => {
  const { voice, setListening, setSpeaking } = fakeVoice();
  const container = mount(voice);

  setListening(true);
  expect(container.textContent).toContain('Listening…');
  expect(buttonNamed(container, 'Send what you said')?.getAttribute('aria-pressed')).toBe('true');

  setListening(false);
  setSpeaking(true);
  buttonNamed(container, 'Stop')?.click();
  expect(voice.stopSpeaking).toHaveBeenCalledOnce();
});

it('talks from the mic button by click, and disables it when the task cannot listen', () => {
  const { voice, setCanTalk } = fakeVoice();
  const container = mount(voice);
  const mic = buttonNamed(container, 'Talk to the agent');

  mic?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  expect(voice.talk.toggle).toHaveBeenCalledOnce();

  setCanTalk(false);
  expect(mic?.hasAttribute('disabled')).toBe(true);
});
