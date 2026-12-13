# The KivoBot demo

The eight steps of the demo in the product brief, with what to type and what you should see.
It uses real engines, so each message is a real turn on your plan. The whole demo is about
ten short turns.

## Before you start

1. Sign in to the engines you want to show: `claude auth login`, `codex login`. OpenCode's
   free models need no sign-in.
2. Run `bun run doctor`. Each engine you want should say "signed in". OpenCode can say
   "signed in" or "not signed in"; its free models work either way.
3. Optional: set up the team in one step instead of steps 1 and 2 below. Stop KivoBot first,
   then run this on an empty data folder:

   ```sh
   bun run scripts/demo-seed.ts --name "Your name" --cheap
   ```

   It creates Kivo on Claude Code, Researcher on Codex, and Scout on OpenCode's free DeepSeek
   model, gives each a job, and sends each a first message. It refuses a folder that already
   has bots. `--cheap` picks a Haiku model on Claude Code and the lowest effort on Codex.
   `bun run dev` uses `.kivobot-dev/` as its data folder, so pass `--data .kivobot-dev` to seed
   that one.

Start the app:

```sh
bun run dev
```

## 1. The app shows the engines

**Do:** on a new data folder the first run opens. Press **Get started**.

**Expect:** "Agent programs on this Mac" lists Claude Code, Codex, and OpenCode as Ready.
Each row carries its label: "Uses your plan limits" for Claude Code and Codex, and "Free
model. The provider may keep or train on prompts" for OpenCode's free models. Settings,
then Providers, shows the same, with each engine's version and plan.

## 2. Create Kivo, Researcher, and Scout

**Do:** finish the first run: type your name, keep Claude Code under "Runs on", and press
**Start chatting with Kivo**. Then press **New bot** (or Cmd+N):

| Name | Runs on | Model, from the picker above the message box |
|---|---|---|
| Researcher | Codex | The default model, lowest effort |
| Scout | OpenCode | `deepseek-v4.1-flash-free` |

**Expect:** each bot appears in the roster on the left and its chat opens.

## 3. Chat with each bot

**Type** in each chat, one at a time:

- Kivo: `Say hello in one line.`
- Researcher: `Name one fact about otters, in one line.`
- Scout: `List the files in your folder.`

**Expect:** your message shows at once. The bot's avatar shows Thinking, then Working with
the current action. The reply streams in. Scout's file listing shows as an activity line that
opens to the tool call. When the reply ends, the roster line shows its first words.

## 4. Approve a command

**Type** to Kivo: `Create a file called notes.txt with the word hello in it.`

**Expect:** a card above the message box shows what Kivo wants to do and the exact command or
path, with **Allow once**, **Always allow**, and **Deny**. Kivo's roster row moves to Needs
you. Press **Allow once**. Kivo finishes and says the file exists.

## 5. Kivo asks Researcher

**Type** to Kivo: `Ask Researcher for one fact about the Moon, then tell me what it said.`

**Expect:** Kivo's chat shows an "Ask Researcher" activity line, then Kivo repeats the answer.
Researcher's chat shows the request from Kivo and its reply.

## 6. A routine

**Type** to Kivo: `Every weekday at 9 am, check my folder and tell me what changed.`

**Expect:** a card shows the routine's name, the schedule in words ("At 09:00 AM, Monday
through Friday"), and the instruction. Press **Allow once**. The chat says "Saved routine".
Open Kivo's details (click Kivo's name above the chat, or Cmd+I), then the Routines tab. The
routine is listed. Click it and press **Run now**: Kivo runs it once and the result shows in
the chat.

## 7. Memory

**Do:** open Kivo's details, then the Memory tab.

**Expect:** Kivo's memory file and the shared file ("Shared facts"). A bot writes to its file
when it learns something worth keeping, so after a few short turns it may still be empty.
To show it, tell Kivo `Remember that I like short answers.` first. Press **Edit**, change a
line, press **Save**, and reload the page. The edit is still there.

## 8. Quit and reopen

**Do:** press Ctrl+C where `bun run dev` runs. Run `bun run dev` again.

**Expect:** the same bots, chats, routine, and memory. The tab you had open reconnects by
itself. If a bot was in the middle of a reply when you quit, its chat says "KivoBot stopped
while this was running. It was not run again."
