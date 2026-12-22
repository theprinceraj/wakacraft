# wakacraft for Claude Code

Records how long Claude Code works on each project and shows it as **agent time** on your
[wakacraft](https://wakacraft.tech) dashboard.

## Install

Needs Claude Code 2.1.335 or later and Node.js 20 or later. In Claude Code, run:

```
/plugin install wakacraft --marketplace theprinceraj/wakacraft
```

It asks for an API key, which you create under **Settings → API keys**. Leave it empty if wakacraft's VS Code or Zed
extension is already set up on the machine, because they share `~/.wakacraft/.wakatime.cfg`. If you self-host wakacraft,
also set the server URL. Then restart any open sessions.

If you use several Claude Code profiles (`CLAUDE_CONFIG_DIR`), install it in each. A profile's agent time only goes to the
account set in that profile.

If you use WakaTime's `claude-code-wakatime` plugin only for wakacraft, uninstall it. This plugin does its job too.

## What counts as agent time

- A turn counts from your prompt until Claude stops, including builds and tests that run for up to two hours.
- Time spent waiting for you, at a permission prompt or a question, doesn't count.
- Sessions running side by side each count in full, so two sessions working for an hour make two hours. Subagents are
  part of their session and don't add extra time.
- If Claude Code crashes or the machine sleeps, the turn ends at its last activity.

Agent time is never added to your coding time, which stays comparable with WakaTime.

## Past sessions

`/wakacraft:import-history` estimates agent time from the transcripts already on your machine. It shows you the totals
before anything is sent. Transcripts don't record permission prompts, so any silence over 15 minutes is left out.

## What it sends

- For each turn: when it started, paused and ended, a session id, the project and branch names, and your machine name.
- Coding time, tokens and line changes, read from Claude Code's transcripts by
  [wakatime-cli](https://github.com/wakatime/wakatime-cli). The plugin downloads it to `~/.wakacraft` if it isn't there.

It never sends prompts, replies, commands or their output. Offline, turns wait in `~/.wakacraft/claude-code` and are
sent later. Problems are logged to `plugin.log` in the same folder.

## License

[AGPL-3.0](LICENSE)
