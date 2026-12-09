import { createUniqueId, For, Show } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { theme, sectionLabelStyle } from '../lib/theme';
import type { ClaudeProfile } from '../ipc/types';

interface ClaudeLaunchOptionsProps {
  profiles: ClaudeProfile[];
  /** Config dir of the chosen profile; `''` is the default profile. */
  profileDir: string;
  /** Docker tasks get their own mounted credentials, so a host profile dir
   *  would point at a path the container cannot see. */
  dockerMode?: boolean;
  onProfileChange: (configDir: string) => void;
}

/**
 * Which login (`CLAUDE_CONFIG_DIR`) the Claude CLI starts on. Model and
 * reasoning level are chosen with the New Task model picker. Default leaves the
 * variable alone, so an unchanged panel launches exactly what it launched
 * before this control existed.
 */
export function ClaudeLaunchOptions(props: ClaudeLaunchOptionsProps) {
  // The default profile is offered whether or not `~/.claude` was found: it is
  // "don't set CLAUDE_CONFIG_DIR", which is always a valid choice.
  const namedProfiles = () => props.profiles.filter((p) => !p.isDefault);
  const profileId = createUniqueId();

  return (
    <div
      data-nav-field="claude-options"
      style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}
    >
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
        <label style={sectionLabelStyle} for={profileId}>
          Profile
        </label>
        <select
          id={profileId}
          class="form-select"
          disabled={props.dockerMode}
          title={
            props.dockerMode ? 'Docker tasks use the container’s own agent credentials.' : undefined
          }
          value={props.dockerMode ? '' : props.profileDir}
          onChange={(e) => props.onProfileChange(e.currentTarget.value)}
        >
          <Dynamic component="button" type="button">
            <Dynamic component="selectedcontent" />
          </Dynamic>
          <option value="">Default</option>
          <For each={namedProfiles()}>
            {(profile) => <option value={profile.configDir}>{profile.name}</option>}
          </For>
        </select>
      </div>

      <Show when={!props.dockerMode && props.profiles.length <= 1}>
        <span style={{ 'font-size': '11px', color: theme.fgSubtle }}>
          Add a profile by running Claude Code with{' '}
          <code>CLAUDE_CONFIG_DIR=~/.claude-&lt;name&gt;</code> once; it then appears here.
        </span>
      </Show>
    </div>
  );
}
