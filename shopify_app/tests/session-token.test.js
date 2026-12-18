/**
 * verifyCustomerAccountToken / sessionTokenKind (b2b.server.js).
 *
 * These guard /api/b2b-* and the customer side of /api/customer-cables, so the
 * cases that matter are the refusals: an admin token (same signing secret,
 * staff user id as sub), no expiry, expired, bad signature, wrong audience.
 * No DB or network: the pool in db.server.js is created lazily.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const SECRET = "test-secret";
const API_KEY = "test-api-key";
process.env.SHOPIFY_API_SECRET = SECRET;
process.env.SHOPIFY_API_KEY = API_KEY;

const { verifyCustomerAccountToken, sessionTokenKind, HttpError } = await import(
  "../app/b2b.server.js"
);

const b64url = (buf) =>
  Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function sign(payload, secret = SECRET) {
  const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64url(JSON.stringify(payload));
  const s = b64url(crypto.createHmac("sha256", secret).update(`${h}.${p}`).digest());
  return `${h}.${p}.${s}`;
}

const now = () => Math.floor(Date.now() / 1000);
const CUSTOMER = "gid://shopify/Customer/123456";

function customerPayload(over = {}) {
  return { aud: API_KEY, dest: "shop.myshopify.com", sub: CUSTOMER, exp: now() + 60, nbf: now() - 1, ...over };
}

function adminPayload(over = {}) {
  return {
    aud: API_KEY,
    iss: "https://shop.myshopify.com/admin",
    dest: "https://shop.myshopify.com",
    sub: "98765",
    exp: now() + 60,
    nbf: now() - 1,
    ...over,
  };
}

const req = (token) =>
  new Request("https://example.test/api/x", token ? { headers: { Authorization: `Bearer ${token}` } } : {});

function assert401(fn) {
  assert.throws(fn, (err) => err instanceof HttpError && err.status === 401);
}

test("accepts a valid customer-account token", () => {
  assert.deepEqual(verifyCustomerAccountToken(req(sign(customerPayload()))), { customerId: CUSTOMER });
});

test("refuses a missing token", () => assert401(() => verifyCustomerAccountToken(req(null))));

test("refuses an admin token signed with the same secret", () =>
  assert401(() => verifyCustomerAccountToken(req(sign(adminPayload())))));

test("refuses an admin token whose sub looks like a customer", () =>
  assert401(() => verifyCustomerAccountToken(req(sign(adminPayload({ sub: CUSTOMER }))))));

test("refuses a token with no exp", () => {
  const { exp, ...noExp } = customerPayload();
  assert401(() => verifyCustomerAccountToken(req(sign(noExp))));
});

test("refuses an expired token", () =>
  assert401(() => verifyCustomerAccountToken(req(sign(customerPayload({ exp: now() - 60 }))))));

test("refuses a token signed with another secret", () =>
  assert401(() => verifyCustomerAccountToken(req(sign(customerPayload(), "wrong")))));

test("refuses a token for another app", () =>
  assert401(() => verifyCustomerAccountToken(req(sign(customerPayload({ aud: "other-app" }))))));

test("refuses a sub that isn't a customer GID", () => {
  for (const sub of ["123456", "gid://shopify/StaffMember/1", "", undefined]) {
    assert401(() => verifyCustomerAccountToken(req(sign(customerPayload({ sub })))));
  }
});

test("sessionTokenKind tells admin from customer tokens", () => {
  assert.equal(sessionTokenKind(req(sign(adminPayload()))), "admin");
  assert.equal(sessionTokenKind(req(sign(customerPayload()))), "customer");
  assert.equal(sessionTokenKind(req(null)), null);
  assert.equal(sessionTokenKind(req("not-a-jwt")), null);
});
