import type { AgentDef } from '../ipc/types';
import { effortInArgs, modelInArgs } from './agent-args';

/** Env var the Claude CLI reads to pick which config dir (profile) to use. */
export const CLAUDE_CONFIG_DIR_ENV = 'CLAUDE_CONFIG_DIR';

function baseCommand(command: string): string {
  return command.split('/').pop() ?? command;
}

/**
 * Whether the agent reads `CLAUDE_CONFIG_DIR`, so the profile picker applies.
 * Matched on the command rather than the agent id so a custom agent wrapping
 * the same CLI (a second profile, an absolute path) gets the controls too.
 */
export function supportsClaudeLaunchOptions(agentDef: Pick<AgentDef, 'command'> | null): boolean {
  return !!agentDef && baseCommand(agentDef.command) === 'claude';
}

/**
 * Env overriding the agent's own profile for one task. Empty for the default
 * profile so an inherited `CLAUDE_CONFIG_DIR` — or one an agent def sets — keeps
 * working, and empty under Docker, where the host path does not exist inside the
 * container (container auth is mounted separately, see buildDockerCredentialMounts).
 */
export function taskProfileEnv(
  task: { agentProfileDir?: string; dockerMode?: boolean },
  agentDef: Pick<AgentDef, 'command'> | null,
): Record<string, string> {
  if (!task.agentProfileDir || task.dockerMode) return {};
  if (!supportsClaudeLaunchOptions(agentDef)) return {};
  return { [CLAUDE_CONFIG_DIR_ENV]: task.agentProfileDir };
}

/** Picker label for a config dir: `/home/me/.claude-work` → "work", matching
 *  the naming the backend's discovery produces. */
export function profileLabelForDir(configDir: string): string {
  const base = configDir.split('/').filter(Boolean).pop() ?? configDir;
  const suffix = /^\.claude-(.+)$/.exec(base);
  return suffix ? suffix[1] : base.replace(/^\./, '');
}

export interface LaunchOptionsBadge {
  label: string;
  title: string;
}

/**
 * Short "what is this task actually running" chip for the agent terminal, or
 * null when the task launches the CLI's own defaults and there is nothing worth
 * saying. The profile comes from `taskProfileEnv`, so the chip can never claim a
 * profile the spawn does not set — under Docker it drops out of both. Model and
 * effort are read from the pane's launch args, where the New Task picker puts
 * them.
 */
export function launchOptionsBadge(
  task: { agentProfileDir?: string; dockerMode?: boolean },
  agentDef: Pick<AgentDef, 'command' | 'args'> | null,
): LaunchOptionsBadge | null {
  if (!agentDef || !supportsClaudeLaunchOptions(agentDef)) return null;
  const model = modelInArgs(agentDef.args ?? []);
  const effort = effortInArgs(agentDef.args ?? []);

  const profileDir = taskProfileEnv(task, agentDef)[CLAUDE_CONFIG_DIR_ENV];
  const parts: Array<{ label: string; title: string }> = [];
  if (profileDir) {
    parts.push({
      label: profileLabelForDir(profileDir),
      title: `Profile: ${profileLabelForDir(profileDir)} (${profileDir})`,
    });
  }
  if (model) parts.push({ label: model, title: `Model: ${model}` });
  if (effort) parts.push({ label: effort, title: `Effort: ${effort}` });
  if (parts.length === 0) return null;

  return {
    label: parts.map((p) => p.label).join(' · '),
    title: parts.map((p) => p.title).join('\n'),
  };
}
