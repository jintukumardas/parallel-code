import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VoiceSpeech } from '../../electron/shared/voice';

const audio = vi.hoisted(() => ({
  played: [] as string[],
  // Resolves the clip playing now, as if it had reached its end.
  finish: undefined as (() => void) | undefined,
  stops: 0,
  closes: 0,
}));

vi.mock('../store/store', () => ({ store: { voiceSpeed: 1.2 } }));
vi.mock('./speakable', () => ({
  // One chunk per sentence is enough to see the order.
  speakableChunks: (text: string) => text.split('|'),
}));
vi.mock('./voice-api', () => ({
  speakText: vi.fn((text: string, speed: number) =>
    Promise.resolve({
      samples: new Float32Array([speed]),
      sampleRate: 1,
      text,
    } as VoiceSpeech & { text: string }),
  ),
}));
vi.mock('./audio-out', () => ({
  createAudioOut: () => ({
    play: (speech: VoiceSpeech & { text: string }) => {
      audio.played.push(speech.text);
      return new Promise<void>((resolve) => {
        audio.finish = resolve;
      });
    },
    stop: () => {
      audio.stops++;
      audio.finish?.();
    },
    close: () => audio.closes++,
  }),
}));

import { speakText } from './voice-api';
import { closeSpeech, speakForTask, speakingTaskId, stopSpeech } from './agent-speech';

async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

/** Lets the clip playing now end, then lets the queue move on. */
async function endClip() {
  const finish = audio.finish;
  audio.finish = undefined;
  finish?.();
  await settle();
}

beforeEach(() => {
  audio.played = [];
  audio.finish = undefined;
  audio.stops = 0;
  audio.closes = 0;
  vi.mocked(speakText).mockClear();
});

afterEach(async () => {
  closeSpeech();
  await settle();
});

it('speaks each chunk in order at the saved speed and reports which task is speaking', async () => {
  speakForTask('task-a', 'One.|Two.');
  await settle();
  expect(audio.played).toEqual(['One.']);
  expect(speakingTaskId()).toBe('task-a');
  // The second sentence is voiced while the first plays.
  expect(vi.mocked(speakText).mock.calls).toEqual([
    ['One.', 1.2],
    ['Two.', 1.2],
  ]);

  await endClip();
  expect(audio.played).toEqual(['One.', 'Two.']);
  await endClip();
  expect(speakingTaskId()).toBeNull();
});

it('queues a second task behind the first instead of talking over it', async () => {
  speakForTask('task-a', 'A done.');
  speakForTask('task-b', 'B done.');
  await settle();
  expect(audio.played).toEqual(['A done.']);

  await endClip();
  expect(audio.played).toEqual(['A done.', 'B done.']);
  expect(speakingTaskId()).toBe('task-b');
});

it("stops one task's lines without touching another's", async () => {
  speakForTask('task-a', 'A one.|A two.');
  speakForTask('task-b', 'B done.');
  await settle();

  stopSpeech('task-a');
  await settle();

  expect(audio.stops).toBe(1);
  expect(audio.played).toEqual(['A one.', 'B done.']);
  expect(speakingTaskId()).toBe('task-b');
});

it('stopping a task that is only queued leaves the one speaking alone', async () => {
  speakForTask('task-a', 'A done.');
  speakForTask('task-b', 'B done.');
  await settle();

  stopSpeech('task-b');
  await endClip();

  expect(audio.stops).toBe(0);
  expect(audio.played).toEqual(['A done.']);
});

it('an interrupting line replaces what its task was saying', async () => {
  speakForTask('task-a', 'Old reply.|More.');
  await settle();

  speakForTask('task-a', 'Needs you.', { interrupt: true });
  await settle();

  expect(audio.played).toEqual(['Old reply.', 'Needs you.']);
});

it('ignores empty text and frees the device on close', async () => {
  speakForTask('task-a', '   ');
  await settle();
  expect(audio.played).toEqual([]);

  speakForTask('task-a', 'Hi.');
  await settle();
  closeSpeech();
  await settle();
  expect(audio.closes).toBe(1);
  expect(speakingTaskId()).toBeNull();
});
