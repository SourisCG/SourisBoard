import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTheme,
  getThemePreference,
  isThemePreference,
  resolveTheme,
  setThemePreference,
  useTheme,
} from "@/shared/lib/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

type ChangeListener = (event: MediaQueryListEvent) => void;

interface MatchMediaController {
  matchMedia: ReturnType<typeof vi.fn>;
  setMatches: (matches: boolean) => void;
}

function installMatchMedia(initialMatches: boolean): MatchMediaController {
  const state = { matches: initialMatches };
  const listeners = new Set<ChangeListener>();

  const matchMedia = vi.fn((query: string): MediaQueryList => {
    const mediaQueryList = {
      get matches() {
        return state.matches;
      },
      media: query,
      onchange: null,
      addListener: (listener: ChangeListener) => {
        listeners.add(listener);
      },
      removeListener: (listener: ChangeListener) => {
        listeners.delete(listener);
      },
      addEventListener: (_type: string, listener: ChangeListener) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: ChangeListener) => {
        listeners.delete(listener);
      },
      dispatchEvent: () => false,
    };

    return mediaQueryList as unknown as MediaQueryList;
  });

  vi.spyOn(window, "matchMedia").mockImplementation(matchMedia);

  return {
    matchMedia,
    setMatches(matches: boolean) {
      state.matches = matches;
      const event = { matches, media: DARK_QUERY } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
  };
}

function resetDocumentTheme(): void {
  delete document.documentElement.dataset.theme;
  document.documentElement.style.colorScheme = "";
}

beforeEach(() => {
  localStorage.clear();
  resetDocumentTheme();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetDocumentTheme();
});

describe("getThemePreference", () => {
  it("defaults to system without a stored preference", () => {
    expect(getThemePreference()).toBe("system");
  });

  it.each(["system", "light", "dark"] as const)(
    "reads the stored %s preference",
    (preference) => {
      localStorage.setItem("sourisboard.theme", preference);

      expect(getThemePreference()).toBe(preference);
    },
  );

  it("falls back to system for invalid stored values", () => {
    localStorage.setItem("sourisboard.theme", "neon");

    expect(getThemePreference()).toBe("system");
  });

  it("validates theme preference strings", () => {
    expect(isThemePreference("system")).toBe(true);
    expect(isThemePreference("light")).toBe(true);
    expect(isThemePreference("dark")).toBe(true);
    expect(isThemePreference("neon")).toBe(false);
  });
});

describe("applyTheme", () => {
  it("applies an explicit light theme even when the OS prefers dark", () => {
    installMatchMedia(true);

    expect(applyTheme("light")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
  });

  it("applies an explicit dark theme even when the OS prefers light", () => {
    installMatchMedia(false);

    expect(applyTheme("dark")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("resolves the system theme from matchMedia", () => {
    const media = installMatchMedia(true);

    expect(resolveTheme("system")).toBe("dark");
    expect(applyTheme("system")).toBe("dark");

    media.setMatches(false);

    expect(resolveTheme("system")).toBe("light");
    expect(applyTheme("system")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

describe("setThemePreference", () => {
  it("persists the preference and applies the resolved theme", () => {
    installMatchMedia(false);

    setThemePreference("dark");

    expect(localStorage.getItem("sourisboard.theme")).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("persists system and resolves it from the OS preference", () => {
    installMatchMedia(true);

    setThemePreference("system");

    expect(localStorage.getItem("sourisboard.theme")).toBe("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("useTheme", () => {
  it("initializes from storage and persists changes", () => {
    installMatchMedia(false);
    localStorage.setItem("sourisboard.theme", "dark");

    const { result } = renderHook(() => useTheme());

    expect(result.current.preference).toBe("dark");
    expect(result.current.resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      result.current.setPreference("light");
    });

    expect(result.current.preference).toBe("light");
    expect(result.current.resolved).toBe("light");
    expect(localStorage.getItem("sourisboard.theme")).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("reacts to OS theme changes while using the system preference", () => {
    const media = installMatchMedia(false);

    const { result } = renderHook(() => useTheme());

    expect(result.current.preference).toBe("system");
    expect(result.current.resolved).toBe("light");

    act(() => {
      media.setMatches(true);
    });

    expect(result.current.resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => {
      media.setMatches(false);
    });

    expect(result.current.resolved).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("synchronizes the theme across hook instances", () => {
    installMatchMedia(false);

    const first = renderHook(() => useTheme());
    const second = renderHook(() => useTheme());

    expect(second.result.current.preference).toBe("system");

    act(() => {
      first.result.current.setPreference("dark");
    });

    expect(first.result.current.resolved).toBe("dark");
    expect(second.result.current.preference).toBe("dark");
    expect(second.result.current.resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
