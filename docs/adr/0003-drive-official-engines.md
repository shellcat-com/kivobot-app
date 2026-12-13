# ADR 0003: Drive official engines, no agent loop of our own

Status: accepted, 2026-11-23

## Decision

- KivoBot drives agent programs the user already has: Claude Code, Codex, and ACP agents such as OpenCode.
- It has no agent loop of its own: no tool schemas, no context management, no file editing, and no sandbox of ours.

## Reason

- The engines already have tools, permissions, compaction, and sandboxes. A second loop would be the largest part of the product and would repeat them.
- Free and DeepSeek models come through OpenCode, which needs no key for its free models.

## Rejected

- A tool-calling loop of our own for DeepSeek, OpenRouter, Ollama, and LM Studio.
- A tool broker with its own file, shell, and browser workers beside the engines. It cannot stop an engine from using its own tools.
