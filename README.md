# AgentFlow

A visual, drag-and-drop AI agent workflow builder — chain LLM steps together on a canvas (like Flowise or LangFlow), connect them, and run the whole graph with live per-node status streamed back to the UI. **Free to run — Google's Gemini API, no credit card.**

## What it demonstrates

This is an orchestration/state-management project, not a chatbot: a real graph execution engine, branching logic, and live streamed execution state across a distributed set of steps.

- **A real execution engine** (`agentflow-api/src/engine.js`) that resolves a directed graph via iterative fixed-point evaluation — handles fan-in, diamonds, and branch pruning without a topological-sort library.
- **Conditional branching** — a Condition node routes execution down exactly one of two paths based on its input, and the unreached branch is correctly marked unreachable rather than hanging forever.
- **Live per-node state** streamed over Server-Sent Events (`node-start` / `node-done` / `node-error`) so the canvas shows exactly which step is running, which finished, and what each one produced, in real time.
- **A hand-built canvas editor** — drag nodes, connect them by clicking output-then-input handles, edit each node's config inline — all in vanilla JS, no diagramming library.

## Node types

| Node | What it does |
|---|---|
| **Input** | A starting block of text — the entry point of the graph. |
| **LLM Prompt** | Sends `{{in}}` (the combined output of whatever feeds into it) through a prompt template you write, calls Gemini, and passes the result on. |
| **Condition** | Checks whether its input contains (or doesn't contain) a keyword, and routes execution down its `true` or `false` output only. |
| **Extract JSON** | Asks Gemini to pull structured JSON out of its input according to a schema you describe in plain English. |
| **Output** | A terminal node that just displays whatever reaches it. |

## Tech stack

- **`agentflow-api`** — Node.js + Express (plain JavaScript, no SDK dependency, talks to Gemini's REST API directly).
- **`agentflow-web`** — vanilla HTML/CSS/JS canvas editor. No React, no diagramming library — nodes are absolutely-positioned divs, edges are hand-drawn SVG bezier paths that redraw as you drag.

## Setup (free, no credit card)

1. Go to **https://aistudio.google.com/apikey**, sign in with any Google account, click "Create API key." Copy the key shown.

### 1. Start the API

```bash
cd agentflow-api
npm install
npm run dev
```

Runs at `http://localhost:4600`.

Paste your key into the "Gemini API key" field in the web app, or copy `.env.example` to `.env` and set `GEMINI_API_KEY=...`.

### 2. Open the web app

Open `agentflow-web/index.html` directly, or serve it:
```bash
cd agentflow-web
npx serve .
```

## How to use it

1. Click a node type in the left sidebar to drop it on the canvas.
2. Edit its fields directly in the node (prompt template, keyword, JSON schema description, etc).
3. Connect nodes: click a node's **output dot** (right edge), then click another node's **input dot** (left edge) — a curved line appears connecting them.
4. Build something like: `Input → LLM Prompt (summarize) → Condition (contains "urgent") → two different Output nodes` to see real branching.
5. Click **"Run workflow"** — watch each node light up yellow (running), then green (done, with its output shown) or red (error), in the order the graph actually resolves them.

## API reference

`GET /api/health` — health check.

`GET /api/node-types` — the node type catalog (what the palette renders from).

`POST /api/execute` — JSON body `{ "nodes": [...], "edges": [...] }`. Returns `text/event-stream` with events `node-start`, `node-done`, `node-error` (repeated per node), then `done`.

## Notes / possible upgrades

- Edges currently can't be deleted individually — delete a node to remove its edges, or "Clear canvas" to start over. Click-to-select-an-edge-then-delete would be the natural next feature.
- No pan/zoom on the canvas yet (it's a large scrollable area) — worth adding for bigger graphs.
- The engine re-scans all unresolved nodes each pass rather than maintaining a proper dependency queue — fine for the small graphs this UI is built for, but a real dependency-queue version would scale better to large graphs.
