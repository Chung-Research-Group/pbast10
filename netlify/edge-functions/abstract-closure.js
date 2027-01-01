// Netlify Forms accepts form posts on paths other than the original action.
// Match the form itself so saved pages cannot submit to a different URL.
export const config = { path: "/*", method: "POST" };

export default async function abstractClosure(request) {
  if (request.method !== "POST") return;
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "multipart/form-data" && type !== "application/x-www-form-urlencoded") return;

  let form;
  try {
    form = await request.clone().formData();
  } catch {
    return new Response("Invalid form data.", { status: 400 });
  }
  const names = form.getAll("form-name");
  if (!names.includes("abstract-submission") &&
      !(names.length === 0 && form.has("submission-id") && !form.has("edit-token"))) return;

  return new Response(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Abstract Submissions Closed — PBAST10</title>
<link rel="stylesheet" href="/css/style.css">
<main class="page">
  <p class="kicker">PBAST10</p>
  <h1 class="page-title">Abstract submissions are closed</h1>
  <p class="lead">The deadline has passed. Your abstract was not submitted.</p>
  <a class="btn btn-primary" href="/abstract-submission.html">Information for authors →</a>
</main></html>`, {
    status: 410,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
