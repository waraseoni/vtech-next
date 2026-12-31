import { beforeEach, describe, expect, it, vi } from "vitest";

// AI job lookup contract: har naye searchable identifier ke saath AI prompt,
// tool schema aur tool executor — teeno update honi chahiye (golden rule).
const fx = vi.hoisted(() => ({
  ors: [] as string[],
  eqs: [] as Array<[string, unknown]>,
  iss: [] as Array<[string, unknown]>,
  ins: [] as Array<[string, unknown]>,
  selects: [] as Array<[string, string]>,
  tables: [] as string[],
  rows: [] as Record<string, unknown>[],
  brandRows: [] as Record<string, unknown>[],
  allocations: [] as Record<string, unknown>[],
  billRows: [] as Record<string, unknown>[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: (table: string) => {
      const mockData = () =>
        table === "transaction_list"
          ? fx.rows
          : table === "brands"
            ? fx.brandRows
            : table === "payment_allocations"
              ? fx.allocations
              : table === "expense_bill_list"
                ? fx.billRows
                : [];
      fx.tables.push(table);
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn((columns: string) => {
        fx.selects.push([table, columns]);
        return chain;
      });
      chain.eq = vi.fn((col: string, v: unknown) => {
        fx.eqs.push([col, v]);
        return chain;
      });
      chain.is = vi.fn((col: string, v: unknown) => {
        fx.iss.push([col, v]);
        return chain;
      });
      chain.or = vi.fn((s: string) => {
        fx.ors.push(s);
        return chain;
      });
      chain.not = vi.fn(() => chain);
      chain.gte = vi.fn(() => chain);
      chain.lte = vi.fn(() => chain);
      chain.head = vi.fn(() => chain);
      chain.order = vi.fn(() => chain);
      chain.limit = vi.fn(() => chain);
      chain.in = vi.fn((col: string, v: unknown) => {
        fx.ins.push([col, v]);
        return chain;
      });
      chain.range = vi.fn(() => Promise.resolve({ data: mockData(), error: null }));
      chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve({ data: mockData(), error: null }).then(resolve, reject);
      return chain;
    },
  }),
}));

import { buildSystemPrompt, executeGeminiTool, geminiTools } from "./gemini-tools";

const brandRow = {
  /** canonical transaction_list.id — allocations source_id isse reference karte hain. */
  id: 8,
  job_id: "28105",
  brand_job_no: "KMK#004",
  client_name: "42",
  item: "Laptop",
  fault: "No display",
  status: 0,
  amount: 1500,
  date_created: "2026-11-28T10:00:00Z",
};

beforeEach(() => {
  fx.ors.length = 0;
  fx.eqs.length = 0;
  fx.iss.length = 0;
  fx.ins.length = 0;
  fx.selects.length = 0;
  fx.tables.length = 0;
  fx.rows = [{ ...brandRow }];
  fx.brandRows = [];
  fx.allocations = [];
  fx.billRows = [];
});

describe("AI search awareness", () => {
  it("system prompt aur tool schema brand_job_no se aware hain", () => {
    const prompt = buildSystemPrompt("staff");
    const tool = geminiTools.find((t) => t.name === "get_job_details_by_id");

    expect(prompt).toContain("brand_job_no");
    expect(tool?.description).toContain("brand number");
    expect(tool?.parameters.properties.job_id.description).toContain("KMK#004");
  });

  it("brand number (KMK#004) se seedha job details deta hai", async () => {
    const out = await executeGeminiTool({
      name: "get_job_details_by_id",
      args: { job_id: "KMK#004" },
    });

    expect(fx.ors[0]).toContain("brand_job_no.ilike.%KMK#004%");
    expect(out.job_details).toMatchObject({
      job_id: "28105",
      brand_job_no: "KMK#004",
    });
  });

  it("text search me bhi brand_job_no clause hota hai", async () => {
    fx.rows = [];
    await executeGeminiTool({
      name: "get_job_details_by_id",
      args: { job_id: "Komaki" },
    });

    expect(fx.ors[0]).toContain("brand_job_no.ilike.%Komaki%");
    expect(fx.ors[0]).toContain("item.ilike.%Komaki%");
  });
});

