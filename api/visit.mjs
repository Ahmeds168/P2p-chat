// Sends a phone notification (via ntfy) when someone opens P2P Chat or does something important in it.
const TOPIC = 'ahmed-visits-f1750607b29c692c';
const BOTS = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|whatsapp|telegram|discord|vercel|python|curl|wget|axios|node-fetch|go-http/i;

function flag(cc) {
  if (!cc || cc.length !== 2) return '🌍';
  return String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function device(ua) {
  if (/iphone|ipad/i.test(ua)) return 'iPhone';
  if (/android/i.test(ua)) return 'Android';
  if (/windows/i.test(ua)) return 'Windows';
  if (/mac os/i.test(ua)) return 'Mac';
  if (/linux/i.test(ua)) return 'Linux';
  return 'Unknown device';
}

async function notifyVisit({ site, origin, path, ref, headers, event, detail }) {
  const ua = headers.get('user-agent') || '';
  if (!ua || BOTS.test(ua)) return 'bot';
  const cc = headers.get('x-vercel-ip-country') || '';
  const city = decodeURIComponent(headers.get('x-vercel-ip-city') || '');
  const cleanPath = String(path || '/').slice(0, 200);
  const ev = String(event || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const det = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let from = 'direct';
  try { if (ref) from = new URL(ref).hostname.replace(/^www\./, ''); } catch {}
  if (from && origin && from === new URL(origin).hostname.replace(/^www\./, '')) from = 'direct';
  const where = [city, cc].filter(Boolean).join(', ') || 'Unknown location';
  await fetch('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: TOPIC,
      title: ev ? `${flag(cc)} ${site}: ${ev}` : `${flag(cc)} ${site} visitor`,
      message: (det ? det + '\n' : '') + `${ev ? 'Page: ' : ''}${cleanPath}\nFrom: ${from} · ${device(ua)} · ${where}`,
      tags: [ev ? 'point_right' : 'eyes'],
      click: origin + cleanPath,
    }),
  });
  return 'sent';
}

export async function POST(request) {
  let data = {};
  try { data = await request.json(); } catch {}
  const origin = new URL(request.url).origin;
  try {
    await notifyVisit({ site: 'P2P Chat', origin, path: data.path, ref: data.ref, headers: request.headers, event: data.event, detail: data.detail });
  } catch {}
  return new Response(null, { status: 204 });
}
