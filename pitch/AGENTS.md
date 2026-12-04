# pitch/: the demo video

The context for the 2-minute submission video. Owner: Dere. This folder holds words and decisions, not media.
Read the root `AGENTS.md` and `docs/demo.md` first.

## Files

| File       | What it holds                                                                                   | Who writes it                       |
| ---------- | ----------------------------------------------------------------------------------------------- | ----------------------------------- |
| `brief.md` | The facts the video may use, each with its source. No fact enters the script unless it is here. | Any agent, checked against the repo |
| `pitch.md` | The story, the hook, the narration, the shot list and the look. The draft that Dere reviews.    | The creative agent (Gemini Neon)    |
| `refs/`    | Reference photos and clips of Dere for the Seedance character sheet. Ignored by git.            | Dere                                |

## Who does what

| Work                                                                           | Agent                                              |
| ------------------------------------------------------------------------------ | -------------------------------------------------- |
| Script, hook, narration, story, shot ideas, any creative rewrite of `pitch.md` | A **Gemini Neon** subagent (`gemini-4-neon-high`)  |
| Rendering: reference images, Seedance shots, voice, graphics, music, the edit  | An **Opus** agent, driving the `ugc-ciola` tooling |

When you are the Opus agent and the script needs to change, send the change to a Gemini Neon subagent. Do not
rewrite the creative text yourself.

## Tooling

The video is made with the `demo-video` pipeline of the separate `ugc-ciola` repository (`/Users/dere/ugc-ciola`).

- Procedure: `ugc-ciola/.agents/skills/demo-video/SKILL.md` and the pages next to it (`story.md`, `seedance.md`,
  `references.md`, `graphics.md`, `music.md`).
- Taste: `ugc-ciola/docs/demo-videos/taste.md`. Read it before every script and every edit.
- The run folder: `ugc-ciola/runs/demo-calibre/`. Copy `brief.md` there as the run's `brief.md`, and turn the
  approved `pitch.md` into the run's `script/script.md` and `script/voiceover.txt`.
- Work only inside that run folder in `ugc-ciola`. Never commit per-video files there (its rule 6).
- Mock every live-action shot with `ugc h3` before any Seedance money (`ugc-ciola/docs/tools/h3.md`). It films
  FastH3-Omni and Pika H3 Flex takes on Reactor, one file per take. Dere stars the best take per shot in the review
  UI at `http://localhost:4600/#/demo-calibre/clips`. Read the stars with `uv run ugc review clips --run demo-calibre`.

## Rules

- Every paid generation needs Dere's approval with its prompt and its cost first (the pipeline's cost rule).
- Seedance draws people and places only. The dashboard, the Creem checkout and the agents' screens come from real
  screen recordings.
- Every number on screen comes from the saved experiment run. Until it exists, `pitch.md` marks numbers as
  placeholders.
- Never say "we simulate your customers". Say "your customers will be agents, so test on agents".
- Pitch a tool that finds what a product is worth to agents, not a machine that sells more.
- No buyer-agent prompt or footage may name the target product to the agents, or say "test" to them.
- Never put a key, a Creem claim token or a voice ID secret in this folder.
