import { describe, expect, it } from "vitest";
import { computePoTotal } from "./poPricingMath";

describe("computePoTotal", () => {
  it("sirf received qty ko price se multiply karta hai", () => {
    expect(
      computePoTotal([
        { itemId: 1, productId: 10, qtyReceived: 2, unitCost: 100 },
        { itemId: 2, productId: 11, qtyReceived: 0, unitCost: 500 },
        { itemId: 3, productId: 12, qtyReceived: 1.5, unitCost: 20.25 },
      ])
    ).toBe(230.38);
  });

  it("khali lines par 0", () => {
    expect(computePoTotal([])).toBe(0);
  });
});
