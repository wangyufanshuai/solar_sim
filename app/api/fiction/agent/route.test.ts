import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const originalKey = process.env.DEEPSEEK_API_KEY;

afterEach(() => {
  vi.restoreAllMocks();
  if (originalKey === undefined) delete process.env.DEEPSEEK_API_KEY;
  else process.env.DEEPSEEK_API_KEY = originalKey;
});

describe("fiction agent DeepSeek route", () => {
  it("returns a clear error before any network request when the key is missing", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    const response = await POST(new Request("http://localhost/api/fiction/agent", { method: "POST", body: "{}" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "deepseek-api-key-missing" });
  });
});