/**
 * Server-side Binance USD-M historical OI downloader.
 *
 * Keeping this request on the app server avoids browser CORS/network failures.
 * Only official Binance USD-M hosts are queried; missing data is never filled.
 */
export interface HistoricalOiPoint {
  time: number;
  openInterest: number;
  openInterestValue: number;
}

interface RawOiPoint {
  timestamp: number;
  sumOpenInterest: string;
  sumOpenInterestValue: string;
}

const BINANCE_HOSTS = [
  "https://fapi.binance.com",
  "https://fapi1.binance.com",
  "https://fapi2.binance.com",
  "https://fapi3.binance.com",
  "https://fapi4.binance.com",
] as const;

const MAX_RANGE_MS = 30 * 24 * 60 * 60_000;
const PAGE_SIZE = 500;
const MAX_PAGES = 24;

async function fetchOiPage(
  symbol: string,
  endTime: number,
  fetchImpl: typeof fetch,
): Promise<RawOiPoint[]> {
  const failures: string[] = [];
  for (const host of BINANCE_HOSTS) {
    const url = new URL("/futures/data/openInterestHist", host);
    url.search = new URLSearchParams({
      symbol,
      period: "5m",
      endTime: String(endTime),
      limit: String(PAGE_SIZE),
    }).toString();

    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      failures.push(`${host}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    if (!response.ok) {
      const failure = `${host}: HTTP ${response.status}`;
      if ([403, 418, 429].includes(response.status)) throw new Error(failure);
      failures.push(failure);
      if ([400, 401, 404].includes(response.status)) throw new Error(failure);
      continue;
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      failures.push(`${host}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (Array.isArray(payload)) return payload as RawOiPoint[];
    failures.push(`${host}: Binance OI endpoint returned a non-array response`);
  }
  throw new Error(`All Binance OI hosts failed: ${failures.join(" | ")}`);
}

export async function fetchHistoricalOi(
  symbol: string,
  from: number,
  to: number,
  fetchImpl: typeof fetch = fetch,
): Promise<HistoricalOiPoint[]> {
  if (!/^[A-Z0-9]{3,30}USDT$/.test(symbol)) throw new Error("Invalid USDT perpetual symbol");
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to) {
    throw new Error("Invalid OI date range");
  }
  if (to - from > MAX_RANGE_MS) throw new Error("OI history is limited to 30 days");
  if (to > Date.now() + 60_000) throw new Error("OI end time cannot be in the future");

  const byTime = new Map<number, HistoricalOiPoint>();
  // Binance OI history is most-recent-first. Walk backwards from endTime
  // using the oldest timestamp in each page; never skip older records.
  let cursorEnd = to;
  for (let page = 0; page < MAX_PAGES && cursorEnd >= from; page++) {
    const batch = await fetchOiPage(symbol, cursorEnd, fetchImpl);
    if (batch.length === 0) break;

    let oldestTime = Infinity;
    for (const row of batch) {
      const time = Number(row.timestamp);
      const openInterest = Number(row.sumOpenInterest);
      const openInterestValue = Number(row.sumOpenInterestValue);
      if (!Number.isFinite(time) || !Number.isFinite(openInterest) || !Number.isFinite(openInterestValue)) {
        throw new Error("Binance OI response contains invalid numeric fields");
      }
      oldestTime = Math.min(oldestTime, time);
      if (time >= from && time <= to) {
        byTime.set(time, { time, openInterest, openInterestValue });
      }
    }

    const next = oldestTime - 1;
    if (!Number.isFinite(oldestTime) || next >= cursorEnd) {
      throw new Error("Binance OI pagination did not move backwards");
    }
    cursorEnd = next;
    if (batch.length < PAGE_SIZE) break;
  }

  return [...byTime.values()].sort((a, b) => a.time - b.time);
}
