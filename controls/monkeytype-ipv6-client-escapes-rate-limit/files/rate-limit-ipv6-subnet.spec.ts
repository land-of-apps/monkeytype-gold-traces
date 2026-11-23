import { describe, it, expect, beforeAll, vi } from "vitest";
import request from "supertest";
import app from "../../../src/app";
import { redisSetup } from "../redis";

// The suite runs with MODE=dev, which multiplies every limit by 100 (6000/min for
// userCheckName). The probe lowers that one limit to 10/min so a window can be filled
// in ten requests; the key generator under review is untouched.
vi.mock("@monkeytype/contracts/rate-limit/index", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@monkeytype/contracts/rate-limit/index")
  >();
  return {
    ...original,
    limits: {
      ...original.limits,
      userCheckName: { window: "minute", max: 0.1 },
    },
  };
});

const LIMIT = 10;
const NAME = "ratelimitprobe";

async function checkName(ip: string): Promise<number> {
  const res = await request(app)
    .get(`/users/checkName/${NAME}`)
    .set("cf-connecting-ip", ip);
  return res.status;
}

async function exhaust(ip: string): Promise<number[]> {
  const codes: number[] = [];
  for (let i = 0; i < LIMIT + 1; i++) codes.push(await checkName(ip));
  return codes;
}

describe("rate limit key for IPv6 clients (GET /users/checkName)", () => {
  beforeAll(async () => {
    await redisSetup();
  });

  it("stops the request after the limit from one address", async () => {
    const codes = await exhaust("2001:db8:a::1");
    expect(codes.slice(0, LIMIT).every((c) => c === 200)).toBe(true);
    expect(codes[LIMIT]).toBe(429);
  });

  it("keeps refusing a second address in the same /64 after the first is exhausted", async () => {
    await exhaust("2001:db8:b::1");
    expect(await checkName("2001:db8:b::2")).toBe(429);
  });

  it("still serves an address in a different /56", async () => {
    await exhaust("2001:db8:c::1");
    expect(await checkName("2001:db8:1c00::1")).toBe(200);
  });
});
