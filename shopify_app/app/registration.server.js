/**
 * Cable registration: an end buyer claims a cable with the registration_code
 * on its label (sets shopify_gid + registered_at, emits `registered`). Not to
 * be confused with intake — see CLAUDE.md.
 *
 * Served to the storefront register block through the app proxy
 * (routes/proxy.custom-cables.register.jsx), so Shopify signs every request
 * and supplies the logged-in customer. The customer must come from that
 * signed logged_in_customer_id, never from the request body.
 *
 * Each function returns { status, body } for the route to send as JSON.
 */
import { query, getClient, recordCableEvent } from "./db.server.js";
import { parseGroupSku, seriesForPrefix, seriesDataForPrefix, formatVariantSku } from "./cable-config.server.js";

const normalize = (code) => String(code || "").trim().toUpperCase();

const NOT_FOUND = { status: 404, body: { error: "Invalid registration code", code: "NOT_FOUND" } };
const ALREADY = {
  status: 409,
  body: { error: "This cable has already been registered", code: "ALREADY_REGISTERED" },
};

/** Look a cable up by registration code, for the confirm step. */
export async function lookupRegistrationCode(code) {
  const normalizedCode = normalize(code);
  if (!normalizedCode) {
    return { status: 400, body: { error: "Registration code is required" } };
  }

  const result = await query(
    `SELECT
      ac.serial_number,
      ac.sku_group,
      ac.prefix,
      ac.length,
      ac.connector_code,
      ac.registration_code,
      ac.shopify_gid,
      ac.test_passed,
      ac.test_timestamp
    FROM audio_cables ac
    WHERE ac.registration_code = $1`,
    [normalizedCode]
  );
  if (result.rows.length === 0) return NOT_FOUND;

  const row = result.rows[0];
  if (row.shopify_gid && row.shopify_gid !== "") return ALREADY;

  const parsed = parseGroupSku(row.sku_group);
  const seriesData = seriesDataForPrefix(row.prefix);
  const connectorDisplay =
    seriesData?.connectors?.find((c) => (c.code ?? "") === (row.connector_code ?? ""))?.display ?? null;
  const variantSku = formatVariantSku({
    prefix: row.prefix,
    group_sku: row.sku_group,
    length: Number(row.length),
    connector_code: row.connector_code,
  });

  return {
    status: 200,
    body: {
      cable: {
        serial_number: row.serial_number,
        sku: variantSku,
        sku_group: row.sku_group,
        prefix: row.prefix,
        series: seriesForPrefix(row.prefix),
        color: parsed.pattern_name ?? null,
        connector_type: connectorDisplay,
        core_cable: seriesData?.core_cable ?? null,
        length: Number(row.length),
        test_passed: row.test_passed,
        test_date: row.test_timestamp,
      },
    },
  };
}

/**
 * Register a cable to a customer.
 * @param {object} p
 * @param {string} p.code            registration code from the label
 * @param {string} p.customerGid     gid://shopify/Customer/<id>, from the signed proxy request
 * @param {boolean} [p.marketingOptIn]
 * @param {{graphql: Function}} [p.admin]  Admin API client from authenticate.public.appProxy
 */
export async function registerCable({ code, customerGid, marketingOptIn, admin }) {
  const normalizedCode = normalize(code);
  if (!normalizedCode) {
    return { status: 400, body: { error: "Registration code is required" } };
  }
  if (!/^gid:\/\/shopify\/Customer\/\d+$/.test(customerGid || "")) {
    return { status: 401, body: { error: "Please log in to register a cable", code: "LOGIN_REQUIRED" } };
  }

  const lookupResult = await query(
    `SELECT serial_number, sku_group, shopify_gid, registration_code
     FROM audio_cables
     WHERE registration_code = $1`,
    [normalizedCode]
  );
  if (lookupResult.rows.length === 0) return NOT_FOUND;

  const cable = lookupResult.rows[0];
  if (cable.shopify_gid && cable.shopify_gid !== "") return ALREADY;

  // Register the owner and record the audit event in one transaction.
  const client = await getClient();
  let updated = 0;
  try {
    await client.query("BEGIN");
    const upd = await client.query(
      `UPDATE audio_cables
       SET shopify_gid = $1, registered_at = NOW(), updated_timestamp = NOW()
       WHERE registration_code = $2 AND (shopify_gid IS NULL OR shopify_gid = '')`,
      [customerGid, normalizedCode]
    );
    updated = upd.rowCount;
    if (updated > 0) {
      await recordCableEvent(client, {
        serialNumber: cable.serial_number,
        event: "registered",
        actor: "buyer",
        detail: { from: null, to: customerGid, code: normalizedCode },
      });
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  // Someone else claimed it between the lookup and the update.
  if (updated === 0) return ALREADY;

  if (marketingOptIn && admin) {
    try {
      await subscribeToEmailMarketing(admin, customerGid);
    } catch (err) {
      console.error("Failed to update marketing consent:", err);
    }
  }

  return {
    status: 200,
    body: {
      success: true,
      cable: { serial_number: cable.serial_number, sku_group: cable.sku_group },
    },
  };
}

async function subscribeToEmailMarketing(admin, customerGid) {
  const res = await admin.graphql(
    `mutation customerEmailMarketingConsentUpdate($input: CustomerEmailMarketingConsentUpdateInput!) {
      customerEmailMarketingConsentUpdate(input: $input) {
        customer { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        input: {
          customerId: customerGid,
          emailMarketingConsent: {
            marketingOptInLevel: "SINGLE_OPT_IN",
            marketingState: "SUBSCRIBED",
            consentUpdatedAt: new Date().toISOString(),
          },
        },
      },
    }
  );
  const data = await res.json();
  const errs = data.data?.customerEmailMarketingConsentUpdate?.userErrors || [];
  if (errs.length > 0) console.error("Marketing consent errors:", errs);
}
