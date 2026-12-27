#!/usr/bin/env bash
set -euo pipefail

INPUT=$(cat)
# Extract command from JSON without jq — grep for tool_input.command value
COMMAND=$(echo "$INPUT" | sed -n 's/.*"command"\s*:\s*"\([^"]*\)".*/\1/p' | head -1)

BLOCKED_PATTERNS=(
  "git stash"
  "git checkout"
  "git reset --hard"
  "git clean"
  "git rm --cached"
)

for pattern in "${BLOCKED_PATTERNS[@]}"; do
  if echo "$COMMAND" | grep -qF "$pattern"; then
    cat <<DENY
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "Blocked destructive git command: '$pattern'. Use 'git switch' (branch) / 'git restore' (file) instead of checkout. See CLAUDE.md Git 安全纪律."
  }
}
DENY
    exit 0
  fi
done

exit 0
