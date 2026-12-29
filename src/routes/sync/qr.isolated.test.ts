import { encodeQR } from "qr";
import type { QRCamera as Camera, QRCanvas, frameLoop } from "qr/dom.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  QR_OPTIONS,
  closeScanner,
  generateFollowQr,
  qrDisplayPixels,
  startQrCamera,
} from "./qr.js";

const svgToPng = vi.hoisted(() =>
  vi.fn<() => Promise<string>>(() => Promise.resolve("data:image/png;base64,QUJD")),
);
const { camera, createCanvas } = vi.hoisted(() => {
  const clear = vi.fn<() => void>();
  // Not a class, so the file has only one, & not an arrow function, so `new` can call it.
  const canvas = function canvas() {
    return { clear };
  };
  return {
    camera: {
      cancel: vi.fn<() => void>(),
      clear,
      frame: undefined as Parameters<typeof frameLoop>[0] | undefined,
      readFrame: vi.fn<() => Promise<string | undefined>>(),
      stop: vi.fn<() => void>(),
    },
    createCanvas: canvas,
  };
});

vi.mock(import("qr/dom.js"), () => {
  class QRCamera {
    readFrame = camera.readFrame;
    stop = camera.stop;
  }
  return {
    QRCamera: QRCamera as unknown as typeof Camera,
    QRCanvas: createCanvas as unknown as typeof QRCanvas,
    frameLoop: (frame) => {
      camera.frame = frame;
      return camera.cancel;
    },
    svgToPng,
  };
});

const tearDown = () => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
};

describe(generateFollowQr, () => {
  afterEach(tearDown);

  it("renders the PNG at twice the display size", async () => {
    const payload = "x".repeat(400);
    const modules = encodeQR(payload, "raw", QR_OPTIONS).length;
    const displayPixels = qrDisplayPixels(modules);

    await expect(generateFollowQr(payload)).resolves.toStrictEqual({
      dataUrl: "data:image/png;base64,QUJD",
      displayPixels,
    });
    expect(svgToPng).toHaveBeenCalledWith(
      encodeQR(payload, "svg", QR_OPTIONS),
      displayPixels * 2,
      displayPixels * 2,
    );
  });
});

describe(closeScanner, () => {
  afterEach(tearDown);

  it("stops and destroys an active scanner", () => {
    const scanner = { destroy: vi.fn<() => void>(), stop: vi.fn<() => void>() };

    closeScanner(scanner);

    expect(scanner.stop).toHaveBeenCalledTimes(1);
    expect(scanner.destroy).toHaveBeenCalledTimes(1);
  });

  it("accepts an already cleared scanner", () => {
    expect(() => {
      closeScanner(undefined);
    }).not.toThrow();
  });
});

const stubMediaDevices = () => {
  const getUserMedia = vi.fn<() => Promise<object>>().mockResolvedValue({});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "green" }));
  return getUserMedia;
};

const startFollowLinkCamera = async () => {
  const getUserMedia = stubMediaDevices();
  const video = { srcObject: {} } as HTMLVideoElement;
  const overlay = {} as HTMLCanvasElement;
  const onResult = vi.fn<() => void>();
  camera.readFrame.mockResolvedValue("https://mistria.fyi/en/sync#follow-link");

  const scanner = await startQrCamera(video, overlay, onResult);

  expect(getUserMedia).toHaveBeenCalledWith({
    video: { facingMode: "environment", height: { ideal: 1080 }, width: { ideal: 1920 } },
  });
  expect(camera.frame).toBeTypeOf("function");

  return { onResult, scanner, video };
};

const scanFollowLinkOnce = async (onResult: ReturnType<typeof vi.fn<() => void>>) => {
  camera.frame?.(0);
  await vi.waitFor(() => {
    expect(onResult).toHaveBeenCalledTimes(1);
  });
  camera.frame?.(0);

  expect(onResult).toHaveBeenCalledWith("https://mistria.fyi/en/sync#follow-link");
  expect(camera.readFrame).toHaveBeenCalledExactlyOnceWith(expect.anything(), true);
};

describe("follow-link QR codes", () => {
  afterEach(tearDown);

  it("keeps QR modules on whole pixels at a readable size", () => {
    expect(qrDisplayPixels(25)).toBe(200);
    expect(qrDisplayPixels(101)).toBe(505);
  });
});

describe("follow-link camera scanning", () => {
  afterEach(tearDown);

  it("scans a follow link once and releases the camera", async () => {
    const { onResult, scanner, video } = await startFollowLinkCamera();
    await scanFollowLinkOnce(onResult);

    scanner.stop();
    scanner.destroy();

    expect(camera.cancel).toHaveBeenCalledTimes(1);
    expect(camera.stop).toHaveBeenCalledTimes(1);
    expect(camera.clear).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
  });
});
