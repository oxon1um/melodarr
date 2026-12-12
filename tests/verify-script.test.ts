import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const readVerifyScript = () =>
  readFile(new URL("../scripts/verify.sh", import.meta.url), "utf8");

describe("verify script database gate", () => {
  it("deploys migrations instead of pushing the schema", async () => {
    const script = await readVerifyScript();

    expect(script).toContain("npm run prisma:migrate");
    expect(script).not.toContain("npm run prisma:push");
    expect(script).not.toContain("prisma db push");
  });

  it("fails the gate when schema and migrations have drifted", async () => {
    const script = await readVerifyScript();

    expect(script).toContain("npm run prisma:migrate");
    expect(script).not.toContain("prisma db push");
  });

  it("requires an explicit opt-in before touching an external database", async () => {
    const script = await readVerifyScript();

    expect(script).toContain('"${VERIFY_ALLOW_EXTERNAL_DB:-}" != "1"');
    expect(script.indexOf("VERIFY_ALLOW_EXTERNAL_DB")).toBeLessThan(
      script.indexOf("npm run prisma:migrate")
    );
  });

  it("asserts the opted-in database target is a test host", async () => {
      const script = await readVerifyScript();

      expect(script).toContain('assert_test_database_url "$DATABASE_URL"');
      expect(script).toContain('127.0.0.1|localhost|::1|0.0.0.0');
      expect(script).toContain('VERIFY_ALLOW_EXTERNAL_DB=1');
      expect(script).toContain('Refusing to verify against non-test database host');
    });
});