// B2 — AI bhi brand filter se aware hona chahiye (AGENTS.md golden rule).
describe("AI brand filter awareness", () => {
  it("prompt aur get_recent_jobs schema brand filter batate hain", () => {
    const prompt = buildSystemPrompt("staff");
    const tool = geminiTools.find((t) => t.name === "get_recent_jobs");

    expect(prompt).toContain("/jobs?brand=");
    expect(prompt).toContain("untagged");
    expect(tool?.description).toContain("brand");
    expect(tool?.parameters.properties.brand.description).toContain("untagged");
  });

  it("brand id se us brand ke saare kaam laata hai", async () => {
    await executeGeminiTool({ name: "get_recent_jobs", args: { brand: "5", limit: 10 } });

    expect(fx.eqs).toContainEqual(["brand_id", 5]);
  });

  it("untagged legacy jobs ke liye brand_id IS NULL lagata hai", async () => {
    await executeGeminiTool({ name: "get_recent_jobs", args: { brand: "untagged" } });

    expect(fx.iss).toContainEqual(["brand_id", null]);
  });

  it("brand name/code pehle master se ID resolve hota hai", async () => {
    fx.brandRows = [{ id: 5 }];
    await executeGeminiTool({ name: "get_recent_jobs", args: { brand: "KMK" } });

    expect(fx.ors).toContainEqual("name.ilike.%kmk%,code.ilike.%kmk%");
    expect(fx.eqs).toContainEqual(["brand_id", 5]);
  });
});

// Backup/restore rule — AGENTS.md golden rule: AI ko nayi restore policy batani chahiye.
describe("AI backup/restore awareness", () => {
  it("prompt auth-linked skip aur Admin Restore route batata hai", () => {
    const prompt = buildSystemPrompt("admin");

    expect(prompt).toContain("/backup");
    expect(prompt).toContain("Admin Restore");
    expect(prompt).toContain("ai_providers");
    expect(prompt).toContain("removed-column");
    expect(prompt).toContain("Generated identity PK");
    expect(prompt).toContain("mechanic_id+effective_from");
  });
});

// Recurring expenses — due ≠ paid contract (prompt + schema + executor).
describe("AI recurring expense awareness", () => {
  it("prompt due vs paid, month-close aur route batata hai", () => {
    const prompt = buildSystemPrompt("admin");

    expect(prompt).toContain("expense_bill_list");
    expect(prompt).toContain("Due ≠ paid");
    expect(prompt).toContain("expense_access_list");
    expect(prompt).toContain("/expenses?tab=recurring");
    expect(prompt).toContain("recurring_expense_list");
    expect(prompt).toContain("Shop expense form");
    expect(prompt).toContain("direct expense_list insert se bill auto-settle nahi");
  });

  it("tool schema supports period/status and executor filters that month", async () => {
    const tool = geminiTools.find((t) => t.name === "get_recurring_expense_status");
    expect(tool?.description).toContain("Admin only");
    expect(tool?.parameters.properties.period.description).toContain("YYYY-MM");

    fx.billRows = [
      {
        id: 1,
        recurring_id: 9,
        title: "Shop rent",
        category: "Rent",
        expected_amount: 10000,
        due_date: "2026-12-01",
        status: "pending",
        paid_amount: null,
        paid_on: null,
        skip_reason: null,
      },
      {
        id: 2,
        recurring_id: 10,
        title: "Internet",
        category: "Internet",
        expected_amount: 1200,
        due_date: "2026-12-05",
        status: "paid",
        paid_amount: 1200,
        paid_on: "2026-12-03",
        skip_reason: null,
      },
    ];

    const out = await executeGeminiTool(
      { name: "get_recurring_expense_status", args: { period: "2026-12" } },
      "admin"
    );
    expect(out.period).toBe("2026-12");
    expect(out.pending_count).toBe(1);
    expect(out.pending_total).toBe(10000);
    expect(out.paid_total).toBe(1200);
    expect(fx.eqs).toContainEqual(["period_key", "2026-12"]);
  });

  it("blocks staff from the admin-only tool", async () => {
    const out = await executeGeminiTool(
      { name: "get_recurring_expense_status", args: {} },
      "staff"
    );
    expect(String(out.error)).toContain("sirf Admin");
  });
});

// STEP B — payment enum/reference contract (AGENTS.md golden rule: prompt drift mat karo).
describe("AI payment enum/reference awareness", () => {
  it("prompt valid DB enum values aur reference columns batata hai", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("Cash, UPI, NEFT, Cheque, Bank Transfer, PhonePe/GPay");
    expect(prompt).toContain("Full, Partial, Advance, On Account");
    expect(prompt).toContain("job_id");
    expect(prompt).toContain("bill_no = sale_code");
    expect(prompt).toContain("loan_id");
    expect(prompt).toContain("On account");
    expect(prompt).not.toContain("Bank Transfer, Card.");
    expect(prompt).toContain('"Loan EMI" valid DB values nahi hain');
  });
});

