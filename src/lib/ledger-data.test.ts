import { describe, expect, it, vi } from "vitest";
import { fetchLedgerData } from "./ledger-data";

function makeLedgerSupabase() {
  return {
    from: vi.fn((table: string) => {
      let isWalkin = false;
      let isClientSale = false;
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.gte = () => chain;
      chain.lte = () => chain;
      chain.range = () => chain;
      chain.or = () => {
        isWalkin = true;
        return chain;
      };
      chain.not = () => {
        isClientSale = true;
        return chain;
      };
      chain.neq = () => chain;
      chain.then = (resolve: (val: { data: unknown[]; error: null }) => unknown) => {
        let data: unknown[] = [];
        if (table === "product_list") {
          data = [{ id: 10, name: "Renamed Live Product", price: 100 }];
        } else if (table === "client_list") {
          data = [{ id: 5, firstname: "Ravi", middlename: "", lastname: "Verma" }];
        } else if (table === "direct_sales") {
          if (isWalkin) {
            data = [
              {
                id: 101,
                sale_code: "WS-1",
                total_amount: 200,
                date_created: "2026-12-01T10:00:00Z",
                client_id: null,
              },
            ];
          } else if (isClientSale) {
            data = [
              {
                id: 102,
                sale_code: "CS-1",
                total_amount: 300,
                date_created: "2026-12-01T11:00:00Z",
                client_id: 5,
              },
            ];
          }
        } else if (table === "direct_sale_items") {
          data = [
            {
              sale_id: 101,
              product_id: 10,
              product_name: "Snapshot Walkin Part",
              qty: 1,
              price: 200,
            },
            {
              sale_id: 102,
              product_id: 10,
              product_name: "Snapshot Client Part",
              qty: 1,
              price: 300,
            },
          ];
        }
        return Promise.resolve({ data, error: null }).then(resolve);
      };
      return chain;
    }),
  };
}

describe("fetchLedgerData direct-sale snapshot names", () => {
  it("uses snapshot product_name for walkinSales and clientSales when master is renamed", async () => {
    const payload = await fetchLedgerData(makeLedgerSupabase(), {
      from: "2026-12-01",
      to: "2026-12-05",
    });

    expect(payload.walkinSales).toHaveLength(1);
    expect(payload.walkinSales[0].product_name).toBe("Snapshot Walkin Part");

    expect(payload.clientSales).toHaveLength(1);
    expect(payload.clientSales[0].product_name).toBe("Snapshot Client Part");
  });
});
