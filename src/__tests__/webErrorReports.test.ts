import { afterEach, describe, expect, it, vi } from "vitest";

import { fileKind, reportAskFailure, setWebErrorReports, webErrorReportsAvailable, webErrorReportsOn } from "@/lib/webErrorReports";

afterEach(() => localStorage.clear());

describe("web error reports", () => {
  it("are on until turned off, and the choice is kept", () => {
    expect(webErrorReportsOn()).toBe(true);
    setWebErrorReports(false);
    expect(webErrorReportsOn()).toBe(false);
    setWebErrorReports(true);
    expect(webErrorReportsOn()).toBe(true);
  });

  it("send nothing from a build without a DSN (dev, tests, builds from source)", async () => {
    expect(webErrorReportsAvailable()).toBe(false);
    const load = vi.fn();
    vi.doMock("@sentry/browser", () => (load(), {}));
    reportAskFailure({ ref: "abcdefgh", message: "x", stage: null, seconds: 1, fileKinds: [], model: "m" });
    await new Promise((r) => setTimeout(r, 0));
    expect(load).not.toHaveBeenCalled();
    vi.doUnmock("@sentry/browser");
  });

  it("name a file only by its kind", () => {
    expect(fileKind("Be Thou My Vision.ODT")).toBe("odt");
    expect(fileKind("chart.pdf")).toBe("pdf");
    expect(fileKind("README")).toBe("file");
  });
});
