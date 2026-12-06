import { describe, expect, it } from "vitest";
import { plategaCallbackSchema } from "./billing.js";

const base = { id: "7f19c768-0000-0000-0000-000000000000", amount: 790, currency: "RUB", status: "CANCELED" };

describe("plategaCallbackSchema", () => {
  it("принимает отмену без выбранного способа оплаты (paymentMethod: null)", () => {
    expect(plategaCallbackSchema.parse({ ...base, paymentMethod: null }).status).toBe("CANCELED");
  });

  it("принимает способ оплаты строкой и числом", () => {
    expect(() => plategaCallbackSchema.parse({ ...base, paymentMethod: "SBPQR" })).not.toThrow();
    expect(() => plategaCallbackSchema.parse({ ...base, paymentMethod: 2 })).not.toThrow();
    expect(() => plategaCallbackSchema.parse(base)).not.toThrow();
  });
});
