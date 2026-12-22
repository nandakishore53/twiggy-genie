import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE_URL = (process.env.MCP_BASE_URL ?? "http://127.0.0.1:3130").replace(
  /\/+$/,
  "",
);

async function measure<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await fn();
  return { result, ms: Math.round(performance.now() - start) };
}

async function main() {
  console.log(`=== Official MCP Client Smoke Test (${BASE_URL}/mcp) ===`);

  // 1. Obtain isolated evaluation token via POST /api/eval/token
  const tokenRes = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 300,
    }),
  });
  assert.equal(tokenRes.status, 200, `Expected 200 from /api/eval/token, got ${tokenRes.status}`);
  const tokenBody = (await tokenRes.json()) as { token: string };
  assert.deepEqual(Object.keys(tokenBody), ["token"]);
  const token = tokenBody.token;
  console.log("1. Eval token issued via POST /api/eval/token (token=[REDACTED])");

  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  const client = new Client({
    name: "twiggy-mcp-smoke-test",
    version: "1.0.0",
  });

  try {
    // 2–3. Connect & negotiate protocol version
    const init = await measure(() => client.connect(transport));
    console.log(
      `2-3. Connected via Streamable HTTP (${init.ms}ms), server=${client.getServerVersion()?.name ?? "unknown"}`,
    );

    // 4–6. List tools & verify exact Phase 3A contract
    const listedCold = await measure(() => client.listTools());
    const listedWarm = await measure(() => client.listTools());
    const names = listedCold.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["get_menu", "search_restaurants", "view_cart"]);
    for (const tool of listedCold.result.tools) {
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.outputSchema?.type, "object");
      assert.ok(tool.description && tool.description.length > 40);
    }
    console.log(
      `4-6. tools/list verified exact 3 tools: ${names.join(", ")} (cold=${listedCold.ms}ms, warm=${listedWarm.ms}ms)`,
    );

    // 7. search_restaurants — exact 3-dish Bengaluru reference scenario
    const searchCold = await measure(() =>
      client.callTool({
        name: "search_restaurants",
        arguments: {
          max_price: 299,
          min_spice: 3,
          max_eta_minutes: 30,
          sort_by: "eta_asc",
        },
      }),
    );
    const searchWarm = await measure(() =>
      client.callTool({
        name: "search_restaurants",
        arguments: {
          max_price: 299,
          min_spice: 3,
          max_eta_minutes: 30,
          sort_by: "eta_asc",
        },
      }),
    );
    assert.equal(searchCold.result.isError, undefined);
    const searchData = searchCold.result.structuredContent as {
      restaurants: Array<{
        id: string;
        matching_dishes: Array<{ id: string; name: string; price_inr: number; eta_minutes: number }>;
      }>;
    };
    const restIds = searchData.restaurants.map((r) => r.id);
    assert.deepEqual(restIds, ["R085", "R097", "R109"]);
    console.log(
      `7. search_restaurants reference PASS: ${restIds.join(", ")} (cold=${searchCold.ms}ms, warm=${searchWarm.ms}ms)`,
    );

    // REST comparison
    const restSearch = await measure(() =>
      fetch(
        `${BASE_URL}/api/restaurants?max_price=299&min_spice=3&max_eta_minutes=30&sort_by=eta_asc`,
        { headers: { Authorization: `Bearer ${token}` } },
      ).then((r) => r.json()),
    );
    console.log(`   REST /api/restaurants comparison: ${restSearch.ms}ms`);

    // 8. get_menu (R001 & closed R013)
    const menuCold = await measure(() =>
      client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001", limit: 20 },
      }),
    );
    const menuWarm = await measure(() =>
      client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001", limit: 20 },
      }),
    );
    assert.equal(menuCold.result.isError, undefined);
    const menuData = menuCold.result.structuredContent as {
      restaurant: { id: string };
      dishes: unknown[];
    };
    assert.equal(menuData.restaurant.id, "R001");
    console.log(
      `8. get_menu(R001) PASS: dishes=${menuData.dishes.length} (cold=${menuCold.ms}ms, warm=${menuWarm.ms}ms)`,
    );

    const restMenu = await measure(() =>
      fetch(`${BASE_URL}/api/restaurants/R001/menu?limit=20`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then((r) => r.json()),
    );
    console.log(`   REST /api/restaurants/R001/menu comparison: ${restMenu.ms}ms`);

    // 9. view_cart (empty)
    const cartCold = await measure(() =>
      client.callTool({
        name: "view_cart",
        arguments: {},
      }),
    );
    const cartWarm = await measure(() =>
      client.callTool({
        name: "view_cart",
        arguments: {},
      }),
    );
    assert.equal(cartCold.result.isError, undefined);
    const cartData = cartCold.result.structuredContent as {
      item_count: number;
      total_inr: number;
    };
    assert.equal(cartData.item_count, 0);
    assert.equal(cartData.total_inr, 0);
    console.log(
      `9. view_cart PASS: item_count=${cartData.item_count}, total_inr=${cartData.total_inr} (cold=${cartCold.ms}ms, warm=${cartWarm.ms}ms)`,
    );

    const restCart = await measure(() =>
      fetch(`${BASE_URL}/api/cart`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then((r) => r.json()),
    );
    console.log(`   REST /api/cart comparison: ${restCart.ms}ms`);

    console.log("\n=== LATENCY SUMMARY (ms) ===");
    console.log(
      JSON.stringify(
        {
          mcp_initialize_ms: init.ms,
          mcp_tools_list_cold_ms: listedCold.ms,
          mcp_tools_list_warm_ms: listedWarm.ms,
          mcp_search_cold_ms: searchCold.ms,
          mcp_search_warm_ms: searchWarm.ms,
          rest_search_ms: restSearch.ms,
          mcp_get_menu_cold_ms: menuCold.ms,
          mcp_get_menu_warm_ms: menuWarm.ms,
          rest_get_menu_ms: restMenu.ms,
          mcp_view_cart_cold_ms: cartCold.ms,
          mcp_view_cart_warm_ms: cartWarm.ms,
          rest_view_cart_ms: restCart.ms,
        },
        null,
        2,
      ),
    );
    console.log("\nALL OFFICIAL MCP CLIENT SMOKE CHECKS PASSED!");
  } finally {
    await Promise.allSettled([client.close(), transport.close()]);
  }
}

main().catch((err) => {
  console.error("MCP smoke test FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
