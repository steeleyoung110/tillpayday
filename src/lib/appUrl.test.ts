import { afterEach, describe, expect, it } from "vitest";
import { appUrl } from "./appUrl";

const saved = process.env.NEXT_PUBLIC_APP_URL;
afterEach(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
  else process.env.NEXT_PUBLIC_APP_URL = saved;
});

describe("appUrl", () => {
  it("prefers NEXT_PUBLIC_APP_URL and trims trailing slashes", () => {
    process.env.NEXT_PUBLIC_APP_URL = "https://lodgebook.example/";
    expect(appUrl("https://other.example")).toBe("https://lodgebook.example");
  });
  it("falls back to the request origin when unset or blank", () => {
    process.env.NEXT_PUBLIC_APP_URL = "  ";
    expect(appUrl("https://req.example")).toBe("https://req.example");
    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(appUrl("https://req.example/")).toBe("https://req.example");
  });
  it("has a localhost last resort", () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(appUrl()).toBe("http://localhost:3000");
  });
});
