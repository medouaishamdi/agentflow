const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

function apiError(res, data) {
  const message = data?.error?.message || `Gemini API request failed (${res.status}).`;
  const err = new Error(message);
  err.httpStatus = res.status === 400 ? 401 : res.status;
  return err;
}

export async function generateText({ apiKey, model, prompt }) {
  const res = await fetch(`${BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.6 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw apiError(res, data);
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (text === undefined) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw Object.assign(new Error(blockReason ? `Blocked by Gemini (${blockReason}).` : 'Model returned an empty response.'), { httpStatus: 502 });
  }
  return text;
}

export async function generateJson({ apiKey, model, prompt }) {
  const res = await fetch(`${BASE}/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw apiError(res, data);
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!raw) throw Object.assign(new Error('Model returned an empty response.'), { httpStatus: 502 });
  try {
    return JSON.parse(raw);
  } catch {
    // Fall back to returning the raw text wrapped, rather than hard-failing the whole graph run.
    return { _raw: raw, _parseError: true };
  }
}
