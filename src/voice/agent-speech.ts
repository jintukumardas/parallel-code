import { createSignal } from 'solid-js';
import type { VoiceSpeech } from '../../electron/shared/voice';
import { errMessage, warn } from '../lib/log';
import { store } from '../store/store';
import { createAudioOut, type AudioOut } from './audio-out';
import { speakableChunks } from './speakable';
import { speakText } from './voice-api';

/**
 * One voice for every task in voice mode: lines queue, so two agents that
 * finish together take turns instead of talking over each other. The newest
 * request to stop always wins over anything queued or playing.
 */

interface Utterance {
  taskId: string;
  text: string;
}

const [speakingTask, setSpeakingTask] = createSignal<string | null>(null);
/** The task whose line is playing now, or null when the voice is quiet. */
export const speakingTaskId = speakingTask;

let out: AudioOut | undefined;
let queue: Utterance[] = [];
// Bumped by every stop; playback that finds it moved on goes no further.
let run = 0;
let draining = false;

function voiced(text: string | undefined): Promise<VoiceSpeech> | null {
  if (text === undefined) return null;
  const speech = speakText(text, store.voiceSpeed);
  // A clip voiced ahead of need may never be awaited once a stop moves on.
  speech.catch(() => undefined);
  return speech;
}

async function playUtterance(token: number, utterance: Utterance): Promise<void> {
  const chunks = speakableChunks(utterance.text);
  // The next sentence is voiced while the current one plays, so there is no gap between them.
  let next = voiced(chunks[0]);
  for (let i = 0; next; i++) {
    const speech = await next;
    if (token !== run) return;
    next = voiced(chunks[i + 1]);
    out ??= createAudioOut();
    await out.play(speech);
    if (token !== run) return;
  }
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const token = run;
      setSpeakingTask(item.taskId);
      try {
        await playUtterance(token, item);
      } catch (err) {
        warn('voice', `Could not speak the agent's reply: ${errMessage(err)}`);
      }
    }
  } finally {
    draining = false;
    setSpeakingTask(null);
  }
}

/** Queues a line to be spoken for a task; `interrupt` drops whatever that task had playing or queued. */
export function speakForTask(
  taskId: string,
  text: string,
  options?: { interrupt?: boolean },
): void {
  if (!text.trim()) return;
  if (options?.interrupt) stopSpeech(taskId);
  queue.push({ taskId, text });
  void drain();
}

/** Stops the voice at once: one task's lines, or everything when no task is named. */
export function stopSpeech(taskId?: string): void {
  queue = taskId ? queue.filter((item) => item.taskId !== taskId) : [];
  if (taskId === undefined || speakingTask() === taskId) {
    run++;
    out?.stop();
    setSpeakingTask(null);
    // The loop is waiting on the stopped clip; it wakes, sees the new run and takes the next line.
  }
}

/** Stops everything and frees the audio device, for when no task is in voice mode any more. */
export function closeSpeech(): void {
  stopSpeech();
  out?.close();
  out = undefined;
}
