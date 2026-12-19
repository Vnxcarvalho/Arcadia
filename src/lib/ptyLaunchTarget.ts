import { useProjectsStore } from '../stores/projectsStore'
import { resolveAgentCliCommand } from './agentProviders'
import type { AgentType } from './types'

/**
 * What to spawn for a tab: the agent CLI, or — for a plain shell tab, which has no CLI — the shell
 * the user configured. Both fields derive from the same tab type, so they are returned together and
 * spread into `spawnPty`/`restartPty`; keeping them apart let restart paths drop the shell override.
 *
 * The backend ignores an override that no longer resolves to a file, so a stale setting degrades to
 * the per-platform auto-detect instead of failing the spawn.
 *
 * Bare shells spawned outside a tab (the agent installer's `irm … | iex` pipelines) deliberately do
 * not come through here: they need the detected PowerShell, not the user's shell of choice.
 */
export function ptyLaunchTarget(type: AgentType | null | undefined): {
  command: string | undefined
  launcherOverride: string | undefined
  shellIntegration: boolean
} {
  // Plugin-provided agents have a CLI too; only a plain shell tab has none.
  const command = type ? resolveAgentCliCommand(type) : undefined
  if (command) return { command, launcherOverride: undefined, shellIntegration: false }
  const { preferences } = useProjectsStore.getState()
  // The Command Prompt is a shell tab too, opened directly; the backend finds cmd.exe on PATH.
  if (type === 'cmd') {
    return {
      command: undefined,
      launcherOverride: 'cmd.exe',
      shellIntegration: preferences.enabledFeatures.terminalAutocomplete,
    }
  }
  return {
    command: undefined,
    launcherOverride: preferences.shellPath ?? undefined,
    // The backend only acts on it for a plain PowerShell; any other shell ignores it.
    shellIntegration: preferences.enabledFeatures.terminalAutocomplete,
  }
}
