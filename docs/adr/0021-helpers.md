# ADR 0021: Helpers: temporary agents on other models inside one job

Status: accepted, 2026-11-23

## Decision

- A bot can start temporary helpers on any connected provider and model, through KivoBot's own tools: `helpers_models`, `helper_run`, `helper_status`, `helper_answer`, and `helper_cancel`.
- A helper gets only the brief. Its permission mode is never looser than its bot's. It sees none of KivoBot's tools and cannot start helpers.
- A named provider or model is used exactly, or the call fails.
- A helper's question goes to its bot first, and to the user as the backup. A helper's approval card always goes to the user.

## Reason

- This is how T3 Code lets one agent use another provider's model. It is what makes "use a GPT model and have Claude check it" work.
- A brief with nothing else protects privacy and gives the helper a clear task.
- The permission ceiling means a helper cannot be a back door.

## Rejected

- Switching the bot's own model in the middle of a job.
- Copying the bot's chat or memory to the helper.
- Putting another model in place of one that is not connected.
- Helpers that start helpers.
- A bot approving for its helper.
