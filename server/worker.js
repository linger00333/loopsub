// LoopSub cloud proxy (Cloudflare Worker).
// Purpose: hide the real LLM API key on the server; the extension only
// holds a revocable access token. OpenAI-compatible /v1/chat/completions.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'POST, OPTIONS'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (url.pathname !== '/v1/chat/completions' || request.method !== 'POST') {
      return Response.json({ error: 'not found' }, { status: 404, headers: cors });
    }
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const allowed = (env.ACCESS_TOKENS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (!allowed.includes(token)) {
      return Response.json({ error: 'unauthorized' }, { status: 401, headers: cors });
    }
    // Simple per-token daily cap via KV (optional binding: RATE_KV).
    if (env.RATE_KV) {
      const day = new Date().toISOString().slice(0, 10);
      const key = `rate:${token}:${day}`;
      const used = Number(await env.RATE_KV.get(key)) || 0;
      const cap = Number(env.DAILY_CAP || 200);
      if (used >= cap) return Response.json({ error: 'daily cap reached' }, { status: 429, headers: cors });
      await env.RATE_KV.put(key, String(used + 1), { expirationTtl: 90000 });
    }
    const body = await request.json().catch(() => null);
    if (!body || !Array.isArray(body.messages)) {
      return Response.json({ error: 'bad request' }, { status: 400, headers: cors });
    }
    const upstream = await fetch((env.UPSTREAM_BASE || 'https://api.deepseek.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.UPSTREAM_KEY },
      body: JSON.stringify({
        model: env.UPSTREAM_MODEL || 'deepseek-chat',
        temperature: 0.2,
        max_tokens: 600,
        messages: body.messages.slice(-4)
      })
    });
    const data = await upstream.text();
    return new Response(data, { status: upstream.status, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
};
