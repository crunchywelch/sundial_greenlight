/**
 * Legacy cable-registration endpoint. Registration moved behind the app proxy
 * (routes/proxy.custom-cables.register.jsx), where Shopify supplies the
 * logged-in customer. This route took the customer from the request body, so
 * anyone could register a code to any customer and opt them into marketing;
 * its POST is closed. The GET lookup stays only until every storefront is on
 * the new block, then this file can go.
 *
 * CORS is handled by nginx for all /api/ routes.
 */
import { json } from "@remix-run/node";
import { lookupRegistrationCode } from "../registration.server.js";

// GET - Look up a cable by registration code (public, read-only)
export async function loader({ request }) {
  const code = new URL(request.url).searchParams.get("code");
  try {
    const { status, body } = await lookupRegistrationCode(code);
    return json(body, { status });
  } catch (error) {
    console.error("Error looking up registration code:", error);
    return json({ error: "Failed to look up cable" }, { status: 500 });
  }
}

export async function action() {
  return json(
    { error: "Registration has moved. Please reload the page and try again.", code: "MOVED" },
    { status: 410 }
  );
}
