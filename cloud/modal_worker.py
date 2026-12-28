"""Scheduled, read-only Binance USD-M confirmed scanner on Modal.

Deploy from the repository root:
    python -m modal deploy cloud/modal_worker.py

The scheduled worker scans 40 rotating symbols per minute. At ~520 symbols this
is roughly a 13-minute full-universe rotation. Results are kept in a Modal Dict
and exposed through /health and /signals for the existing Monitor page.
"""
from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path
from typing import Any

import modal

APP_NAME = "market-rhythm-scout"
STATE_NAME = "market-rhythm-scout-state"
PROJECT_DIR = Path("/root/project")
RUNTIME_DIR = PROJECT_DIR / "cloud" / "runtime"
NODE_RUNNER = PROJECT_DIR / "cloud" / "modal_scan.ts"
BATCH_SIZE = 40
HEALTH_STALE_MS = 3 * 60 * 1000
MAX_SIGNALS = 200

# Local files must be copied into the image before subsequent build commands.
# Without copy=True Modal mounts them at container startup, which is incompatible
# with running npm install as a later image build step.
image = (
    modal.Image.from_registry("node:22-bookworm-slim", add_python="3.12")
    .pip_install("fastapi")
    .add_local_dir("src", remote_path="/root/project/src", copy=True)
    .add_local_dir("cloud", remote_path="/root/project/cloud", copy=True)
    .add_local_file("tsconfig.json", remote_path="/root/project/tsconfig.json", copy=True)
    .add_local_file("package.json", remote_path="/root/project/package.json", copy=True)
    .run_commands(
        "npm install --prefix /root/project/cloud/runtime --no-audit --no-fund",
        "ln -s /root/project/cloud/runtime/node_modules /root/project/node_modules",
    )
)

app = modal.App(APP_NAME)
state = modal.Dict.from_name(STATE_NAME, create_if_missing=True)


def _health_payload() -> dict[str, Any]:
    now = int(time.time() * 1000)
    health = state.get("health", {})
    last_success = health.get("lastSuccessAt")
    fresh = bool(last_success and now - last_success <= HEALTH_STALE_MS)
    venue_errors = health.get("venueErrors") or {}
    degraded_evidence = any(venue_errors.values())
    status = "ok" if fresh and not health.get("lastError") and not degraded_evidence else "degraded"
    if not last_success:
        status = "starting"
    return {
        "status": status,
        "connected": fresh,
        "startedAt": health.get("startedAt", now),
        "lastEventAt": health.get("lastEventAt"),
        "lastSignalAt": health.get("lastSignalAt"),
        "reconnects": 0,
        "symbols": health.get("symbols", []),
        "timeframes": ["5m", "15m", "1h", "4h"],
        "telegramConfigured": False,
        "cooldownMinutes": 0,
        "version": "modal-confirmed-v1",
    }


@app.function(
    image=image,
    schedule=modal.Cron("* * * * *"),
    timeout=240,
    max_containers=1,
    cpu=2,
    memory=2048,
)
def scheduled_scan() -> dict[str, Any]:
    now = int(time.time() * 1000)
    previous = state.get("health", {})
    cursor = int(state.get("cursor", 0))
    try:
        completed = subprocess.run(
            [
                "node",
                str(RUNTIME_DIR / "node_modules" / "tsx" / "dist" / "cli.mjs"),
                str(NODE_RUNNER),
                json.dumps({"cursor": cursor, "batchSize": BATCH_SIZE}),
            ],
            cwd=str(PROJECT_DIR),
            capture_output=True,
            text=True,
            timeout=210,
            check=False,
        )
        if completed.returncode != 0:
            raise RuntimeError((completed.stderr or completed.stdout or "Node scanner failed")[-4000:])
        result = json.loads(completed.stdout)
        state["cursor"] = result["nextCursor"]

        old_signals = state.get("signals", [])
        by_id = {item["id"]: item for item in old_signals}
        for signal in result["signals"]:
            by_id[signal["id"]] = signal
        signals = sorted(by_id.values(), key=lambda item: item["createdAt"], reverse=True)[:MAX_SIGNALS]
        state["signals"] = signals

        last_signal_at = max(
            (item["createdAt"] for item in signals),
            default=previous.get("lastSignalAt"),
        )
        health = {
            "startedAt": previous.get("startedAt", now),
            "lastEventAt": result["finishedAt"],
            "lastSuccessAt": result["finishedAt"],
            "lastSignalAt": last_signal_at,
            "symbols": result["scannedSymbols"],
            "universeCount": result["universeCount"],
            "lastError": None,
            "venueErrors": result["venueErrors"],
            "lastBatchDurationMs": result["finishedAt"] - result["startedAt"],
        }
        state["health"] = health
        summary = {
            "status": "ok",
            "scanned": len(result["scannedSymbols"]),
            "universe": result["universeCount"],
            "confirmed": len(result["signals"]),
            "cursor": result["nextCursor"],
            "durationMs": health["lastBatchDurationMs"],
        }
        print(json.dumps(summary))
        return summary
    except Exception as exc:
        state["health"] = {
            **previous,
            "startedAt": previous.get("startedAt", now),
            "lastEventAt": now,
            "lastError": str(exc)[:4000],
        }
        print(f"scheduled scan failed: {exc}")
        raise


@app.function(image=image)
@modal.asgi_app()
def monitor_api():
    from fastapi import FastAPI

    web = FastAPI(title="Market Rhythm Scout Monitor", docs_url=None, redoc_url=None)

    @web.get("/health")
    def health():
        return _health_payload()

    @web.get("/signals")
    def signals():
        return {"signals": state.get("signals", [])}

    return web
