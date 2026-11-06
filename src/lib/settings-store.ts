/**
 * Client-side persistence for settings and signal history.
 *
 * MVP has no authentication, so state lives in localStorage behind a tiny
 * store interface. Swapping this for a hosted database later only requires a
 * new implementation of `loadSettings/saveSettings` and the history helpers.
 */
import { useCallback, useEffect, useState } from "react";
import type { AppSettings, Signal, StoredSignal } from "./types";
import { DEFAULT_ENGINE_SETTINGS } from "./types";

const SETTINGS_KEY = "cryptobise.settings.v2";
const HISTORY_KEY = "cryptobise.history.v1";

export const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_ENGINE_SETTINGS,
  dataSource: "binance-futures",
  scanIntervalSec: 60,
  scanBatchSize: 40,
  riskPerTradePct: 1,
  accountSize: 10000,
  watchlist: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "AVAXUSDT", "LINKUSDT", "DOGEUSDT"],
  theme: "dark",
  telegram: { enabled: false },
  monitorUrl: "",
  browserNotifications: false,
};

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

export function loadSettings(): AppSettings {
  if (!isBrowser()) return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      weights: { ...DEFAULT_SETTINGS.weights, ...(parsed.weights ?? {}) },
      // Only keep `enabled`; any legacy botToken/chatId stored in the browser is dropped.
      telegram: { enabled: Boolean(parsed.telegram?.enabled) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  if (!isBrowser()) return;
  window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent("cryptobise:settings"));
}

export function loadHistory(): StoredSignal[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as StoredSignal[]) : [];
  } catch {
    return [];
  }
}

export function saveHistory(items: StoredSignal[]): void {
  if (!isBrowser()) return;
  window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent("cryptobise:history"));
}

export function storeSignal(signal: Signal): StoredSignal | null {
  if (signal.direction === "WAIT" || !signal.levels) return null;
  const record: StoredSignal = {
    id: signal.id,
    symbol: signal.symbol,
    timeframe: signal.triggerTimeframe,
    direction: signal.direction,
    score: signal.score,
    levels: signal.levels,
    createdAt: signal.createdAt,
    outcome: "open",
    isDemoData: signal.isDemoData,
  };
  const existing = loadHistory();
  if (existing.some((s) => s.id === record.id)) return record;
  saveHistory([record, ...existing].slice(0, 300));
  return record;
}

/** React hook around the settings store, kept in sync across tabs and pages. */
export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setSettings(loadSettings());
    setHydrated(true);
    const sync = () => setSettings(loadSettings());
    window.addEventListener("cryptobise:settings", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("cryptobise:settings", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((patch: Partial<AppSettings>) => {
    const next = { ...loadSettings(), ...patch };
    saveSettings(next);
    setSettings(next);
  }, []);

  const reset = useCallback(() => {
    saveSettings(DEFAULT_SETTINGS);
    setSettings(DEFAULT_SETTINGS);
  }, []);

  return { settings, update, reset, hydrated };
}

export function useHistory() {
  const [history, setHistory] = useState<StoredSignal[]>([]);

  useEffect(() => {
    setHistory(loadHistory());
    const sync = () => setHistory(loadHistory());
    window.addEventListener("cryptobise:history", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("cryptobise:history", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setOutcome = useCallback((id: string, outcome: StoredSignal["outcome"]) => {
    const next = loadHistory().map((s) => (s.id === id ? { ...s, outcome } : s));
    saveHistory(next);
    setHistory(next);
  }, []);

  const remove = useCallback((id: string) => {
    const next = loadHistory().filter((s) => s.id !== id);
    saveHistory(next);
    setHistory(next);
  }, []);

  const clear = useCallback(() => {
    saveHistory([]);
    setHistory([]);
  }, []);

  const add = useCallback((signal: Signal) => {
    const rec = storeSignal(signal);
    setHistory(loadHistory());
    return rec;
  }, []);

  return { history, setOutcome, remove, clear, add };
}
