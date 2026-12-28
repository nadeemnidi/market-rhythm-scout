import { createFileRoute } from "@tanstack/react-router";
import { fetchHistoricalOi } from "@/lib/market/binance-oi-server";

export const Route = createFileRoute("/api/historical-oi")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const symbol = (url.searchParams.get("symbol") ?? "").toUpperCase();
        const from = Number(url.searchParams.get("from"));
        const to = Number(url.searchParams.get("to"));

        try {
          const rows = await fetchHistoricalOi(symbol, from, to);
          return Response.json(
            { rows, count: rows.length, source: "binance-usdm-server" },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          const status = /Invalid|limited to 30 days|future/.test(message) ? 400 : 502;
          return Response.json(
            { error: message },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
