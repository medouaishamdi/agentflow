const $ = (id) => document.getElementById(id);

// ---- Settings ----
const apiKeyInput = $('apiKey');
const apiUrlInput = $('apiUrl');
apiKeyInput.value = localStorage.getItem('agentflow_api_key') || '';
apiUrlInput.value = localStorage.getItem('agentflow_api_url') || 'http://localhost:4600';
apiKeyInput.addEventListener('change', () => localStorage.setItem('agentflow_api_key', apiKeyInput.value));
apiUrlInput.addEventListener('change', () => localStorage.setItem('agentflow_api_url', apiUrlInput.value));

function apiBase() { return apiUrlInput.value.replace(/\/$/, ''); }
function apiHeaders(extra = {}) {
  return apiKeyInput.value ? { 'x-gemini-key': apiKeyInput.value, ...extra } : extra;
}

const NODE_WIDTH = 240;
const HANDLE_ROW_Y = 34; // px from top of node, where the handle row sits
const HANDLE_ROW_STEP = 22;

const FALLBACK_NODE_TYPES = [
  { type: 'input', label: 'Input', inputs: [], outputs: ['out'], fields: [{ key: 'text', label: 'Starting text', kind: 'textarea' }] },
  { type: 'prompt', label: 'LLM Prompt', inputs: ['in'], outputs: ['out'], fields: [{ key: 'template', label: 'Prompt template (use {{in}})', kind: 'textarea' }] },
  { type: 'condition', label: 'Condition', inputs: ['in'], outputs: ['true', 'false'], fields: [{ key: 'keyword', label: 'Keyword', kind: 'text' }, { key: 'mode', label: 'Mode', kind: 'select', options: ['contains', 'not_contains'] }] },
  { type: 'extract', label: 'Extract JSON', inputs: ['in'], outputs: ['out'], fields: [{ key: 'schemaHint', label: 'What to extract', kind: 'textarea' }] },
  { type: 'output', label: 'Output', inputs: ['in'], outputs: [], fields: [] },
];

let nodeTypes = FALLBACK_NODE_TYPES;
let nodeTypeByName = {};

async function loadNodeTypes() {
  try {
    const res = await fetch(`${apiBase()}/api/node-types`, { headers: apiHeaders() });
    const data = await res.json();
    if (Array.isArray(data.nodeTypes) && data.nodeTypes.length) nodeTypes = data.nodeTypes;
  } catch { /* use fallback silently — canvas still works, Run will surface real connection errors */ }
  nodeTypeByName = Object.fromEntries(nodeTypes.map((t) => [t.type, t]));
  renderPalette();
}

function renderPalette() {
  $('paletteButtons').innerHTML = nodeTypes.map((t) => `
    <button class="palette-btn" data-type="${t.type}">
      + ${t.label}
      <span class="desc">${t.inputs.length ? t.inputs.length + ' in' : 'start node'} &rarr; ${t.outputs.length || 'end'} out</span>
    </button>
  `).join('');
  document.querySelectorAll('.palette-btn').forEach((btn) => {
    btn.addEventListener('click', () => addNode(btn.dataset.type));
  });
}

// ---- Graph state ----
let nodes = [];
let edges = [];
let nodeCounter = 0;
let pendingConnection = null; // { nodeId, handle }

function defaultDataFor(type) {
  if (type === 'input') return { text: 'Write a two-sentence product description for a reusable water bottle.' };
  if (type === 'prompt') return { template: 'Improve and expand this: {{in}}' };
  if (type === 'condition') return { keyword: 'error', mode: 'contains' };
  if (type === 'extract') return { schemaHint: 'Extract { "sentiment": "positive|neutral|negative", "keywords": string[] } from the text.' };
  return {};
}

function addNode(type) {
  nodeCounter += 1;
  const col = (nodeCounter - 1) % 4;
  const row = Math.floor((nodeCounter - 1) / 4);
  nodes.push({
    id: `n${nodeCounter}_${Date.now().toString(36)}`,
    type,
    x: 40 + col * 280,
    y: 40 + row * 240,
    data: defaultDataFor(type),
    status: 'idle',
    output: '',
  });
  renderAll();
}

function deleteNode(id) {
  nodes = nodes.filter((n) => n.id !== id);
  edges = edges.filter((e) => e.source !== id && e.target !== id);
  renderAll();
}

