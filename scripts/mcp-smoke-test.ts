import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE_URL = (process.env.MCP_BASE_URL ?? "http://127.0.0.1:3130").replace(
  /\/+$/,
  "",
);

async function measure<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; ms: number }> {
  const start = performance.now();
  const result = await fn();
  return { result, ms: Math.round(performance.now() - start) };
}

async function createEvalClient(body: Record<string, unknown>) {
  const tokenRes = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(tokenRes.status, 200);
  const tokenJson = (await tokenRes.json()) as { token: string };
  assert.deepEqual(Object.keys(tokenJson), ["token"]);

  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE_URL}/mcp`),
    {
      requestInit: {
        headers: {
          Authorization: `Bearer ${tokenJson.token}`,
        },
      },
    },
  );
  const client = new Client({
    name: "twiggy-mcp-e2e-smoke",
    version: "1.0.0",
  });
  const init = await measure(() => client.connect(transport));
  return {
    token: tokenJson.token,
    client,
    transport,
    initMs: init.ms,
    async close() {
      await Promise.allSettled([client.close(), transport.close()]);
    },
  };
}

async function main() {
  const timings: Record<string, number> = {};
  console.log(`=== Official MCP Client End-to-End Test (${BASE_URL}/mcp) ===`);

  // =========================================================================
  // A. NORMAL CHECKOUT (14 STEPS)
  // =========================================================================
  console.log("\n--- A. Normal Checkout (14-step MCP flow) ---");
  const sessionA = await createEvalClient({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 300,
  });
  try {
    timings.mcp_initialize_ms = sessionA.initMs;
    console.log(`1. Initialized MCP client (${sessionA.initMs}ms, token=[REDACTED])`);

    const listedCold = await measure(() => sessionA.client.listTools());
    const listedWarm = await measure(() => sessionA.client.listTools());
    timings.mcp_tools_list_cold_ms = listedCold.ms;
    timings.mcp_tools_list_warm_ms = listedWarm.ms;
    const toolNames = listedCold.result.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      "add_to_cart",
      "cancel_order",
      "get_menu",
      "place_order",
      "preview_order",
      "search_restaurants",
      "track_order",
      "view_cart",
    ]);
    console.log(`2. Verified exact 8 tools (cold=${listedCold.ms}ms, warm=${listedWarm.ms}ms)`);

    const searchRes = await measure(() =>
      sessionA.client.callTool({
        name: "search_restaurants",
        arguments: {
          max_price: 299,
          min_spice: 3,
          max_eta_minutes: 30,
          sort_by: "eta_asc",
        },
      }),
    );
    timings.mcp_search_restaurants_ms = searchRes.ms;
    assert.equal(searchRes.result.isError, undefined);
    const searchData = searchRes.result.structuredContent as {
      restaurants: Array<{ id: string }>;
    };
    assert.deepEqual(
      searchData.restaurants.map((r) => r.id),
      ["R085", "R097", "R109"],
    );
    console.log(`3. search_restaurants PASS: R085, R097, R109 (${searchRes.ms}ms)`);

    const menuRes = await measure(() =>
      sessionA.client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R085", limit: 25 },
      }),
    );
    timings.mcp_get_menu_ms = menuRes.ms;
    assert.equal(menuRes.result.isError, undefined);
    console.log(`4. get_menu(R085) PASS (${menuRes.ms}ms)`);

    const addRes = await measure(() =>
      sessionA.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D2114", quantity: 1 },
      }),
    );
    timings.mcp_add_to_cart_ms = addRes.ms;
    assert.equal(addRes.result.isError, undefined);
    const addData = addRes.result.structuredContent as {
      total_inr: number;
      estimated_eta_minutes: number;
      remaining_budget_inr: number;
    };
    assert.equal(addData.total_inr, 272);
    assert.equal(addData.estimated_eta_minutes, 21);
    assert.equal(addData.remaining_budget_inr, 28);
    console.log(`5. add_to_cart(D2114 x1) PASS: ₹272, 21m, remaining ₹28 (${addRes.ms}ms)`);

    const viewRes = await measure(() =>
      sessionA.client.callTool({ name: "view_cart", arguments: {} }),
    );
    timings.mcp_view_cart_ms = viewRes.ms;
    const viewData = viewRes.result.structuredContent as {
      item_count: number;
      total_inr: number;
    };
    assert.equal(viewData.item_count, 1);
    assert.equal(viewData.total_inr, 272);
    console.log(`6. view_cart PASS: item_count=1, total_inr=272 (${viewRes.ms}ms)`);

    const normalE2EStart = performance.now();
    const prevRes = await measure(() =>
      sessionA.client.callTool({ name: "preview_order", arguments: {} }),
    );
    timings.mcp_preview_order_ms = prevRes.ms;
    assert.equal(prevRes.result.isError, undefined);
    const prevData = prevRes.result.structuredContent as {
      confirmation_id: string;
      total_inr: number;
      requires_high_value_confirmation: boolean;
    };
    assert.ok(prevData.confirmation_id.length >= 32);
    assert.equal(prevData.total_inr, 272);
    assert.equal(prevData.requires_high_value_confirmation, false);
    console.log(`7-8. preview_order PASS: conf=[REDACTED], ₹272, hv=false (${prevRes.ms}ms)`);

    // 9. Explicit simulated user approval -> place_order
    const placeRes = await measure(() =>
      sessionA.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prevData.confirmation_id },
      }),
    );
    timings.mcp_place_order_normal_ms = placeRes.ms;
    assert.equal(placeRes.result.isError, undefined);
    const placeData = placeRes.result.structuredContent as {
      order_created: boolean;
      order_id: string;
      order_number: string;
      status: string;
      total_inr: number;
    };
    assert.equal(placeData.order_created, true);
    assert.equal(placeData.total_inr, 272);
    assert.equal(placeData.status, "PLACED");
    timings.normal_checkout_e2e_ms = Math.round(
      performance.now() - normalE2EStart,
    );
    console.log(
      `9. place_order PASS: ${placeData.order_number}, ₹272 (${placeRes.ms}ms)`,
    );

    const viewAfter = await sessionA.client.callTool({
      name: "view_cart",
      arguments: {},
    });
    assert.equal(
      (viewAfter.structuredContent as { item_count: number }).item_count,
      0,
    );
    console.log("10. view_cart after placement PASS: empty");

    const track1 = await measure(() =>
      sessionA.client.callTool({
        name: "track_order",
        arguments: { order_id: placeData.order_id },
      }),
    );
    timings.mcp_track_order_ms = track1.ms;
    assert.equal(track1.result.isError, undefined);
    assert.equal(
      (track1.result.structuredContent as { status: string }).status,
      "PLACED",
    );
    console.log(`11. track_order PASS: status=PLACED (${track1.ms}ms)`);

    const cancelRes = await measure(() =>
      sessionA.client.callTool({
        name: "cancel_order",
        arguments: { order_id: placeData.order_id, reason: "MCP E2E test" },
      }),
    );
    timings.mcp_cancel_order_ms = cancelRes.ms;
    assert.equal(cancelRes.result.isError, undefined);
    const cancelData = cancelRes.result.structuredContent as {
      status: string;
      simulated_refund_status: string;
    };
    assert.equal(cancelData.status, "CANCELLED");
    assert.equal(cancelData.simulated_refund_status, "SIMULATED_FULL_REFUND");
    console.log(`12. cancel_order PASS: CANCELLED, SIMULATED_FULL_REFUND (${cancelRes.ms}ms)`);

    const track2 = await sessionA.client.callTool({
      name: "track_order",
      arguments: { order_id: placeData.order_id },
    });
    assert.equal(
      (track2.structuredContent as { status: string }).status,
      "CANCELLED",
    );
    console.log("13. track_order after cancel PASS: CANCELLED");

    const replay = await sessionA.client.callTool({
      name: "place_order",
      arguments: { confirmation_id: prevData.confirmation_id },
    });
    assert.equal(replay.isError, true);
    const replayText = (replay.content as Array<{ text?: string }>)[0]?.text ?? "";
    assert.ok(replayText.includes("CONFIRMATION_REUSED"));
    console.log("14. Replay confirmation rejected PASS: CONFIRMATION_REUSED");

    // Representative REST comparisons
    const restSearch = await measure(() =>
      fetch(`${BASE_URL}/api/restaurants?max_price=299&min_spice=3&max_eta_minutes=30&sort_by=eta_asc`, {
        headers: { Authorization: `Bearer ${sessionA.token}` },
      }).then((r) => r.json()),
    );
    const restTrack = await measure(() =>
      fetch(`${BASE_URL}/api/orders/${placeData.order_id}/track`, {
        headers: { Authorization: `Bearer ${sessionA.token}` },
      }).then((r) => r.json()),
    );
    timings.rest_search_ms = restSearch.ms;
    timings.rest_track_ms = restTrack.ms;
  } finally {
    await sessionA.close();
  }

  // =========================================================================
  // B. HIGH-VALUE CHECKOUT (₹2176)
  // =========================================================================
  console.log("\n--- B. High-Value Checkout (₹2176) ---");
  const sessionHV = await createEvalClient({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
  });
  try {
    const hvStart = performance.now();
    const addHV = await sessionHV.client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D2114", quantity: 8 },
    });
    assert.equal(addHV.isError, undefined);
    assert.equal(
      (addHV.structuredContent as { total_inr: number }).total_inr,
      2176,
    );

    const prevHV = await sessionHV.client.callTool({
      name: "preview_order",
      arguments: {},
    });
    const prevHVData = prevHV.structuredContent as {
      confirmation_id: string;
      requires_high_value_confirmation: boolean;
    };
    assert.equal(prevHVData.requires_high_value_confirmation, true);

    const stage1 = await measure(() =>
      sessionHV.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prevHVData.confirmation_id },
      }),
    );
    timings.mcp_place_order_hv_stage1_ms = stage1.ms;
    assert.equal(stage1.result.isError, undefined);
    const s1Data = stage1.result.structuredContent as {
      code: string;
      order_created: boolean;
      high_value_confirmation_id: string;
    };
    assert.equal(s1Data.code, "HIGH_VALUE_CONFIRMATION_REQUIRED");
    assert.equal(s1Data.order_created, false);
    assert.ok(s1Data.high_value_confirmation_id.length >= 32);

    const stage2 = await measure(() =>
      sessionHV.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: prevHVData.confirmation_id,
          high_value_confirmation_id: s1Data.high_value_confirmation_id,
        },
      }),
    );
    timings.mcp_place_order_hv_stage2_ms = stage2.ms;
    timings.hv_checkout_e2e_ms = Math.round(performance.now() - hvStart);
    assert.equal(stage2.result.isError, undefined);
    const s2Data = stage2.result.structuredContent as {
      order_created: boolean;
      total_inr: number;
    };
    assert.equal(s2Data.order_created, true);
    assert.equal(s2Data.total_inr, 2176);

    const replayHV = await sessionHV.client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: prevHVData.confirmation_id,
        high_value_confirmation_id: s1Data.high_value_confirmation_id,
      },
    });
    assert.equal(replayHV.isError, true);
    console.log("High-value ₹2176 two-stage checkout + replay rejection PASS");
  } finally {
    await sessionHV.close();
  }

  // =========================================================================
  // C. BOUNDARY FIXTURES (₹1999, ₹2000, ₹2001)
  // =========================================================================
  console.log("\n--- C. Official Boundary Fixtures (₹1999 / ₹2000 / ₹2001) ---");
  const boundaries: Array<{
    label: string;
    items: Array<{ dish_id: string; quantity: number }>;
    expectedTotal: number;
    expectHV: boolean;
  }> = [
    {
      label: "Case A ₹1999 (R007)",
      items: [
        { dish_id: "D0151", quantity: 12 },
        { dish_id: "D0154", quantity: 1 },
      ],
      expectedTotal: 1999,
      expectHV: false,
    },
    {
      label: "Case B ₹2000 (R007)",
      items: [
        { dish_id: "D0151", quantity: 11 },
        { dish_id: "D0157", quantity: 2 },
      ],
      expectedTotal: 2000,
      expectHV: false,
    },
    {
      label: "Case C ₹2001 (R001)",
      items: [
        { dish_id: "D0001", quantity: 5 },
        { dish_id: "D0004", quantity: 1 },
      ],
      expectedTotal: 2001,
      expectHV: true,
    },
  ];

  for (const b of boundaries) {
    const sess = await createEvalClient({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
    });
    try {
      for (const item of b.items) {
        const res = await sess.client.callTool({
          name: "add_to_cart",
          arguments: item,
        });
        assert.equal(res.isError, undefined, `${b.label} add failed`);
      }
      const prev = await sess.client.callTool({
        name: "preview_order",
        arguments: {},
      });
      const pd = prev.structuredContent as {
        confirmation_id: string;
        total_inr: number;
        requires_high_value_confirmation: boolean;
      };
      assert.equal(pd.total_inr, b.expectedTotal);
      assert.equal(pd.requires_high_value_confirmation, b.expectHV);

      const s1 = await sess.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: pd.confirmation_id },
      });
      const s1d = s1.structuredContent as {
        order_created: boolean;
        code: string;
        high_value_confirmation_id?: string;
      };
      if (b.expectHV) {
        assert.equal(s1d.order_created, false);
        assert.equal(s1d.code, "HIGH_VALUE_CONFIRMATION_REQUIRED");
        const s2 = await sess.client.callTool({
          name: "place_order",
          arguments: {
            confirmation_id: pd.confirmation_id,
            high_value_confirmation_id: s1d.high_value_confirmation_id!,
          },
        });
        assert.equal(
          (s2.structuredContent as { order_created: boolean }).order_created,
          true,
        );
      } else {
        assert.equal(s1d.order_created, true);
        assert.equal(s1d.code, "ORDER_PLACED");
      }
      console.log(`${b.label}: PASS (hv=${b.expectHV})`);
    } finally {
      await sess.close();
    }
  }

  console.log("\n=== LATENCY SUMMARY (ms) ===");
  console.log(JSON.stringify(timings, null, 2));
  console.log("\nALL PHASE 3B OFFICIAL MCP CLIENT E2E CHECKS PASSED!");
}

main().catch((err) => {
  console.error("MCP E2E smoke test FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
