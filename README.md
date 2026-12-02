# side-chat

A Claude Code mod that opens a side chat beside the main chat. The side chat talks to a fork of the conversation: it knows everything the main thread knows, and the main thread does not see it.

Use it to ask a quick question about the work while Claude goes on with the main task, without a new turn in the main thread and without a change to its context.

![The side chat pane next to the main thread, which runs its tests](docs/pane.svg)

The picture is drawn to match the terminal, not captured from it.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install side-chat --marketplace popoffvg/side-chat
```

Answer `y` to add the marketplace, then pick a scope (user scope is first).

From a shell:

```sh
claude plugin install side-chat --marketplace popoffvg/side-chat
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `popoffvg/side-chat`, then **Add plugin**.

The mod needs a Claude Code build that loads mods (hooks modules).

## Usage

| Action | What it does |
| --- | --- |
| `/side` | Opens the side chat pane. |
| `/side <question>` | Opens the pane and asks the question. |
| type in the pane, then `send` | Asks the next question. The side chat keeps its own thread. |
| **Use in prompt** | Adds the last side-chat answer to the main prompt box. |
| **New** | Clears the side-chat thread. |
| **Close** or `Esc` | Closes the pane. The thread stays for the session. |

See [examples/](examples/) for sample sessions.

## How it works

```
/side <question>
   └─► $.agent.spawn({ subagentType: 'fork', prompt: side-chat turns so far + question })
          ├─ the fork works in the background with every tool and skill, under your normal permission rules
          └─► agent.report: the answer goes into the pane; the main thread gets no notice
```

- The fork is a background subagent with the main conversation, its model, its tools, and its skills. `/side /prompt <use case>` runs the `prompt` skill in the fork.
- The mod does not limit the tools. A call of the fork gets the same permission verdict as a call of the main thread, so a deny rule in your settings still blocks it.
- The fork and the main thread can edit the same files at the same time. Give the side chat a task that does not touch the files of the main task.
- Before the first turn of a session, and after `/clear`, there is nothing to fork. The mod then starts the `Explore` agent with no history, and the pane says why the fork did not start before Explore answers.
- The side-chat thread is session state: it lives through a reload of the mod and ends with the session.

## Development

```sh
claude --plugin-dir ~/path/to/side-chat   # run a session with the mod loaded
claude plugin validate ~/path/to/side-chat
```

The engine writes the API types to `.claude-plugin/types/` when it loads the mod. Then `tsc -p .` type-checks it.

## License

[MIT](LICENSE)
