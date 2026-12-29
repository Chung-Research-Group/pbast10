const SITE = "https://pbast10.org";
const WORKER = "https://pbast10-admin.drygchung.workers.dev";
const MAX_BODY_BYTES = 2048;

export const config = {
  path: ["/api/letters/request", "/api/letters/redeem", "/api/letters/status"],
  rateLimit: {
    windowLimit: 8,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};

function json(status, data = { ok: false }) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function publicPayload(data, redeem) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const keys = Object.keys(data);
  if (redeem) {
    if (keys.length !== 1 || typeof data.token !== "string") return null;
    return /^[A-Za-z0-9_-]{20,256}$/.test(data.token) ? { token: data.token } : null;
  }

  if (keys.length !== 2 || typeof data.submissionId !== "string" || typeof data.lastName !== "string") {
    return null;
  }
  const submissionId = data.submissionId.trim();
  const lastName = data.lastName.trim();
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(submissionId) || !lastName || lastName.length > 150) return null;
  if (/[\u0000-\u001f\u007f]/.test(lastName)) return null;
  return { submissionId, lastName };
}

export default async function conferenceLetters(request) {
  const url = new URL(request.url);
  if (!config.path.includes(url.pathname) || url.search) return json(404);
  if (url.pathname === "/api/letters/status") {
    if (request.method !== "GET") return json(405);
    if (url.origin !== SITE) return json(200, { ready: false });
    try {
      const response = await fetch(WORKER + url.pathname, {
        redirect: "error", signal: AbortSignal.timeout(5000),
      });
      return json(200, { ready: response.ok && (await response.json())?.ready === true });
    } catch {
      return json(503, { ready: false });
    }
  }
  if (request.method !== "POST") return json(405);
  if (url.origin !== SITE || request.headers.get("origin") !== SITE) return json(403);
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return json(415);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return json(413);

  const redeem = url.pathname === "/api/letters/redeem";
  let payload;
  try {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) return json(413);
    payload = publicPayload(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)), redeem);
  } catch {
    return json(400);
  }
  if (!payload) return json(redeem ? 410 : 400);

  try {
    // The Worker independently checks eligibility and consumes the one-time link.
    const response = await fetch(WORKER + url.pathname, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(32000),
    });
    if (response.status === 429 || (redeem && response.status === 410)) return json(response.status);
    if (!response.ok) return json(503);
    const result = await response.json();
    if (result?.ok !== true) return json(503);
    if (!redeem) return json(202, { ok: true });

    const { fullName, affiliation, invitation, expense } = result;
    if (![fullName, affiliation, invitation, expense].every(value => typeof value === "string" && value)) {
      return json(503);
    }
    return json(200, { ok: true, fullName, affiliation, invitation, expense });
  } catch {
    return json(503);
  }
}