$('clearBtn').addEventListener('click', () => {
  if (!confirm('Clear the whole canvas?')) return;
  nodes = []; edges = []; pendingConnection = null;
  renderAll();
});

// ---- Rendering ----
const canvas = $('canvas');
const edgeLayer = $('edgeLayer');
const canvasHint = $('canvasHint');

function renderAll() {
  canvasHint.style.display = nodes.length ? 'none' : 'block';
  canvas.innerHTML = '';
  nodes.forEach(renderNode);
  drawEdges();
}

function renderNode(node) {
  const typeDef = nodeTypeByName[node.type] || { label: node.type, inputs: [], outputs: [], fields: [] };

  const el = document.createElement('div');
  el.className = `node status-${node.status}`;
  el.style.left = `${node.x}px`;
  el.style.top = `${node.y}px`;
  el.dataset.id = node.id;

  const fieldsHtml = typeDef.fields.map((f) => {
    const val = node.data[f.key] ?? '';
    if (f.kind === 'textarea') {
      return `<div><label>${f.label}</label><textarea rows="3" data-field="${f.key}">${escapeHtml(val)}</textarea></div>`;
    }
    if (f.kind === 'select') {
      return `<div><label>${f.label}</label><select data-field="${f.key}">${f.options.map((o) => `<option value="${o}" ${o === val ? 'selected' : ''}>${o}</option>`).join('')}</select></div>`;
    }
    return `<div><label>${f.label}</label><input type="text" data-field="${f.key}" value="${escapeHtml(val)}" /></div>`;
  }).join('');

  const outputHtml = node.output
    ? `<div class="node-output ${node.status === 'error' ? 'error-text' : ''}">${escapeHtml(node.output).slice(0, 500)}</div>`
    : '';

  el.innerHTML = `
    <div class="node-header">
      <span><span class="status-dot ${node.status}"></span> ${typeDef.label}</span>
      <button class="del-node" title="Delete node">&times;</button>
    </div>
    <div class="node-body">${fieldsHtml}${outputHtml}</div>
    <div class="handles"></div>
  `;

  el.querySelector('.del-node').addEventListener('click', (e) => { e.stopPropagation(); deleteNode(node.id); });

  el.querySelectorAll('[data-field]').forEach((input) => {
    input.addEventListener('input', () => { node.data[input.dataset.field] = input.value; });
  });

  // Drag to move
  const header = el.querySelector('.node-header');
  header.addEventListener('mousedown', (e) => {
    if (e.target.closest('.del-node')) return;
    const startX = e.clientX, startY = e.clientY;
    const origX = node.x, origY = node.y;
    function onMove(ev) {
      node.x = origX + (ev.clientX - startX);
      node.y = origY + (ev.clientY - startY);
      el.style.left = `${node.x}px`;
      el.style.top = `${node.y}px`;
      drawEdges();
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  // Handles
  const handlesWrap = el.querySelector('.handles');
  if (typeDef.inputs.length) {
    const dot = document.createElement('div');
    dot.className = 'handle input-handle';
    dot.title = 'input';
    dot.addEventListener('click', (e) => { e.stopPropagation(); tryConnect(node.id, null, 'input'); });
    handlesWrap.appendChild(dot);
  }
  typeDef.outputs.forEach((outName, i) => {
    const dot = document.createElement('div');
    dot.className = 'handle output-handle';
    dot.style.top = `${HANDLE_ROW_Y + i * HANDLE_ROW_STEP - 6}px`;
    dot.title = outName;
    if (pendingConnection && pendingConnection.nodeId === node.id && pendingConnection.handle === outName) {
      dot.classList.add('selected');
    }
    dot.addEventListener('click', (e) => { e.stopPropagation(); tryConnect(node.id, outName, 'output'); });
    handlesWrap.appendChild(dot);

    if (typeDef.outputs.length > 1) {
      const label = document.createElement('div');
      label.className = 'handle-label';
      label.style.top = `${HANDLE_ROW_Y + i * HANDLE_ROW_STEP - 18}px`;
      label.style.right = '2px';
      label.textContent = outName;
      handlesWrap.appendChild(label);
    }
  });

  canvas.appendChild(el);
}

function tryConnect(nodeId, handle, kind) {
  if (kind === 'output') {
    pendingConnection = { nodeId, handle };
    renderAll();
    return;
  }
  // kind === 'input'
  if (!pendingConnection) return; // must select an output first
  if (pendingConnection.nodeId === nodeId) { pendingConnection = null; renderAll(); return; }

  edges.push({
    id: `e${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    source: pendingConnection.nodeId,
    target: nodeId,
    sourceHandle: pendingConnection.handle,
  });
  pendingConnection = null;
  renderAll();
}

canvas.addEventListener('click', (e) => {
  if (e.target === canvas) { pendingConnection = null; renderAll(); }
});

function getOutputHandlePos(node, handleName) {
  const typeDef = nodeTypeByName[node.type];
  const i = Math.max(typeDef.outputs.indexOf(handleName), 0);
  return { x: node.x + NODE_WIDTH, y: node.y + HANDLE_ROW_Y + i * HANDLE_ROW_STEP };
}
function getInputHandlePos(node) {
  return { x: node.x, y: node.y + HANDLE_ROW_Y };
}

function drawEdges() {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  edgeLayer.innerHTML = edges.map((e) => {
    const src = byId[e.source], tgt = byId[e.target];
    if (!src || !tgt) return '';
    const p1 = getOutputHandlePos(src, e.sourceHandle);
    const p2 = getInputHandlePos(tgt);
    const dx = Math.max(Math.abs(p2.x - p1.x) * 0.5, 40);
    return `<path d="M ${p1.x} ${p1.y} C ${p1.x + dx} ${p1.y}, ${p2.x - dx} ${p2.y}, ${p2.x} ${p2.y}" />`;
  }).join('');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str ?? '');
  return div.innerHTML;
}

// ---- Run ----
const runBtn = $('runBtn');
const runError = $('runError');

runBtn.addEventListener('click', async () => {
  if (!nodes.length) { runError.hidden = false; runError.textContent = 'Add at least one node first.'; return; }

  runError.hidden = true;
  nodes.forEach((n) => { n.status = 'idle'; n.output = ''; });
  renderAll();
  runBtn.disabled = true;
  runBtn.textContent = 'Running...';

  try {
    const payload = {
      nodes: nodes.map((n) => ({ id: n.id, type: n.type, data: n.data })),
      edges: edges.map((e) => ({ source: e.source, target: e.target, sourceHandle: e.sourceHandle })),
    };

    const res = await fetch(`${apiBase()}/api/execute`, {
      method: 'POST',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Request failed.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop();

      for (const raw of parts) {
        const eventMatch = raw.match(/^event: (.+)$/m);
        const dataMatch = raw.match(/^data: (.+)$/m);
        if (!eventMatch || !dataMatch) continue;
        const eventName = eventMatch[1];
        const payloadData = JSON.parse(dataMatch[1]);
        const node = nodes.find((n) => n.id === payloadData.nodeId);

        if (eventName === 'node-start' && node) {
          node.status = 'running';
          updateNodeDom(node);
        } else if (eventName === 'node-done' && node) {
          node.status = 'done';
          node.output = payloadData.output || '';
          updateNodeDom(node);
        } else if (eventName === 'node-error' && node) {
          node.status = 'error';
          node.output = payloadData.error || 'Failed.';
          updateNodeDom(node);
        } else if (eventName === 'error') {
          throw new Error(payloadData.error || 'Something went wrong mid-run.');
        }
      }
    }
  } catch (err) {
    runError.hidden = false;
    runError.textContent = err.message || 'Something went wrong.';
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = '▶ Run workflow';
  }
});

// Patch a single node's DOM in place (cheaper than a full re-render mid-stream).
function updateNodeDom(node) {
  const el = canvas.querySelector(`.node[data-id="${node.id}"]`);
  if (!el) return;
  el.className = `node status-${node.status}`;
  const dot = el.querySelector('.status-dot');
  if (dot) dot.className = `status-dot ${node.status}`;
  let out = el.querySelector('.node-output');
  if (node.output) {
    if (!out) {
      out = document.createElement('div');
      out.className = 'node-output';
      el.querySelector('.node-body').appendChild(out);
    }
    out.className = `node-output ${node.status === 'error' ? 'error-text' : ''}`;
    out.textContent = node.output.slice(0, 500);
  }
}

loadNodeTypes();
renderAll();
