import fs from 'node:fs';
import { inspectCommand } from '../lib/bash-guard.js';

/**
 * `spec-gen hook bash` — PreToolUse hook for the Bash tool (registered by `spec-gen install`).
 * Acts only inside sg-* subagents. Never approves anything; any failure leaves the normal flow.
 */
export function run(_cmd, { positionals }) {
  if (positionals[0] !== 'bash') return 0;
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!String(input.agent_type ?? '').startsWith('sg-')) return 0;
    const reason = inspectCommand(input.tool_input?.command);
    if (reason) {
      const out = { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason };
      process.stdout.write(`${JSON.stringify({ hookSpecificOutput: out })}\n`);
    }
  } catch {
    // unreadable input: say nothing, the permission flow decides
  }
  return 0;
}
