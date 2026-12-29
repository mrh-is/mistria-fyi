<script lang="ts">
  import { onDestroy, onMount } from "svelte";

  import { Icon } from "#lib/components/icon/index.js";
  import { Button } from "#lib/components/ui/button/index.js";

  import { closeScanner, startQrCamera } from "./qr.js";
  import type { ClosableScanner } from "./qr.js";

  let {
    onclose,
    onerror,
    onresult,
  }: {
    onclose: () => void;
    onerror: (message: string) => void;
    onresult: (data: string) => void;
  } = $props();

  let video = $state<HTMLVideoElement>();
  let overlay = $state<HTMLCanvasElement>();
  let closeButton = $state<HTMLButtonElement>();
  let scanner: ClosableScanner | undefined;
  let closed = false;

  const cameraMessage = (error?: unknown): string => {
    const denied =
      (error instanceof Error || error instanceof DOMException) &&
      error.name === /* @wc-ignore */ "NotAllowedError";
    return denied
      ? "The field guide doesn’t have permission to use your camera. You can allow it in your browser’s settings, or paste the link from your gaming computer below instead."
      : "Hmm, we couldn’t start your camera. If another app is using it, close that app and try again, or paste the link below instead.";
  };

  /** Opens the camera, or reports why it can't. */
  const openCamera = async (): Promise<ClosableScanner | undefined> => {
    if (!video || !overlay) {
      onerror(cameraMessage());
      return undefined;
    }
    try {
      return await startQrCamera(video, overlay, (data) => {
        closeScanner(scanner);
        scanner = undefined;
        onresult(data);
      });
    } catch (error) {
      onerror(cameraMessage(error));
      return undefined;
    }
  };

  const start = async (): Promise<void> => {
    const started = await openCamera();
    if (started && closed) {
      // The scanner closed while the camera permission prompt was open.
      closeScanner(started);
    } else if (started) {
      scanner = started;
      closeButton?.focus();
    }
  };

  onMount(() => {
    void start();
  });

  onDestroy(() => {
    closed = true;
    closeScanner(scanner);
    scanner = undefined;
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === /* @wc-ignore */ "Escape") onclose();
  }}
/>

<!-- Full-screen so the code can fill the scan region. -->
<div
  class="fixed inset-0 z-50 grid place-items-center bg-black"
  role="dialog"
  aria-modal="true"
  aria-label="Scan the code"
>
  <div class="relative">
    <video
      bind:this={video}
      class="block max-h-dvh max-w-full"
      aria-label="Camera feed for QR code scanning"
      autoplay
      muted
      playsinline
    ></video>
    <canvas
      bind:this={overlay}
      class="pointer-events-none absolute inset-0 size-full opacity-50"
      aria-hidden="true"
    ></canvas>
  </div>
  <Button
    bind:ref={closeButton}
    class="absolute top-[max(0.75rem,env(safe-area-inset-top))] right-3"
    size="icon"
    variant="secondary"
    onclick={onclose}
    aria-label="Close camera"
  >
    <Icon.UI type="dismiss" />
  </Button>
</div>
