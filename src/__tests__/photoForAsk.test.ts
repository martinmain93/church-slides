import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { photoForAsk } from "@/assistant/attachments";

// jsdom decodes no images and draws nothing, so stand in for the <img> and
// the canvas: the test checks the size photoForAsk asks for and that it
// encodes a JPEG, without relying on createImageBitmap (Safari 14 lacks it).
let natural = { w: 0, h: 0 };
let fail = false;
const drawn: { w: number; h: number }[] = [];

class FakeImage {
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_: string) {
    queueMicrotask(() => {
      if (fail) return this.onerror?.();
      this.naturalWidth = natural.w;
      this.naturalHeight = natural.h;
      this.onload?.();
    });
  }
}

beforeEach(() => {
  fail = false;
  drawn.length = 0;
  vi.stubGlobal("Image", FakeImage);
  vi.stubGlobal("createImageBitmap", undefined);
  URL.createObjectURL = vi.fn(() => "blob:photo");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return { drawImage: () => drawn.push({ w: this.width, h: this.height }) } as never;
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation((type?: string) => `data:${type};base64,AAAA`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const photo = () => new File([new Uint8Array([1, 2, 3])], "list.jpg", { type: "image/jpeg" });

describe("photoForAsk", () => {
  it("shrinks a big photo so its long side is the limit, as JPEG", async () => {
    natural = { w: 4032, h: 3024 };
    const url = await photoForAsk(photo());
    expect(url.startsWith("data:image/jpeg")).toBe(true);
    expect(drawn).toEqual([{ w: 1600, h: 1200 }]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("keeps a small photo at its own size", async () => {
    natural = { w: 800, h: 1200 };
    await photoForAsk(photo());
    expect(drawn).toEqual([{ w: 800, h: 1200 }]);
  });

  it("rejects an unreadable photo and still frees its URL", async () => {
    fail = true;
    await expect(photoForAsk(photo())).rejects.toThrow();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });
});
