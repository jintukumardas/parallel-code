import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentTurnEvent } from './agent-turns';
import type { Recorder } from './microphone';

const turns = vi.hoisted(() => ({ emit: (_event: AgentTurnEvent) => {} }));
const speech = vi.hoisted(() => ({
  lines: [] as { taskId: string; text: string }[],
  stops: [] as (string | undefined)[],
  closes: 0,
}));
const state = vi.hoisted(() => ({
  set: (_path: string[], _value: unknown) => {},
}));

vi.mock('../store/store', () => {
  const [store, setStore] = createStore({
    voiceSpeed: 1,
    tasks: {
      task: { id: 'task', name: 'Fix login', agentIds: ['agent'], selectedAgentId: 'agent' },
    } as Record<string, { id: string; name: string; agentIds: string[]; selectedAgentId?: string }>,
    agents: {
      agent: { def: { name: 'Claude' } },
    } as Record<
      string,
      {
        def?: { name: string };
        chatState?: { status: string; requests: unknown[] };
      }
    >,
  });
  state.set = (path, value) => (setStore as (...args: unknown[]) => void)(...path, value);
  return { store, sendPrompt: vi.fn(() => Promise.resolve()) };
});
vi.mock('../store/agent-chat', async () => {
  const { store } = await import('../store/store');
  return {
    isAgentChat: (_task: unknown, agentId: string) =>
      store.agents[agentId]?.chatState !== undefined,
  };
});
vi.mock('../store/staged-prompt', () => ({ stageTaskPrompt: vi.fn() }));
vi.mock('./agent-turns', () => ({
  watchAgentTurns: (_taskId: () => string, onEvent: (event: AgentTurnEvent) => void) => {
    turns.emit = onEvent;
  },
}));
vi.mock('./agent-speech', () => ({
  speakForTask: (taskId: string, text: string) => speech.lines.push({ taskId, text }),
  stopSpeech: (taskId?: string) => speech.stops.push(taskId),
  closeSpeech: () => speech.closes++,
  speakingTaskId: () => null,
}));
vi.mock('./speakable', () => ({
  speakableReply: (text: string) => `spoken: ${text}`,
  needsInputLine: (input: { prompt: string; detail?: string; agentName?: string }) =>
    `${input.agentName} needs ${input.prompt} ${input.detail ?? ''}`.trim(),
}));
vi.mock('./voice-api', () => ({
  voiceStatus: vi.fn(() => Promise.resolve({ state: 'ready', downloadedBytes: 0, totalBytes: 9 })),
  downloadVoice: vi.fn(() => Promise.resolve()),
  transcribeClip: vi.fn(() => Promise.resolve('run the tests')),
}));

import { sendPrompt } from '../store/store';
import { stageTaskPrompt } from '../store/staged-prompt';
import { pressVoiceTalk } from './voice-talk-key';
import { voiceStatus } from './voice-api';
import { createAgentVoice, type AgentVoice } from './create-agent-voice';

let dispose: (() => void) | undefined;

function fakeRecorder(): Recorder {
  return {
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(new Float32Array(16_000)),
    cancel: vi.fn(),
  };
}

function mount(active = true) {
  const [isActive, setActive] = createSignal(active);
  let voice: AgentVoice | undefined;
  createRoot((done) => {
    dispose = done;
    voice = createAgentVoice({
      taskId: () => 'task',
      isActive,
      recorder: fakeRecorder(),
      sendDelayMs: 1_000,
    });
  });
  if (!voice) throw new Error('voice not created');
  return { voice, setActive };
}

async function flush() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/** Talks through the shortcut: down, held for `ms`, then up. */
async function sayWithKey(ms: number) {
  pressVoiceTalk(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
  await flush();
  vi.advanceTimersByTime(ms);
  window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' }));
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  speech.lines = [];
  speech.stops = [];
  speech.closes = 0;
  vi.mocked(sendPrompt).mockClear();
  vi.mocked(stageTaskPrompt).mockClear();
  state.set(['agents', 'agent', 'chatState'], undefined);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.useRealTimers();
});

