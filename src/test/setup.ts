import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";
import "@/i18n";

// Coverage instrumentation makes the heaviest orchestration tests slower than
// the default 5s budget, especially on shared CI runners.
vi.setConfig({ testTimeout: 20_000 });

// jsdom does not implement matchMedia; the theme utilities and some Radix
// primitives expect it to exist.
if (typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// Radix Popper measures its content with ResizeObserver.
if (typeof window.ResizeObserver === "undefined") {
  class ResizeObserverMock implements ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  window.ResizeObserver = ResizeObserverMock;
}

// Pointer capture APIs used by Radix overlays are not implemented in jsdom.
if (typeof Element.prototype.hasPointerCapture !== "function") {
  Element.prototype.hasPointerCapture = () => false;
}

if (typeof Element.prototype.setPointerCapture !== "function") {
  Element.prototype.setPointerCapture = () => {};
}

if (typeof Element.prototype.releasePointerCapture !== "function") {
  Element.prototype.releasePointerCapture = () => {};
}

if (typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = () => {};
}