// STEP C — payment_allocations / derived payment_state contract.
// payment_state koi naya searchable identifier NAHI hai: sirf prompt, schema,
// executor enrichment aur tests. Kabhi .or() free-text me nahi daalte.
describe("AI payment allocation / payment_state awareness", () => {
  it("prompt cash-event vs bill-adjustment aur allocation source rules batata hai", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("client_payments = cash event");
    expect(prompt).toContain("payment_allocations = bill adjustment");
    expect(prompt).toContain("source_type sirf 'job' ya 'sale'");
    expect(prompt).toContain("canonical transaction_list.id");
    expect(prompt).toContain("source_code snapshot = sale_code");
    expect(prompt).toContain("collect-emi");
    expect(prompt).toContain("Loan payments payment_allocations me nahi aate");
  });

  it("prompt payment_state ko allocations se derived karta hai (status se nahi)", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("payment_state payment_allocations se derived hai");
    expect(prompt).toContain("unpaid (allocated = 0)");
    expect(prompt).toContain("partial (0 < allocated < billed)");
    expect(prompt).toContain("paid (abs(allocated - billed) <= 0.01)");
    expect(prompt).toContain("advance (overpay");
    expect(prompt).toContain("on_account (payment ke saath koi allocation nahi)");
    expect(prompt).toContain("₹0.01");
    expect(prompt).toContain("koi searchable identifier nahi hai");
  });

  it("prompt status 3 manual hai aur legacy/manual label batata hai", () => {
    const prompt = buildSystemPrompt("admin");

    expect(prompt).toContain("3=Paid (MANUAL workflow status");
    expect(prompt).toContain('"Paid (legacy/manual)"');
    expect(prompt).toContain("status in (2,3,5)");
    expect(prompt).toContain("status=5 only");
    expect(prompt).toContain("paid + not delivered 7+ din");
    expect(prompt).toContain("2 days");
    expect(prompt).not.toContain("3=Paid (bill chuka)");
  });

  it("prompt under/over allocation aur role bounds batata hai", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("Under-allocation");
    expect(prompt).toContain("On account/Advance");
    expect(prompt).toContain("Over-allocation API/RPC");
    expect(prompt).toContain("Admin+developer");
    expect(prompt).toContain("staff sirf naye payment ke saath allocations bana sakta hai");
    expect(prompt).toContain("AI ke paas koi allocation/reconcile/write tool nahi hai");
  });

  it("tool description/params payment_state batate hain, write tool nahi hai", () => {
    const recent = geminiTools.find((t) => t.name === "get_recent_jobs");
    const detail = geminiTools.find((t) => t.name === "get_job_details_by_id");
    const stats = geminiTools.find((t) => t.name === "get_job_statistics");

    expect(recent?.description).toContain("payment_state");
    expect(recent?.description).toContain("source_id=transaction_list.id");
    expect(recent?.description).toContain("not a searchable identifier");
    expect(recent?.parameters.properties.status.description).toContain("MANUAL workflow status");
    expect(detail?.description).toContain("payment_state");
    expect(detail?.description).toContain("canonical id");
    expect(detail?.parameters.properties.job_id.description).toContain("payment_state");
    expect(stats?.description).toContain("status in (2,3,5)");
    expect(geminiTools.some((t) => /allocat|reconcil|record_payment|write/i.test(t.name))).toBe(
      false
    );
  });

  it("job queries canonical id select karti hain aur allocations source_id se enrich hoti hain", async () => {
    fx.rows = [{ ...brandRow, status: 3, amount: 1000 }];
    fx.allocations = [
      { payment_id: 11, source_type: "job", source_id: 8, source_code: "28105", amount: 600 },
      // sale allocation same numeric id — source_type filter ise hataana chahiye.
      { payment_id: 12, source_type: "sale", source_id: 8, source_code: "SALE000001", amount: 999 },
    ];

    const out = await executeGeminiTool({ name: "get_recent_jobs", args: { limit: 5 } });

    expect(fx.tables).toContain("payment_allocations");
    expect(fx.selects).toContainEqual([
      "transaction_list",
      "id, job_id, brand_job_no, brand_id, client_name, item, fault, status, amount, date_created",
    ]);
    expect(fx.selects).toContainEqual([
      "payment_allocations",
      "payment_id, source_type, source_id, source_code, amount",
    ]);
    expect(fx.eqs).toContainEqual(["source_type", "job"]);
    expect(fx.ins).toContainEqual(["source_id", [8]]);
    // payment_state free-text search key nahi hai — kisi .or() clause me nahi.
    expect(fx.ors.some((clause) => clause.includes("payment_state"))).toBe(false);

    const job = (out.recent_jobs as Array<Record<string, unknown>>)[0];
    expect(job.id).toBe(8);
    expect(job.payment_allocated).toBe(600);
    expect(job.payment_state).toBe("partial");
    expect(job.status_label).toBe("Paid (manual)");
  });

  it("status=3 bina allocation ke legacy/manual; ₹0.01 tolerance paid; zyada advance", async () => {
    fx.rows = [{ ...brandRow, status: 3, amount: 1000 }];

    const legacy = await executeGeminiTool({
      name: "get_job_details_by_id",
      args: { job_id: "28105" },
    });
    expect((legacy.job_details as Record<string, unknown>).payment_state).toBe("unpaid");
    expect((legacy.job_details as Record<string, unknown>).status_label).toBe(
      "Paid (legacy/manual)"
    );

    fx.allocations = [{ source_type: "job", source_id: 8, amount: 1000.008 }];
    const withinTolerance = await executeGeminiTool({
      name: "get_job_details_by_id",
      args: { job_id: "28105" },
    });
    expect((withinTolerance.job_details as Record<string, unknown>).payment_state).toBe("paid");

    fx.allocations = [{ source_type: "job", source_id: 8, amount: 1200 }];
    const overpay = await executeGeminiTool({
      name: "get_job_details_by_id",
      args: { job_id: "28105" },
    });
    expect((overpay.job_details as Record<string, unknown>).payment_state).toBe("advance");
  });

  it("alerts me bhi pending job ka payment_state allocations se enriched hai", async () => {
    fx.rows = [
      {
        ...brandRow,
        status: 1,
        amount: 1000,
        date_created: new Date(Date.now() - 3 * 86400000).toISOString(),
      },
    ];
    fx.allocations = [{ source_type: "job", source_id: 8, amount: 1500 }];

    const out = await executeGeminiTool({ name: "get_business_alerts" });
    const pending = (out.alerts as Array<Record<string, unknown>>).find(
      (alert) => alert.type === "pending_jobs"
    ) as { items: Array<{ payment_state: string }> } | undefined;

    expect(pending?.items[0].payment_state).toBe("advance");
    expect(fx.ors.some((clause) => clause.includes("payment_state"))).toBe(false);
  });
});

