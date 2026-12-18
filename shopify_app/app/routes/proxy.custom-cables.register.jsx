/**
 * App Proxy: cable registration for the storefront register block.
 *
 * Storefront URL: /apps/custom-cables/register (the app proxy is mounted at
 * /apps/custom-cables; see shopify.app.toml). Shopify signs each request and
 * adds logged_in_customer_id, which authenticate.public.appProxy verifies, so
 * the customer comes from Shopify and never from the browser.
 *
 * GET  ?code=XXXX                     look the cable up (confirm step)
 * POST { code, marketingOptIn }       register it to the logged-in customer
 */
import { json } from "@remix-run/node";
import { authenticate } from "../shopify.server.js";
import { lookupRegistrationCode, registerCable } from "../registration.server.js";

export async function loader({ request }) {
  await authenticate.public.appProxy(request);
  const code = new URL(request.url).searchParams.get("code");
  try {
    const { status, body } = await lookupRegistrationCode(code);
    return json(body, { status });
  } catch (err) {
    console.error("Error looking up registration code:", err);
    return json({ error: "Failed to look up cable" }, { status: 500 });
  }
}

export async function action({ request }) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, { status: 405 });
  }

  const { admin } = await authenticate.public.appProxy(request);

  // Signed by Shopify; empty when nobody is logged in.
  const loggedInId = new URL(request.url).searchParams.get("logged_in_customer_id") || "";
  const customerGid = /^\d+$/.test(loggedInId) ? `gid://shopify/Customer/${loggedInId}` : null;

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request body" }, { status: 400 });
  }

  try {
    const { status, body: out } = await registerCable({
      code: body?.code,
      customerGid,
      marketingOptIn: Boolean(body?.marketingOptIn),
      admin,
    });
    return json(out, { status });
  } catch (err) {
    console.error("Cable registration error:", err);
    return json({ error: "Registration failed. Please try again." }, { status: 500 });
  }
}
