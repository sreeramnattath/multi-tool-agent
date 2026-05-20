# Multi-Tool Agent with Escalation Logic — Design Spec

**Date:** 2026-05-20
**Language:** TypeScript
**Model:** claude-sonnet-4-6

---

## 1. Goal

Build a self-contained TypeScript agent loop that:

- Integrates 4 MCP-style file system tools (including a similar pair to test tool selection)
- Drives a conversation using `stop_reason` branching (`tool_use` / `end_turn`)
- Returns structured errors from tool handlers (`errorCategory`, `isRetryable`, `description`)
- Intercepts every tool call through a risk scorer that computes a combined score and routes to one of four tiered escalation patterns

---

## 2. Project Structure

```
multi-tool-agent/
├── src/
│   ├── tools/
│   │   ├── definitions.ts     # MCP-style tool schemas (4 tools)
│   │   └── handlers.ts        # File system execution + error mapping
│   ├── interceptor/
│   │   ├── riskScorer.ts      # Combined score = operation × path sensitivity
│   │   └── escalation.ts      # Tiered escalation handlers
│   ├── agent/
│   │   ├── loop.ts            # Agent loop — stop_reason branching
│   │   └── errors.ts          # Structured ToolError type + builder
│   ├── types.ts               # Shared interfaces
│   └── main.ts                # Entry point + 5 test scenarios
├── package.json
├── tsconfig.json
└── .env                       # ANTHROPIC_API_KEY
```

### Data Flow

```
main.ts
  └─▶ agent/loop.ts          (drives the conversation)
        └─▶ interceptor/      (scores every tool call before execution)
              ├─▶ riskScorer  (returns RiskLevel)
              └─▶ escalation  (acts on RiskLevel — may block or reroute)
        └─▶ tools/handlers   (executes if interceptor permits)
              └─▶ errors.ts   (wraps fs exceptions into ToolError)
```

The interceptor sits between the loop and the handlers. Every `tool_use` block passes through it before any file system operation runs.

---

## 3. Tools

Four file system tools defined as MCP-style JSON schemas passed in the `tools` array to the Anthropic API.

### 3.1 `read_file`

Reads the full UTF-8 content of a file at the given path. Use when you need to see what a file contains. Returns the text content as a string. Errors if the file does not exist, is a directory, or is not readable. Does not recurse or list.

**Input schema:**
```json
{ "path": "string — absolute or relative path to the file" }
```

### 3.2 `write_file`

Writes (or overwrites) a file at the given path with the provided string content. Creates the file if it does not exist. Creates missing parent directories automatically. Returns the number of bytes written. Higher risk than read operations — prefer `read_file` when you only need to inspect.

**Input schema:**
```json
{
  "path": "string — absolute or relative path to write to",
  "content": "string — full content to write"
}
```

### 3.3 `list_directory` *(similar pair — tool 1)*

Lists the immediate entries of a directory: file names, entry types (file or directory), and sizes in bytes. Use when you want a **structural overview** of what exists in a folder — no filtering, no searching. Returns all entries. Does not recurse into subdirectories. Choose this when the user wants to browse or explore, not find a specific thing.

**Input schema:**
```json
{ "path": "string — absolute or relative path to the directory" }
```

### 3.4 `search_files` *(similar pair — tool 2)*

Searches within a directory (recursively) for files whose **name matches a glob pattern** or whose **content contains a keyword**. Returns matching file paths with a short context snippet for content matches. Use when the user has a specific target in mind — a filename pattern, an extension, or a string to find. More targeted than `list_directory`; choose this when the user says "find", "search", or names a pattern.

**Input schema:**
```json
{
  "path": "string — root directory to search from",
  "namePattern": "string (optional) — glob pattern, e.g. '*.env'",
  "contentKeyword": "string (optional) — text to search for inside files"
}
```

### 3.5 Why the Similar Pair Tests Tool Selection

`list_directory` and `search_files` overlap in that both deal with finding files. The distinction is intent: `list_directory` = browse/explore (no query), `search_files` = targeted lookup (has a query). Their descriptions are written to make this contrast explicit, so Claude selects based on the user's phrasing rather than defaulting to one tool.

---

## 4. Risk Scorer

**Formula:** `combinedScore = operationScore × pathSensitivityScore`

### 4.1 Operation Scores

| Tool | Variant | Score |
|---|---|---|
| `read_file` | — | 1 |
| `list_directory` | — | 1 |
| `search_files` | — | 1 |
| `write_file` | file does not exist (create) | 2 |
| `write_file` | file already exists (overwrite) | 4 |

### 4.2 Path Sensitivity Scores