it('reads a finished reply in full on screen, and only announces it in the background', () => {
  const { setActive } = mount();
  turns.emit({ kind: 'reply', taskId: 'task', agentId: 'agent', text: 'All tests pass.' });
  setActive(false);
  turns.emit({ kind: 'reply', taskId: 'task', agentId: 'agent', text: 'Done again.' });

  expect(speech.lines).toEqual([
    { taskId: 'task', text: 'spoken: All tests pass.' },
    { taskId: 'task', text: 'Fix login has finished.' },
  ]);
});

it('says when the agent needs input, naming the task when it is not on screen', () => {
  const { setActive } = mount();
  turns.emit({
    kind: 'needs-input',
    taskId: 'task',
    agentId: 'agent',
    prompt: 'permission',
    detail: 'npm test',
  });
  setActive(false);
  turns.emit({ kind: 'needs-input', taskId: 'task', agentId: 'agent', prompt: 'question' });

  expect(speech.lines.map((line) => line.text)).toEqual([
    'Claude needs permission npm test',
    'Fix login: Claude needs question',
  ]);
});

it('holds what it heard on screen, then sends it to the agent without typing into a dialog', async () => {
  const { voice } = mount();
  await sayWithKey(600);

  expect(voice.pending()?.text).toBe('run the tests');
  expect(sendPrompt).not.toHaveBeenCalled();
  // Talking silenced the voice first.
  expect(speech.stops).toContain(undefined);

  vi.advanceTimersByTime(1_000);
  await flush();
  expect(sendPrompt).toHaveBeenCalledWith('task', 'agent', 'run the tests', {
    stopOnQuestion: true,
  });
  expect(voice.pending()).toBeNull();
});

it('a tap starts listening and the next tap sends', async () => {
  const { voice } = mount();
  await sayWithKey(50);
  expect(voice.talk.listening()).toBe(true);

  vi.advanceTimersByTime(800);
  await sayWithKey(50);
  expect(voice.talk.listening()).toBe(false);
  expect(voice.pending()?.text).toBe('run the tests');
});

it('cancel drops what was heard and edit puts it in the prompt box instead', async () => {
  const { voice } = mount();
  await sayWithKey(600);
  voice.cancelPending();
  vi.advanceTimersByTime(2_000);
  await flush();
  expect(sendPrompt).not.toHaveBeenCalled();

  await sayWithKey(600);
  voice.edit();
  vi.advanceTimersByTime(2_000);
  await flush();
  expect(sendPrompt).not.toHaveBeenCalled();
  expect(stageTaskPrompt).toHaveBeenCalledWith('task', 'run the tests');
});

it('keeps what was said in the prompt box when the agent refuses it', async () => {
  vi.mocked(sendPrompt).mockRejectedValueOnce(new Error('waiting on a question'));
  const { voice } = mount();
  await sayWithKey(600);
  await voice.sendNow();

  expect(stageTaskPrompt).toHaveBeenCalledWith('task', 'run the tests');
  expect(voice.line()).toEqual({
    kind: 'message',
    text: "Couldn't send it, so it's in the prompt box.",
  });
});

it('waits for a busy chat agent to finish its turn before sending', async () => {
  state.set(['agents', 'agent', 'chatState'], { status: 'working', requests: [] });
  const { voice } = mount();
  await sayWithKey(600);
  await voice.sendNow();

  expect(sendPrompt).not.toHaveBeenCalled();
  expect(voice.pending()).toEqual({ text: 'run the tests', sendsAt: null });

  state.set(['agents', 'agent', 'chatState'], { status: 'ready', requests: [] });
  await flush();
  expect(sendPrompt).toHaveBeenCalledWith('task', 'agent', 'run the tests', {
    stopOnQuestion: true,
  });
});

it('does not listen for a task that is not on screen', async () => {
  const { voice } = mount(false);
  await sayWithKey(600);

  expect(voice.talk.listening()).toBe(false);
  expect(voice.pending()).toBeNull();
});

it('offers the download when the voice is missing, before anything is said', async () => {
  vi.mocked(voiceStatus).mockResolvedValueOnce({
    state: 'missing',
    downloadedBytes: 0,
    totalBytes: 114_000_000,
  });
  const { voice } = mount();
  await flush();

  expect(voice.line()).toEqual({ kind: 'offer', totalBytes: 114_000_000 });
});

it('stops its voice and frees the device when the last voice mode closes', () => {
  mount();
  dispose?.();
  dispose = undefined;

  expect(speech.stops).toContain('task');
  expect(speech.closes).toBe(1);
});
