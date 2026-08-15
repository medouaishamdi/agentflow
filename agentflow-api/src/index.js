import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { runGraph } from './engine.js';

const app = express();
const PORT = process.env.PORT || 4600;
const MODEL = process.env.MODEL || 'gemini-3.6-flash';

app.use(cors());
app.use(express.json({ limit: '2mb' }));

function getApiKey(req) {
  return req.header('x-gemini-key') || process.env.GEMINI_API_KEY || null;
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'agentflow-api', hasServerKey: Boolean(process.env.GEMINI_API_KEY) });
});

app.get('/api/node-types', (req, res) => {
  res.json({
    nodeTypes: [
      { type: 'input', label: 'Input', inputs: [], outputs: ['out'], fields: [{ key: 'text', label: 'Starting text', kind: 'textarea' }] },
      { type: 'prompt', label: 'LLM Prompt', inputs: ['in'], outputs: ['out'], fields: [{ key: 'template', label: 'Prompt template (use {{in}} for the input)', kind: 'textarea' }] },
      { type: 'condition', label: 'Condition', inputs: ['in'], outputs: ['true', 'false'], fields: [
        { key: 'keyword', label: 'Keyword', kind: 'text' },
        { key: 'mode', label: 'Mode', kind: 'select', options: ['contains', 'not_contains'] },
      ] },
      { type: 'extract', label: 'Extract JSON', inputs: ['in'], outputs: ['out'], fields: [{ key: 'schemaHint', label: 'What to extract', kind: 'textarea' }] },
      { type: 'output', label: 'Output', inputs: ['in'], outputs: [], fields: [] },
    ],
  });
});

// Streams graph execution as SSE: node-start / node-done / node-error (repeated) -> done.
app.post('/api/execute', async (req, res) => {
  try {
    const { nodes, edges } = req.body || {};
    if (!Array.isArray(nodes) || !nodes.length) {
      return res.status(400).json({ error: 'Provide a non-empty "nodes" array.' });
    }

    const apiKey = getApiKey(req);
    if (!apiKey) {
      return res.status(401).json({ error: 'No Gemini API key available. Paste your free key in the app settings, or set GEMINI_API_KEY in agentflow-api/.env. Get one at https://aistudio.google.com/apikey (no card needed).' });
    }

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const sendEvent = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    await runGraph({
      nodes,
      edges: edges || [],
      apiKey,
      model: MODEL,
      onEvent: sendEvent,
    });

    sendEvent('done', {});
    res.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.status(err.httpStatus || 500).json({ error: err?.message || 'Something went wrong running the workflow.' });
    } else {
      res.write(`event: error\ndata: ${JSON.stringify({ error: err?.message || 'Something went wrong.' })}\n\n`);
      res.end();
    }
  }
});

app.use((err, req, res, next) => {
  if (err) return res.status(400).json({ error: err.message });
  next();
});

app.listen(PORT, () => {
  console.log(`agentflow-api listening on http://localhost:${PORT}`);
});
