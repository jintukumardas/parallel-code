import { createEffect, createSignal, onCleanup } from 'solid-js';
import { errMessage, warn } from '../lib/log';
import { isAgentChat } from '../store/agent-chat';
import { effectiveAgentId } from '../store/agent-select';
import { sendPrompt, store } from '../store/store';
import { stageTaskPrompt } from '../store/staged-prompt';
import { watchAgentTurns, type AgentTurnEvent } from './agent-turns';
import { closeSpeech, speakForTask, speakingTaskId, stopSpeech } from './agent-speech';
import { createPushToTalk } from './create-push-to-talk';
import type { VoiceLine } from './create-voice-player';
import { createMicrophone, type Recorder } from './microphone';
import { needsInputLine, speakableReply } from './speakable';
import { downloadVoice, transcribeClip, voiceStatus } from './voice-api';
import { registerVoiceTalk } from './voice-talk-key';

/** How long a heard prompt waits on screen before it goes, so a mishearing can be caught. */
export const SEND_DELAY_MS = 2_500;
/** A press of the talk key held at least this long sends on release; a shorter one is a tap. */
const HOLD_MS = 400;

/** What was heard, waiting out its short delay, or for a busy chat agent, before it is sent. */
export interface PendingPrompt {
  text: string;
  /** When it will be sent (epoch ms); null while it waits for the agent to finish its turn. */
  sendsAt: number | null;
}

export interface AgentVoiceOptions {
  taskId: () => string;
  /** Whether this task is the one on screen: only it listens, and only it reads replies in full. */
  isActive: () => boolean;
  recorder?: Recorder;
  sendDelayMs?: number;
}

/** Live voice mode controllers; the audio device closes when the last one goes. */
let controllers = 0;

function taskName(taskId: string): string {
  return store.tasks[taskId]?.name.trim() || 'A task';
}

function agentName(agentId: string): string {
  return store.agents[agentId]?.def?.name ?? 'The agent';
}

/** The agent a spoken prompt goes to: the one selected in the task, else its first. */
function targetAgent(taskId: string): string | null {
  const task = store.tasks[taskId];
  return task ? effectiveAgentId(task) : null;
}

/**
 * A chat agent takes a prompt only between turns; its composer queues one
 * typed meanwhile, so a spoken one waits the same way. A terminal agent's
 * own input line takes typed-ahead text, so it never waits here.
 */
function chatAgentBusy(taskId: string, agentId: string): boolean {
  if (!isAgentChat(store.tasks[taskId], agentId)) return false;
  const chat = store.agents[agentId]?.chatState;
  return !chat || chat.status !== 'ready' || chat.requests.length > 0;
}

/**
 * Voice mode for one task: its agent's finished replies and questions are
 * spoken, and the talk key or mic button records a prompt that is sent after a
 * short, cancellable pause. Everything stops when the owner goes.
 */
