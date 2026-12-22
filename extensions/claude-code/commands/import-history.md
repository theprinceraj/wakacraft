---
description: Add agent time from past Claude Code sessions to your wakacraft dashboard
argument-hint: '[--days 90] [--dir path/to/.claude]'
allowed-tools: Bash(node:*)
---

Import agent time from the transcripts on this machine:

1. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/import-history.mjs" $ARGUMENTS`. It sends nothing.
2. Show the user the totals per project. Say which server they would go to, that they are estimates, and that project names and session times will be
   sent to their wakacraft server, but no prompts, replies or code.
3. Ask whether to send them. Only if they agree, run the same command again with `--send` added and report the result.
