import { Match, Show, Switch, type JSX } from 'solid-js';
import { mod } from '../lib/platform';
import { createAgentVoice, type AgentVoice } from '../voice/create-agent-voice';
import type { VoiceLine } from '../voice/create-voice-player';
import { MicIcon } from './icons';
import './AgentVoiceBar.css';

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);
/** A press of the mic button shorter than this is a click: it starts, and the next click sends. */
const TAP_MS = 400;
export const TALK_HINT = `${mod}+Shift+Space`;

/** One state of the voice line; each kind brings its own words and actions. */
function lineContent(line: VoiceLine, voice: AgentVoice): JSX.Element {
  switch (line.kind) {
    case 'offer':
    case 'failed':
      return (
        <>
          <span role={line.kind === 'failed' ? 'alert' : undefined}>
            {line.kind === 'failed'
              ? 'The voice download failed.'
              : `Voice mode needs a one-time download (${megabytes(line.totalBytes)} MB).`}
          </span>
          <button
            type="button"
            class="agent-voice-action"
            onClick={() => void voice.download(line.totalBytes)}
          >
            {line.kind === 'failed' ? 'Retry' : 'Download'}
          </button>
        </>
      );
    case 'downloading':
      return (
        <span role="status">
          Downloading the voice… {megabytes(line.bytes)} of {megabytes(line.totalBytes)} MB
        </span>
      );
    case 'message':
      return (
        <>
          <span role="status">{line.text}</span>
          <button type="button" class="agent-voice-action" onClick={() => voice.dismissLine()}>
            OK
          </button>
        </>
      );
  }
}

/**
 * Voice mode's one strip, overlaid on the agent terminal's bottom edge so it
 * never moves the terminal: what was heard and when it goes, what the voice is
 * doing, or how to talk. The mic button talks without the keyboard.
 */
export function AgentVoiceBar(props: { voice: AgentVoice }): JSX.Element {
  const talk = () => props.voice.talk;
  const listening = () => talk().listening();
  let downAt = 0;
  return (
    <div class="agent-voice-bar" role="group" aria-label="Voice mode">
      <button
        type="button"
        class="agent-voice-mic"
        aria-label={listening() ? 'Send what you said' : 'Talk to the agent'}
        title={listening() ? `Send (${TALK_HINT})` : `Talk (${TALK_HINT}, tap or hold)`}
        aria-pressed={listening()}
        disabled={!talk().canTalk() && !listening()}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          downAt = Date.now();
          void talk().toggle();
        }}
        onPointerUp={() => {
          if (listening() && Date.now() - downAt >= TAP_MS) void talk().release();
        }}
        // Keyboard presses only; a pointer press was handled on the way down.
        onClick={(event) => event.detail === 0 && void talk().toggle()}
      >
        <MicIcon size={13} />
      </button>
      <div class="agent-voice-text">
        <Switch fallback={<span class="agent-voice-hint">Voice on · {TALK_HINT} to talk</span>}>
          <Match when={props.voice.pending()}>
            {(prompt) => (
              <>
                <span class="agent-voice-heard" title={prompt().text}>
                  “{prompt().text}”
                </span>
                <span class="agent-voice-hint">
                  {prompt().sendsAt === null ? 'Sends when the agent finishes' : 'Sending…'}
                </span>
                <Show when={prompt().sendsAt !== null}>
                  <button
                    type="button"
                    class="agent-voice-action is-primary"
                    onClick={() => void props.voice.sendNow()}
                  >
                    Send now
                  </button>
                </Show>
                <button type="button" class="agent-voice-action" onClick={() => props.voice.edit()}>
                  Edit
                </button>
                <button
                  type="button"
                  class="agent-voice-action"
                  onClick={() => props.voice.cancelPending()}
                >
                  Cancel
                </button>
              </>
            )}
          </Match>
          <Match when={props.voice.line()} keyed>
            {(line) => lineContent(line, props.voice)}
          </Match>
          <Match when={listening()}>
            <span class="agent-voice-live" role="status">
              Listening…
            </span>
          </Match>
          <Match when={props.voice.speaking()}>
            <span class="agent-voice-live" role="status">
              Speaking
            </span>
            <button
              type="button"
              class="agent-voice-action"
              onClick={() => props.voice.stopSpeaking()}
            >
              Stop
            </button>
          </Match>
        </Switch>
      </div>
    </div>
  );
}

/** Voice mode for a task while it is on: the controller lives exactly as long as this does. */
export function AgentVoiceMode(props: { taskId: string; isActive: boolean }): JSX.Element {
  const voice = createAgentVoice({
    taskId: () => props.taskId,
    isActive: () => props.isActive,
  });
  return <AgentVoiceBar voice={voice} />;
}
