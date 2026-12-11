import { For, Match, Show, Switch, type JSX } from 'solid-js';
import { VOICE_SPEEDS } from '../../../electron/shared/voice';
import { mod } from '../../lib/platform';
import { theme } from '../../lib/theme';
import { setVoiceModeEnabled, setVoiceSpeed, setVoiceToursEnabled, store } from '../../store/store';
import { createVoiceModel } from '../../voice/create-voice-model';
import { SettingsCard, SettingsCheckboxRow, settingsFieldStyle } from './settings-ui';

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const buttonStyle = {
  padding: '4px 10px',
  'border-radius': 'var(--radius-sm)',
  border: `1px solid ${theme.border}`,
  background: theme.bgElevated,
  color: theme.fg,
  'font-size': '12px',
  cursor: 'pointer',
};

function ModelRow(props: { model: ReturnType<typeof createVoiceModel> }): JSX.Element {
  const status = () => props.model.status();
  const button = (label: string, onClick: () => void) => (
    <button type="button" style={buttonStyle} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <div style={{ display: 'flex', 'align-items': 'center', gap: '10px', 'min-height': '26px' }}>
      <span
        style={{ flex: '1', 'font-size': '13px', color: theme.fg }}
        role={props.model.failed() ? 'alert' : undefined}
      >
        <Switch fallback="Checking the voice…">
          <Match when={status()?.state === 'ready'}>
            Voice on this computer ({megabytes(status()?.totalBytes ?? 0)} MB)
          </Match>
          <Match when={status()?.state === 'downloading'}>
            Downloading the voice… {megabytes(status()?.downloadedBytes ?? 0)} of{' '}
            {megabytes(status()?.totalBytes ?? 0)} MB
          </Match>
          <Match when={props.model.failed()}>The download failed.</Match>
          <Match when={status()?.state === 'missing'}>
            Needs a one-time download ({megabytes(status()?.totalBytes ?? 0)} MB)
          </Match>
        </Switch>
      </span>
      <Switch>
        <Match when={status()?.state === 'ready'}>
          {button('Remove', () => void props.model.remove())}
        </Match>
        <Match when={status()?.state === 'downloading'}>
          {button('Cancel', () => void props.model.cancel())}
        </Match>
        <Match when={status()?.state === 'missing'}>
          {button(props.model.failed() ? 'Retry' : 'Download', () => void props.model.download())}
        </Match>
      </Switch>
    </div>
  );
}

/** Voice in Settings › Experimental: the tours and voice mode switches, the voice download
 *  they share, and its speed. */
export function VoiceSettings(): JSX.Element {
  const model = createVoiceModel();
  const voiceUsed = () => store.voiceToursEnabled || store.voiceModeEnabled;
  // Off with the voice still downloaded, the row stays so the space can be freed.
  const showModel = () => {
    const state = model.status()?.state;
    return voiceUsed() || (state !== undefined && state !== 'missing');
  };
  return (
    <>
      <SettingsCheckboxRow
        label="Voice tours"
        checked={store.voiceToursEnabled}
        onChange={setVoiceToursEnabled}
        description="Document and plan tours get a Play button that narrates them like a presentation, and you can hold V or the mic button to ask the guide out loud. Speech and listening run on this computer after a one-time download; your voice never leaves it. English only."
      />
      <SettingsCheckboxRow
        label="Voice mode for agents"
        checked={store.voiceModeEnabled}
        onChange={setVoiceModeEnabled}
        description={`A mic button in each task's header turns voice mode on: the agent's finished replies are read aloud, and ${mod}+Shift+Space talks back (tap to start and again to send, or hold). Uses the same on-device voice as tours; nothing you say leaves this computer. English only.`}
      />
      <Show when={showModel()}>
        <SettingsCard gap="8px">
          <ModelRow model={model} />
          <Show when={voiceUsed()}>
            <label style={{ display: 'flex', 'align-items': 'center', gap: '10px' }}>
              <span style={{ flex: '1', 'font-size': '13px', color: theme.fg }}>Speed</span>
              <select
                value={String(store.voiceSpeed)}
                onChange={(e) => setVoiceSpeed(Number(e.currentTarget.value))}
                style={{ ...settingsFieldStyle, 'font-size': '13px', cursor: 'pointer' }}
              >
                <For each={VOICE_SPEEDS}>
                  {(speed) => <option value={String(speed)}>{speed}×</option>}
                </For>
              </select>
            </label>
          </Show>
        </SettingsCard>
      </Show>
    </>
  );
}
