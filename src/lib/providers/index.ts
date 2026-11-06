/**
 * Source registry and health labels. Third-party providers are interfaces only:
 * they stay DISABLED until credentials are configured server-side and their
 * endpoints are verified against the vendor's documentation for that plan.
 * Nothing here returns market values.
 */
export type ProviderStatus = "PUBLIC" | "DISABLED" | "NOT_CONNECTED" | "NOT_VERIFIED";

export interface ProviderInfo {
  id: string;
  name: string;
  role: string;
  status: ProviderStatus;
  detail: string;
}

export const PROVIDERS: ProviderInfo[] = [
  { id: "binance", name: "Binance USD-M", role: "Primary: universe, closed candles, taker-buy, mark/funding, OI", status: "PUBLIC", detail: "Public REST, no key. Browser-polled while the scanner is open." },
  { id: "okx", name: "OKX SWAP", role: "Independent venue cross-check", status: "PUBLIC", detail: "Public REST, no key. May be blocked by region/CORS — then UNCONFIRMED." },
  { id: "bybit", name: "Bybit linear", role: "Independent venue cross-check", status: "PUBLIC", detail: "Public REST, no key. May be blocked by region/CORS — then UNCONFIRMED." },
  { id: "coinglass", name: "CoinGlass", role: "Derivatives cross-check (OI, funding, liquidations)", status: "DISABLED", detail: "Needs a CoinGlass API plan and a server-side key. Not configured." },
  { id: "coinalyze", name: "Coinalyze", role: "Derivatives cross-check", status: "DISABLED", detail: "Needs a Coinalyze API key stored server-side. Not configured." },
  { id: "tradingview", name: "TradingView webhooks", role: "External alert ingestion", status: "NOT_CONNECTED", detail: "Needs a backend endpoint with shared-secret verification. Not built in this milestone." },
  { id: "bookmap", name: "Bookmap", role: "Order-book / heatmap", status: "NOT_VERIFIED", detail: "Integration not verified — no supported public API assumed." },
  { id: "tradinglite", name: "TradingLite", role: "Order-book / heatmap", status: "NOT_VERIFIED", detail: "Integration not verified — no supported public API assumed." },
  { id: "telegram", name: "Telegram alerts", role: "Push alerts", status: "NOT_CONNECTED", detail: "Needs a secure server-side sender and bot credentials. No token is ever stored in the browser." },
];

/** Contract a future server-side derivatives provider must satisfy. */
export interface DerivativesProviderAdapter {
  id: "coinglass" | "coinalyze";
  isConfigured(): boolean;
  /** Must return null (never a guess) when unavailable. */
  getOpenInterestChange(symbol: string, windowMin: number): Promise<{ value: number; observedAt: number } | null>;
  getFundingRate(symbol: string): Promise<{ value: number; observedAt: number } | null>;
}

/** Disabled placeholder: always reports not configured and returns null. */
export function createDisabledProvider(id: DerivativesProviderAdapter["id"]): DerivativesProviderAdapter {
  return {
    id,
    isConfigured: () => false,
    getOpenInterestChange: async () => null,
    getFundingRate: async () => null,
  };
}
