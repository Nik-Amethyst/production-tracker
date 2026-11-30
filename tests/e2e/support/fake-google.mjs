// A stand-in for Google's sign-in, for the e2e run only (ADR-44): the app's GOOGLE_AUTH_URL and
// GOOGLE_TOKEN_URL point here. /auth shows "choose an account" (type an email); /token answers the
// code with an ID token carrying the nonce the app sent. Unsigned, as the app does not check the
// signature of a token it fetched itself over TLS (OpenID Connect Core 3.1.3.7).
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const PORT = Number(process.env.FAKE_GOOGLE_PORT ?? 3999);
const codes = new Map();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === '/health') return res.end('ok');
  if (url.pathname === '/auth') {
    const q = url.searchParams;
    const hidden = ['redirect_uri', 'state', 'nonce', 'client_id'].map((k) => `<input type="hidden" name="${k}" value="${esc(q.get(k) ?? '')}">`).join('');
    res.setHeader('content-type', 'text/html');
    return res.end(`<!doctype html><title>Fake Google</title><h1>Choose an account</h1>
      <form action="/approve">${hidden}
        <label>Email <input name="email"></label> <label>Name <input name="name"></label>
        <label><input type="checkbox" name="unverified"> Email not verified</label>
        <button>Continue</button></form>
      <a href="${esc(q.get('redirect_uri'))}?error=access_denied&state=${esc(q.get('state'))}">Cancel</a>`);
  }
  if (url.pathname === '/approve') {
    const q = url.searchParams;
    const code = randomBytes(12).toString('hex');
    const email = q.get('email');
    codes.set(code, { nonce: q.get('nonce'), aud: q.get('client_id'), email, name: q.get('name') || email, verified: !q.get('unverified') });
    res.writeHead(302, { location: `${q.get('redirect_uri')}?code=${code}&state=${encodeURIComponent(q.get('state'))}` });
    return res.end();
  }
  if (url.pathname === '/token' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const c = codes.get(new URLSearchParams(body).get('code'));
    res.setHeader('content-type', 'application/json');
    if (!c) { res.statusCode = 400; return res.end('{"error":"invalid_grant"}'); }
    codes.delete(new URLSearchParams(body).get('code'));
    const claims = {
      iss: 'https://accounts.google.com', aud: c.aud, exp: Math.floor(Date.now() / 1000) + 300, nonce: c.nonce,
      sub: `fake-${c.email}`, email: c.email, email_verified: c.verified, name: c.name,
    };
    return res.end(JSON.stringify({ id_token: `${b64({ alg: 'none' })}.${b64(claims)}.sig` }));
  }
  res.statusCode = 404;
  res.end();
}).listen(PORT, () => console.log(`[fake-google] on :${PORT}`));