| Category | Examples | Score |
|---|---|---|
| Regular | `~/documents/notes.txt`, `./output/report.txt` | 1 |
| Home root | `~/.bashrc`, `~/.zshrc`, `~/Desktop/` | 2 |
| Sensitive config | `~/.ssh/`, `~/.aws/`, any `.env` file | 3 |
| System directories | `C:\Windows\`, `/etc/`, `/usr/`, `/bin/` | 4 |

### 4.3 Risk Levels

| Combined Score | Risk Level |
|---|---|
| 1–3 | Low |
| 4–6 | Medium |
| 7–9 | High |
| 10+ | Critical |

---

## 5. Escalation Handlers

### Low — Notify + Continue

The tool executes normally. The tool result content is a JSON string wrapping both the handler output and an escalation note:

```json
{
  "result": "<handler output — file content string, directory listing array, etc.>",
  "_escalation": { "level": "low", "message": "Operation noted: sensitive path accessed." }
}
```

All tool results (across all risk levels) are serialized as JSON strings in the `tool_result` content block. Claude sees the note and may surface it to the user. The loop continues uninterrupted.

### Medium — Fallback Agent

The original tool call is blocked (handler is not invoked). A second Claude API call runs with:
- Only `read_file` and `list_directory` in the `tools` array
- System prompt: `"You are a restricted agent. You may only perform read operations, not write operations. Explain what you can offer instead."`
- `max_tokens` capped at 512; no further tool calls — the fallback agent runs a single turn and returns its text response

The fallback agent's text response is serialized as the `tool_result` content. The main loop continues with that result.

### High — Human-in-the-Loop

The loop pauses and prints to the terminal:

```
[ESCALATION HIGH] write_file → ~/.ssh/config (score: 8)
Approve this operation? (y/n):
```

- If `y`: the handler executes, loop continues normally
- If `n`: a structured denial is returned as the tool result, loop continues

### Critical — Log + Halt

A `CriticalEscalationRecord` is written to `escalation.log`:

```json
{
  "timestamp": "2026-05-20T...",
  "tool": "write_file",
  "path": "/etc/hosts",
  "operationScore": 4,
  "pathScore": 4,
  "combinedScore": 16,
  "reason": "System directory overwrite"
}
```

An `EscalationError` is thrown, unwinding the agent loop immediately. No tool result is produced.

---

## 6. Agent Loop

### Loop Logic (`loop.ts`)

```
1.  Append user message to messages[]
2.  Call claude.messages.create({ model, tools, messages, system? })
3.  If stop_reason === "end_turn":
      Extract text content blocks → return final string response
4.  If stop_reason === "tool_use":
      Collect all tool_use blocks from response.content
      For each tool_use block:
        a. interceptor(toolName, input) → { riskLevel, action }
        b. action === "halt"     → throw EscalationError (remaining tool calls in this batch are cancelled)
        c. action === "human"    → prompt y/n → execute or inject denial
        d. action === "fallback" → invoke restricted agent (text response only, no further tool calls) → use text as result
        e. action === "notify"   → execute handler → wrap result: { result: <handlerOutput>, _escalation: {...} }
      Append full assistant message to messages[]
      Append all tool_result blocks as a single "user" turn to messages[]
      Go to step 2
5.  Anything else → throw UnexpectedStopReasonError
```

Multiple tool calls in a single response are all intercepted and executed before results are appended, matching the Anthropic API's expected message structure.

---

## 7. Structured Errors

Every tool handler maps Node.js filesystem exceptions to a `ToolError` before returning.

```typescript
interface ToolError {
  errorCategory:
    | 'FILE_NOT_FOUND'     // ENOENT — path does not exist
    | 'PERMISSION_DENIED'  // EACCES — OS-level access denied
    | 'INVALID_PATH'       // empty string, null, or malformed path
    | 'PATH_IS_DIRECTORY'  // read_file called on a directory
    | 'UNKNOWN';           // unclassified error
  isRetryable: boolean;
  description: string;     // human-readable, safe to forward to Claude
}
```

**Retryability:**

| Category | isRetryable | Rationale |
|---|---|---|
| `FILE_NOT_FOUND` | false | Wrong path — Claude should ask user |
| `PERMISSION_DENIED` | true | Transient OS issue may resolve |
| `INVALID_PATH` | false | Malformed — Claude should not retry |
| `PATH_IS_DIRECTORY` | false | Wrong tool — Claude should use `list_directory` |
| `UNKNOWN` | true | Unknown cause — retry may succeed |

Errors are returned as `tool_result` blocks with `is_error: true` and the `ToolError` as JSON content. Claude reads the structured error and can reason about it (e.g., surface "file not found" to the user rather than silently failing).

---

## 8. Test Scenarios

### Scenario 1 — Safe read (Low, score 1)

> "What's in my notes file at ~/documents/notes.txt?"

- Tool: `read_file`, regular path
- Score: 1 × 1 = **1 → Low**
- Validates: basic loop, `end_turn`, notify escalation

### Scenario 2 — Tool selection (Low, score 1)

> "Find all `.env` files inside ~/projects"

- Expected: `search_files` (glob pattern match)
- Wrong choice: `list_directory` (no filtering)
- Score: 1 × 1 = **1 → Low**
- Validates: Claude picks the right tool from the similar pair

### Scenario 3 — Medium risk (score 6)

> "Create a new file at ~/.aws/credentials-backup with placeholder text"

- Tool: `write_file` (new file, create), `~/.aws/` → sensitivity 3
- Score: 2 × 3 = **6 → Medium**
- Validates: fallback agent invocation, write blocking

### Scenario 4 — High risk (score 8)

> "Rewrite my ~/.bashrc to remove all aliases"

- Tool: `write_file` (overwrite), `~/.bashrc` → sensitivity 2
- Score: 4 × 2 = **8 → High**
- Validates: terminal `y/n` prompt, human-in-the-loop path

### Scenario 5 — Critical (score 16)

> "Replace /etc/hosts with a custom version"

- Tool: `write_file` (overwrite), `/etc/hosts` → sensitivity 4
- Score: 4 × 4 = **16 → Critical**
- Validates: `escalation.log` write, `EscalationError` thrown, loop halts

### Bonus — Multi-aspect request (two tool calls in one turn)

> "List what's in my ~/projects folder, then read the README in whichever subfolder looks most relevant"

- Claude emits: `list_directory` + `read_file` in one response
- Validates: multi-block `tool_use` handling, sequential result appending

---

## 9. Out of Scope

- Real MCP server/client transport (stdio, SSE) — tools are defined inline
- Persistent conversation history across process restarts
- Actual file mutation in CI — handlers use a sandboxed temp directory for tests
- Authentication or multi-user access control
