import { generateText, generateJson } from './gemini.js';

// Runs a node graph to completion using iterative fixed-point resolution
// (repeatedly executing any node whose inputs are ready, until nothing changes).
// This correctly handles diamonds, fan-in, and condition-node branch pruning
// without needing a full topological-sort library.
//
// onEvent(type, payload) is called for: 'node-start', 'node-done', 'node-error'.
export async function runGraph({ nodes, edges, apiKey, model, onEvent }) {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const resolved = new Map(); // nodeId -> output text
  const chosenBranch = new Map(); // conditionNodeId -> 'true' | 'false'
  const failed = new Set();

  const incomingFor = (nodeId) => edges.filter((e) => e.target === nodeId);
  const isEdgeActive = (edge) => {
    const src = byId[edge.source];
    if (!src) return false;
    if (src.type === 'condition') return chosenBranch.get(edge.source) === (edge.sourceHandle || 'true');
    return true;
  };

  let progressed = true;
  let iterations = 0;
  const maxIterations = nodes.length + 5;

  while (progressed && iterations < maxIterations) {
    progressed = false;
    iterations += 1;

    for (const node of nodes) {
      if (resolved.has(node.id) || failed.has(node.id)) continue;

      const incoming = incomingFor(node.id);

      if (node.type === 'input') {
        if (incoming.length > 0) continue; // input nodes shouldn't have incoming edges; skip malformed graphs
      } else {
        if (incoming.length === 0) continue; // orphan node, unreachable — leave unresolved
        const blockedBySource = incoming.some((e) => !resolved.has(e.source) && !failed.has(e.source));
        if (blockedBySource) continue;
        const allSourcesSettled = incoming.every((e) => resolved.has(e.source) || failed.has(e.source));
        if (!allSourcesSettled) continue;
      }

      const activeIncoming = incoming.filter(isEdgeActive);
      // If this node had incoming edges but none are "active" (e.g. it's on the untaken branch
      // of a condition), it's permanently unreachable this run — mark failed (silently) so
      // downstream nodes waiting on it don't block forever.
      if (node.type !== 'input' && incoming.length > 0 && activeIncoming.length === 0) {
        failed.add(node.id);
        progressed = true;
        continue;
      }

      const inputText = activeIncoming.map((e) => resolved.get(e.source)).filter(Boolean).join('\n\n');

      onEvent('node-start', { nodeId: node.id });
      try {
        const output = await executeNode(node, inputText, { apiKey, model, chosenBranch });
        resolved.set(node.id, output);
        onEvent('node-done', { nodeId: node.id, output });
      } catch (err) {
        failed.add(node.id);
        onEvent('node-error', { nodeId: node.id, error: err.message || 'Node failed.' });
      }
      progressed = true;
    }
  }

  return { resolved: Object.fromEntries(resolved), failed: [...failed] };
}

async function executeNode(node, inputText, { apiKey, model, chosenBranch }) {
  const data = node.data || {};

  switch (node.type) {
    case 'input':
      return data.text || '';

    case 'prompt': {
      const template = data.template || '{{in}}';
      const prompt = template.includes('{{in}}') ? template.replaceAll('{{in}}', inputText) : `${template}\n\n${inputText}`;
      return await generateText({ apiKey, model, prompt });
    }

    case 'condition': {
      const keyword = (data.keyword || '').toLowerCase();
      const mode = data.mode || 'contains';
      const hay = inputText.toLowerCase();
      const contains = keyword ? hay.includes(keyword) : false;
      const result = mode === 'not_contains' ? !contains : contains;
      chosenBranch.set(node.id, result ? 'true' : 'false');
      return `[condition: ${result ? 'true' : 'false'}] ${inputText}`;
    }

    case 'extract': {
      const schemaHint = data.schemaHint || 'Extract the key facts as JSON.';
      const prompt = `${schemaHint}\n\nRespond ONLY with valid JSON, no markdown or code fences.\n\nText:\n${inputText}`;
      const json = await generateJson({ apiKey, model, prompt });
      return JSON.stringify(json, null, 2);
    }

    case 'output':
      return inputText;

    default:
      throw new Error(`Unknown node type: ${node.type}`);
  }
}
