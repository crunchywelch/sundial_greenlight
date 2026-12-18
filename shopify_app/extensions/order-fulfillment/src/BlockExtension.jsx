/** @jsxImportSource preact */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState, useCallback } from "preact/hooks";

// Admin block on the order details page. fetch() to the app's own URL (a
// relative path resolves against application_url) carries the admin session
// token automatically; /api/order-fulfillment requires it.
export default async () => {
  render(<OrderFulfillmentBlock />, document.body);
};

function OrderFulfillmentBlock() {
  const [lineItems, setLineItems] = useState([]);
  const [customerId, setCustomerId] = useState(null);
  // B2B order: the purchasing company + location. null for a retail order.
  const [company, setCompany] = useState(null);
  const [fulfillmentStatus, setFulfillmentStatus] = useState(null);
  const [assignedCables, setAssignedCables] = useState([]);
  const [greenlightHosts, setGreenlightHosts] = useState([]);
  const [banner, setBanner] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lastTimestamp, setLastTimestamp] = useState(0);
  const [showAllScanned, setShowAllScanned] = useState(false);

  const isReadOnly = fulfillmentStatus === "FULFILLED";

  const orderId = shopify.data.selected?.[0]?.id;

  // Fetch order details via admin GraphQL
  useEffect(() => {
    if (!orderId) {
      setLoading(false);
      return;
    }

    async function fetchOrder() {
      try {
        const result = await shopify.query(
          `query getOrder($id: ID!) {
            order(id: $id) {
              displayFulfillmentStatus
              customer {
                id
              }
              purchasingEntity {
                __typename
                ... on PurchasingCompany {
                  company { id name }
                  location { id name }
                }
              }
              lineItems(first: 50) {
                edges {
                  node {
                    title
                    quantity
                    sku
                  }
                }
              }
            }
          }`,
          { variables: { id: orderId } }
        );

        const order = /** @type {any} */ (result)?.data?.order;
        if (order) {
          setCustomerId(order.customer?.id || null);
          const pe = order.purchasingEntity;
          if (pe?.__typename === "PurchasingCompany" && pe.company?.id) {
            setCompany({
              id: pe.company.id,
              name: pe.company.name || null,
              locationId: pe.location?.id || null,
            });
          } else {
            setCompany(null);
          }
          setFulfillmentStatus(order.displayFulfillmentStatus || null);
          const items = (order.lineItems?.edges || []).map((e) => ({
            title: e.node.title,
            quantity: e.node.quantity,
            sku: e.node.sku,
          }));
          setLineItems(items);
        }
      } catch (err) {
        console.error("Error fetching order:", err);
      } finally {
        setLoading(false);
      }
    }

    fetchOrder();
  }, [orderId]);

  // Fetch assigned cables from our API
  const fetchAssignedCables = useCallback(async () => {
    if (!orderId) return;
    try {
      const response = await fetch(
        `/api/order-fulfillment?orderId=${encodeURIComponent(orderId)}`
      );
      if (response.ok) {
        const result = await response.json();
        setAssignedCables(result.cables || []);
      }
    } catch (err) {
      console.error("Error fetching assigned cables:", err);
    }
  }, [orderId]);

  // Initial fetch of assigned cables
  useEffect(() => {
    fetchAssignedCables();
  }, [fetchAssignedCables]);

  // Show banner with auto-dismiss
  const showBanner = useCallback((tone, title) => {
    setBanner({ tone, title });
    setTimeout(() => setBanner(null), 4000);
  }, []);

  // Assign a scanned cable
  const assignCable = useCallback(
    async (serial) => {
      // A B2B order has a company but often no meaningful end customer, so the
      // company must be able to gate the assign on its own.
      if (!orderId || (!customerId && !company)) {
        showBanner("warning", "Order has no customer or company assigned");
        return;
      }

      const lineItemSkus = lineItems.map((li) => li.sku).filter(Boolean);

      try {
        const response = await fetch("/api/order-fulfillment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "assignCable",
            serialNumber: serial,
            orderId,
            customerId,
            companyId: company?.id || null,
            companyLocationId: company?.locationId || null,
            lineItemSkus,
          }),
        });

        const result = await response.json();

        if (response.ok && result.success) {
          showBanner("success", `Assigned ${serial} (${result.cable.sku})`);
          fetchAssignedCables();
        } else {
          const code = result.code;
          if (code === "NOT_FOUND") {
            showBanner("critical", `Cable ${serial} not found`);
          } else if (code === "DUPLICATE") {
            showBanner("warning", `${serial} already scanned for this order`);
            fetchAssignedCables();
          } else if (code === "ALREADY_ASSIGNED") {
            showBanner("critical", `${serial} is assigned to a different order`);
          } else if (code === "ALREADY_REGISTERED") {
            showBanner("critical", `${serial} is registered to an end owner and can't be sold to a dealer`);
          } else if (code === "SOLD_TO_DEALER") {
            showBanner("critical", `${serial} is sold to a dealer and can't be assigned to a retail customer`);
          } else if (code === "QC_FAILED") {
            showBanner("critical", `${serial} failed QC and can't be shipped`);
          } else if (code === "NOT_TESTED") {
            showBanner("critical", `${serial} hasn't been QC tested and can't be shipped`);
          } else if (code === "SKU_MISMATCH") {
            showBanner(
              "critical",
              `SKU mismatch: ${serial} is ${result.cableSku}, not in this order`
            );
          } else {
            showBanner("critical", result.error || "Failed to assign cable");
          }
        }
      } catch (err) {
        console.error("Error assigning cable:", err);
        showBanner("critical", "Network error assigning cable");
      }
    },
    [orderId, customerId, company, lineItems, showBanner, fetchAssignedCables]
  );

  // Unassign a cable
  const unassignCable = useCallback(
    async (serial) => {
      try {
        const response = await fetch("/api/order-fulfillment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "unassignCable",
            serialNumber: serial,
            orderId,
          }),
        });

        if (response.ok) {
          showBanner("success", `Removed ${serial}`);
          fetchAssignedCables();
        } else {
          showBanner("critical", "Failed to remove cable");
        }
      } catch (err) {
        showBanner("critical", "Network error removing cable");
      }
    },
    [orderId, showBanner, fetchAssignedCables]
  );

  // Poll for scanner events
  useEffect(() => {
    if (!orderId || isReadOnly) return;

    const interval = setInterval(async () => {
      try {
        const response = await fetch(
          `/api/order-fulfillment?since=${lastTimestamp}&_t=${Date.now()}`
        );
        const data = await response.json();

        const greenlightActive = data.greenlightActive || [];
        setGreenlightHosts(greenlightActive);

        if (
          data.serial &&
          data.timestamp > lastTimestamp &&
          greenlightActive.length === 0
        ) {
          setLastTimestamp(data.timestamp);
          assignCable(data.serial);
        }
      } catch (err) {
        // Silently fail, will retry
      }
    }, 500);

    return () => clearInterval(interval);
  }, [lastTimestamp, orderId, assignCable, isReadOnly]);

  // Calculate progress per SKU and collect the cables matching each line.
  const skuProgress = lineItems.map((li) => {
    const matchingCables = assignedCables.filter((c) => c.sku === li.sku);
    return { ...li, scanned: matchingCables.length, cables: matchingCables };
  });

  // Cables whose current variant SKU doesn't match any line item (e.g. a
  // cable reclassified after fulfillment so the cable's derived SKU drifted
  // from the stored line item SKU). Surface them so they're not invisible.
  const matchedSkus = new Set(lineItems.map((li) => li.sku).filter(Boolean));
  const unmatchedCables = assignedCables.filter(
    (c) => !c.sku || !matchedSkus.has(c.sku)
  );

  const totalNeeded = lineItems.reduce((sum, li) => sum + li.quantity, 0);
  const totalScanned = assignedCables.length;

  if (loading) {
    return (
      <s-admin-block heading="Fulfillment">
        <s-text>Loading order...</s-text>
      </s-admin-block>
    );
  }

  if (!orderId) {
    return (
      <s-admin-block heading="Fulfillment">
        <s-text color="subdued">No order selected.</s-text>
      </s-admin-block>
    );
  }

  return (
    <s-admin-block heading={`Fulfillment (${totalScanned}/${totalNeeded})`}>
      <s-stack gap="base">
        {/* B2B order: show the dealer so the operator knows this is wholesale. */}
        {company && (
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-badge tone="info">{`B2B · ${company.name || "Company"}`}</s-badge>
          </s-stack>
        )}

        {/* Scanner status (active mode only) */}
        {!isReadOnly && (
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-text type="strong">Scanner</s-text>
            {greenlightHosts.length > 0 ? (
              <s-badge tone="info">{`Greenlight scanning on ${greenlightHosts.join(", ")}`}</s-badge>
            ) : (
              <s-badge tone="success">Active</s-badge>
            )}
          </s-stack>
        )}

        {/* Scan result banner */}
        {!isReadOnly && banner && (
          <s-banner tone={banner.tone} heading={banner.title} />
        )}

        <s-divider />

        {/* Line items. Read-only collapses each line to a single row:
            serials first (the operator's primary lookup key), then the
            title/SKU, then the scanned/qty badge. Active fulfillment shows
            per-line counts only — the scanned cables get their own panel
            below where per-cable Remove buttons live. */}
        <s-text type="strong">Line Items</s-text>
        {skuProgress.map((item, index) => {
          const serials = item.cables.map((c) => `#${c.serial_number}`).join(", ");
          const titleAndSku = `${item.title}${item.sku ? ` (${item.sku})` : ""}`;
          return (
            <s-stack
              key={index}
              direction="inline"
              gap="base"
              alignItems="center"
              justifyContent="space-between"
            >
              <s-box>
                {isReadOnly && serials && (
                  <>
                    <s-text type="strong">{serials}</s-text>
                    {" — "}
                  </>
                )}
                <s-text color={isReadOnly && serials ? "subdued" : undefined}>
                  {titleAndSku}
                </s-text>
              </s-box>
              <s-badge
                tone={
                  item.scanned >= item.quantity
                    ? "success"
                    : item.scanned > 0
                    ? "warning"
                    : "neutral"
                }
              >
                {`${item.scanned}/${item.quantity}`}
              </s-badge>
            </s-stack>
          );
        })}

        {/* Cables whose current variant SKU doesn't match any line item
            (typically: cable reclassified after fulfillment). One line each. */}
        {isReadOnly && unmatchedCables.length > 0 && (
          <>
            <s-divider />
            <s-text type="strong">Other scanned cables</s-text>
            {unmatchedCables.map((cable) => (
              <s-box key={cable.serial_number}>
                <s-text type="strong">{`#${cable.serial_number}`}</s-text>
                {cable.sku ? <s-text color="subdued">{` — ${cable.sku}`}</s-text> : null}
              </s-box>
            ))}
          </>
        )}

        {/* Active-fulfillment scanned cables panel: per-cable list with
            Remove buttons. Hidden in read-only mode (line items panel
            above covers the same data). */}
        {!isReadOnly && assignedCables.length > 0 && (
          <>
            <s-divider />
            <s-stack
              direction="inline"
              gap="base"
              alignItems="center"
              justifyContent="space-between"
            >
              <s-text type="strong">{`Scanned Cables (${assignedCables.length})`}</s-text>
              {assignedCables.length > 5 && (
                <s-button
                  variant="tertiary"
                  onClick={() => setShowAllScanned(!showAllScanned)}
                >
                  {showAllScanned ? "Show recent" : `Show all (${assignedCables.length})`}
                </s-button>
              )}
            </s-stack>
            {(showAllScanned ? assignedCables : assignedCables.slice(0, 5)).map((cable) => (
              <s-stack
                key={cable.serial_number}
                direction="inline"
                gap="base"
                alignItems="center"
                justifyContent="space-between"
              >
                <s-box>
                  <s-text type="strong">{`#${cable.serial_number}`}</s-text>
                  <s-text>
                    {` - ${cable.series || ""}${cable.color ? ` ${cable.color}` : ""}${cable.sku ? ` (${cable.sku})` : ""}`}
                  </s-text>
                </s-box>
                <s-button
                  variant="tertiary"
                  tone="critical"
                  onClick={() => unassignCable(cable.serial_number)}
                >
                  Remove
                </s-button>
              </s-stack>
            ))}
          </>
        )}
      </s-stack>
    </s-admin-block>
  );
}
