/** @jsxImportSource preact */
import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

const MAX_DISPLAY = 3;

// Admin block on the customer details page. fetch() to the app's own URL (a
// relative path resolves against application_url) carries the admin session
// token automatically; /api/customer-cables requires it.
export default async () => {
  render(<CustomerCablesBlock />, document.body);
};

function CustomerCablesBlock() {
  const [cables, setCables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Get customer ID from the admin context
  const customerId = shopify.data.selected?.[0]?.id;

  useEffect(() => {
    if (!customerId) {
      setLoading(false);
      return;
    }

    async function fetchCables() {
      try {
        const response = await fetch(
          `/api/customer-cables?customerId=${encodeURIComponent(customerId)}`
        );

        if (!response.ok) {
          throw new Error("Failed to fetch cables");
        }

        const result = await response.json();
        setCables(result.cables || []);
      } catch (err) {
        console.error("Error fetching cables:", err);
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }

    fetchCables();
  }, [customerId]);

  if (loading) {
    return (
      <s-admin-block heading="Cables">
        <s-text>Loading cables...</s-text>
      </s-admin-block>
    );
  }

  if (error) {
    return (
      <s-admin-block heading="Cables">
        <s-text tone="critical">{`Error: ${error}`}</s-text>
      </s-admin-block>
    );
  }

  if (cables.length === 0) {
    return (
      <s-admin-block heading="Cables">
        <s-text color="subdued">No cables assigned to this customer.</s-text>
      </s-admin-block>
    );
  }

  // Extract numeric ID from GID for URL
  const numericId = customerId?.split("/").pop();
  const displayCables = cables.slice(0, MAX_DISPLAY);
  const hasMore = cables.length > MAX_DISPLAY;

  return (
    <s-admin-block heading={`Cables (${cables.length})`}>
      <s-stack gap="small-300">
        {displayCables.map((cable) => (
          <s-stack
            key={cable.serial_number}
            direction="inline"
            gap="base"
            alignItems="center"
            justifyContent="space-between"
          >
            <s-box>
              <s-text type="strong">{`#${cable.serial_number}`}</s-text>
              {cable.sku ? <s-text color="subdued">{` — ${cable.sku}`}</s-text> : null}
            </s-box>
            {cable.test_date ? (
              <s-badge tone="success">{`Tested ${new Date(cable.test_date).toLocaleDateString()}`}</s-badge>
            ) : (
              <s-badge tone="warning">Not Tested</s-badge>
            )}
          </s-stack>
        ))}

        {hasMore && (
          <s-link href={`shopify:admin/apps/greenlight-2/app/customer/${numericId}/cables`}>
            {`View all ${cables.length} cables →`}
          </s-link>
        )}
      </s-stack>
    </s-admin-block>
  );
}