export function createAgentVoice(options: AgentVoiceOptions) {
  const [line, setLine] = createSignal<VoiceLine | null>(null);
  const [pending, setPending] = createSignal<PendingPrompt | null>(null);
  let sendTimer: ReturnType<typeof setTimeout> | undefined;
  controllers++;

  /** What keeps the voice from working now, shown on the bar; null when it is ready. */
  async function voiceProblem(): Promise<VoiceLine | null> {
    const status = await voiceStatus().catch((err: unknown) => {
      warn('voice', `Could not check the voice: ${errMessage(err)}`);
      return null;
    });
    if (status?.state === 'ready') return null;
    if (!status) return { kind: 'message', text: 'Voice stopped' };
    if (status.state === 'downloading') {
      return { kind: 'message', text: 'The voice is still downloading.' };
    }
    return { kind: 'offer', totalBytes: status.totalBytes };
  }

  async function download(totalBytes: number): Promise<void> {
    setLine({ kind: 'downloading', bytes: 0, totalBytes });
    try {
      await downloadVoice((bytes) => setLine({ kind: 'downloading', bytes, totalBytes }));
      setLine(null);
    } catch (err) {
      warn('voice', `Voice download failed: ${errMessage(err)}`);
      const problem = await voiceProblem();
      setLine(problem?.kind === 'offer' ? { kind: 'failed', totalBytes } : problem);
    }
  }

  // Turning voice mode on checks the voice at once, so a missing download is offered before it is needed.
  void voiceProblem().then((problem) => {
    if (problem) setLine(problem);
  });

  function onTurn(event: AgentTurnEvent): void {
    const taskId = options.taskId();
    if (event.taskId !== taskId) return;
    if (event.kind === 'reply') {
      const spoken = options.isActive()
        ? speakableReply(event.text)
        : `${taskName(taskId)} has finished.`;
      speakForTask(taskId, spoken);
      return;
    }
    const ask = needsInputLine({
      prompt: event.prompt,
      toolName: event.toolName,
      detail: event.detail,
      agentName: agentName(event.agentId),
    });
    speakForTask(taskId, options.isActive() ? ask : `${taskName(taskId)}: ${ask}`);
  }
  watchAgentTurns(options.taskId, onTurn);

  function clearPending(): PendingPrompt | null {
    clearTimeout(sendTimer);
    sendTimer = undefined;
    const was = pending();
    setPending(null);
    return was;
  }

  async function sendNow(): Promise<void> {
    const prompt = pending();
    if (!prompt) return;
    const taskId = options.taskId();
    const agentId = targetAgent(taskId);
    if (!agentId) {
      clearPending();
      setLine({ kind: 'message', text: 'This task has no agent to talk to.' });
      return;
    }
    if (chatAgentBusy(taskId, agentId)) {
      // Sent by the effect below once the turn ends and nothing waits on an answer.
      clearTimeout(sendTimer);
      setPending({ text: prompt.text, sendsAt: null });
      return;
    }
    clearPending();
    try {
      // Never typed into a permission dialog: "yes" spoken to the agent must not approve a command.
      await sendPrompt(taskId, agentId, prompt.text, { stopOnQuestion: true });
    } catch (err) {
      warn('voice', `Could not send the spoken prompt: ${errMessage(err)}`);
      // Never lose what was said: it waits in the prompt box instead.
      stageTaskPrompt(taskId, prompt.text);
      setLine({ kind: 'message', text: "Couldn't send it, so it's in the prompt box." });
    }
  }

  /** Puts what was heard in the prompt box to edit, instead of sending it. */
  function edit(): void {
    const prompt = clearPending();
    if (prompt) stageTaskPrompt(options.taskId(), prompt.text);
  }

  function cancelPending(): void {
    clearPending();
  }

  // A prompt held for a busy chat agent goes the moment the agent is free.
  createEffect(() => {
    const prompt = pending();
    if (!prompt || prompt.sendsAt !== null) return;
    const taskId = options.taskId();
    const agentId = targetAgent(taskId);
    if (agentId && !chatAgentBusy(taskId, agentId)) void sendNow();
  });

  const talk = createPushToTalk({
    recorder: options.recorder ?? createMicrophone(),
    transcribe: transcribeClip,
    canTalk: () => options.isActive(),
    onPress: async () => {
      // Talking over the voice silences it, and a prompt waiting to go is replaced by the new one.
      stopSpeech();
      clearPending();
      const problem = await voiceProblem();
      if (problem) setLine(problem);
      return !problem;
    },
    onHeard: (text) => {
      const delay = options.sendDelayMs ?? SEND_DELAY_MS;
      setPending({ text, sendsAt: Date.now() + delay });
      sendTimer = setTimeout(() => void sendNow(), delay);
    },
    show: setLine,
    // The talk key is a chord the app's shortcut handler reports; its release is caught below.
    key: '\u0000',
  });

  // The talk key reaches the task on screen: a tap starts and the next tap sends; a hold sends on release.
  createEffect(() => {
    if (!options.isActive()) return;
    let downAt = 0;
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !downAt) return;
      const held = Date.now() - downAt;
      downAt = 0;
      if (held >= HOLD_MS && talk.listening()) void talk.release();
    };
    const unregister = registerVoiceTalk((event) => {
      if (event.repeat) return;
      downAt = Date.now();
      void talk.toggle();
    });
    window.addEventListener('keyup', onKeyUp);
    onCleanup(() => {
      unregister();
      window.removeEventListener('keyup', onKeyUp);
    });
  });

  // A task that leaves the screen stops listening; what it was saying finishes, then later replies are announced briefly.
  createEffect(() => {
    if (!options.isActive()) talk.cancel();
  });

  onCleanup(() => {
    clearPending();
    stopSpeech(options.taskId());
    controllers--;
    if (controllers === 0) closeSpeech();
  });

  return {
    line,
    dismissLine: () => setLine(null),
    download,
    pending,
    sendNow,
    edit,
    cancelPending,
    talk,
    speaking: () => speakingTaskId() === options.taskId(),
    stopSpeaking: () => stopSpeech(options.taskId()),
  };
}

export type AgentVoice = ReturnType<typeof createAgentVoice>;