// Supplier dues / unpriced PO rule (AGENTS.md golden rule: prompt drift mat karo).
describe("AI supplier due awareness", () => {
  it("prompt supplier due formula, unpriced PO aur correction route batata hai", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("Supplier dues (khata)");
    expect(prompt).toContain("non-cancelled purchase_orders.total_amount");
    expect(prompt).toContain("supplier_payments.amount");
    expect(prompt).toContain("freight_paid_by='supplier'");
    expect(prompt).toContain("Cancelled PO kabhi due me count nahi hota");
    expect(prompt).toContain("purchase price > 0");
    expect(prompt).toContain("unpriced");
    expect(prompt).toContain("Enter Invoice Price");
    expect(prompt).toContain("weighted-average cost_price");
    expect(prompt).toContain("supplier due me nahi (sirf info)");
    expect(prompt).toContain("/inventory/purchase-orders/{id}");
    expect(prompt).toContain("/suppliers/{id}/ledger");
    expect(prompt).toContain("/suppliers/{id}/ledger-print");
    expect(prompt).toContain("GST ya Non-GST");
    expect(prompt).toContain("product HSN");
    expect(prompt).toContain("Custom manual rate 0–100%");
  });
});

// Payment receipt surface (AGENTS.md golden rule: naya route = AI context + clamp).
describe("AI payment receipt awareness", () => {
  it("prompt receipt route, PAY-{id} convention aur access rules batata hai", () => {
    const prompt = buildSystemPrompt("staff");

    expect(prompt).toContain("/api/print-payment-receipt?paymentId=");
    expect(prompt).toContain("PAY-{id}");
    expect(prompt).toContain("remaining due");
    expect(prompt).toContain("/my-account/payments");
    expect(prompt).toContain("add-payment success toast");
  });
});

describe("AI staff advance awareness", () => {
  it("system prompt staff advance/loan/EMI workflow aur tables se aware hai", () => {
    const prompt = buildSystemPrompt("admin");
    expect(prompt).toContain("staff_advance_requests");
    expect(prompt).toContain("/my-advance");
    expect(prompt).toContain("EMI ka alag deduction NAHI");
    expect(prompt).toContain("staff_loan_payments");
    expect(prompt).toContain("Payment ID = advance_payments.id");
    expect(prompt).toContain("WhatsApp");
    expect(prompt).toContain("Convert Outstanding");
    expect(prompt).toContain("EMI salary se kaat kar pay karo");
    expect(prompt).toContain("EMI Due");
    expect(prompt).toContain("Sabko Remind karo");
    expect(prompt).toContain("Is Mahine ka Hisaab");
    expect(prompt).toContain("sirf EMI katti hai");
    expect(prompt).toContain("Month Pay");
    expect(prompt).toContain("Month navigation");
    expect(prompt).toContain("Reopen");
    expect(prompt).toContain("Recorded EMI edit/delete");
    expect(prompt).toContain("Prepayment / lump-sum");
    expect(prompt).toContain("reduce_tenure");
  });
});
