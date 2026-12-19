// Sends one in-app notification + push to a Teameet account through the push-campaign API, so
// the real send path (API -> APNs / FCM) can be exercised against a device under test.
//
// Credentials come from the environment and are never written anywhere. This repository is
// public: do not paste an account into this file or into a PR.
//
//   TEAMEET_WEB_ORIGIN=https://alpha.teameet.co.kr   (default)
//   TEAMEET_ADMIN_EMAIL=...  TEAMEET_ADMIN_PASSWORD=...   an account with adminRole=ops
//   TEAMEET_UITEST_EMAIL=...  TEAMEET_UITEST_PASSWORD=... the recipient (the device's account)
//   TEAMEET_PUSH_URGENT_REASON=...   optional: send as an urgent notice with this reason
//
//   node scripts/ios/send-admin-push.mjs "<title>" "<body>" [/route]
//
// A single-recipient campaign goes out without approval, but outside 09:00-21:00 KST it is
// deferred to the next 09:00 unless an urgent reason is given (urgent sends also notify the
// other owner/ops admins). The script exits non-zero when the campaign did not start sending.
// The API queues the delivery, so the printed status is the campaign's, not the device's: whether
// it arrived is read on the device, which is what scripts/ios/verify-push-delivery.sh does.
const ORIGIN = process.env.TEAMEET_WEB_ORIGIN ?? 'https://alpha.teameet.co.kr';
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const [title, body, route = '/notifications'] = process.argv.slice(2);
if (!title) throw new Error('usage: send-admin-push.mjs "<title>" "<body>" [/route]');

async function session(email, password) {
  const res = await fetch(`${ORIGIN}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
    redirect: 'manual',
  });
  // `getSetCookie()` is missing on older Node/undici; the joined header is the fallback there.
  const setCookies = res.headers.getSetCookie?.() ?? (res.headers.get('set-cookie') ?? '').split(/,(?=\s*\w+=)/);
  const cookie = setCookies.find((c) => c.trim().startsWith('teameet_v1_session=')) ?? '';
  const token = cookie.trim().split(';')[0].split('=')[1];
  if (!token) throw new Error(`login failed for the ${email === process.env.TEAMEET_ADMIN_EMAIL ? 'admin' : 'recipient'} account: HTTP ${res.status}`);
  return `teameet_v1_session=${token}`;
}
async function api(cookie, method, path, payload) {
  const res = await fetch(`${ORIGIN}/api/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie, origin: ORIGIN },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const recipient = await session(need('TEAMEET_UITEST_EMAIL'), need('TEAMEET_UITEST_PASSWORD'));
const me = await api(recipient, 'GET', '/auth/me');
const userId = me.json?.data?.user?.id ?? me.json?.data?.id;
if (!userId) throw new Error(`could not read the recipient's id: HTTP ${me.status}`);

const admin = await session(need('TEAMEET_ADMIN_EMAIL'), need('TEAMEET_ADMIN_PASSWORD'));
const urgentReason = process.env.TEAMEET_PUSH_URGENT_REASON;
const created = await api(admin, 'POST', '/admin/push-campaigns', {
  target: 'user', targetUserId: userId, title, body, deepLink: route, ...(urgentReason ? { urgentReason } : {}),
});
const draft = created.json?.data;
if (!draft?.id) throw new Error(`could not create the campaign: HTTP ${created.status} ${JSON.stringify(created.json)}`);

const sent = await api(admin, 'POST', `/admin/push-campaigns/${draft.id}/${urgentReason ? 'send-urgent' : 'submit'}`, { expectedVersion: draft.version });
const campaign = sent.json?.data;
console.log(`${sent.status} ${JSON.stringify(campaign ? { id: campaign.id, status: campaign.status, scheduledAt: campaign.scheduledAt, replayed: campaign.replayed === true } : sent.json)}`);
if (campaign?.status !== 'sending' && campaign?.status !== 'sent') {
  console.error('the campaign did not start sending (a deferred or rejected campaign delivers nothing now)');
  process.exitCode = 1;
}
