/**
 * Zero-dependency Local API + USB Serial Bridge Server for AquaMonitor ESP32.
 * Run: node server.js
 *
 * REST API Endpoints (CORS enabled):
 *   GET  /api/health            - Server & serial bridge status
 *   GET  /api/sensor            - Latest water sensor reading
 *   GET  /api/history           - Recent readings array
 *   POST /api/sensor            - Push a reading (JSON or plain number)
 *   GET  /api/stream            - Server-Sent Events (SSE) realtime stream
 *   GET  /api/ports             - List available Windows COM ports
 *   POST /api/serial/connect    - Open USB Serial port (e.g. { port: "COM5", baud: 115200 })
 *   POST /api/serial/disconnect - Close USB Serial port
 *   POST /api/config            - Update server-side calibration & thresholds
 *   POST /api/history/clear     - Clear stored history
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, execFile } = require("child_process");

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const MAX_HISTORY = 300;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

let calibration = {
  adcDry: 0,
  adcWet: 4095,
  thrLow: 15,
  thrMid: 50,
  thrHigh: 80
};

let lastReading = null;
let history = [];
const sseClients = new Set();

let serialState = {
  connected: false,
  connecting: false,
  port: null,
  baud: 115200,
  error: null,
  lastLine: null
};
let serialProc = null;
let serialStdoutBuf = "";

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function computePercent(adc) {
  const span = calibration.adcWet - calibration.adcDry;
  if (span <= 0) return 0;
  return clamp(Math.round(((adc - calibration.adcDry) / span) * 1000) / 10, 0, 100);
}

function classifyStatus(pct) {
  if (pct >= calibration.thrHigh) return "BAHAYA";
  if (pct >= calibration.thrMid) return "SEDANG";
  if (pct >= calibration.thrLow) return "RENDAH";
  return "KERING";
}

function parseSensorText(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  // 1. JSON payload
  if (trimmed.startsWith("{")) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") {
        const rawAdc =
          obj.nilai_air ?? obj.water_level ?? obj.water ?? obj.adc ?? obj.value ?? obj.raw;
        if (rawAdc !== undefined && !Number.isNaN(Number(rawAdc))) {
          const adc = clamp(Math.round(Number(rawAdc)), 0, 4095);
          const pct =
            obj.persen !== undefined && !Number.isNaN(Number(obj.persen))
              ? clamp(Math.round(Number(obj.persen) * 10) / 10, 0, 100)
              : computePercent(adc);
          const volt =
            obj.tegangan !== undefined && !Number.isNaN(Number(obj.tegangan))
              ? Math.round(Number(obj.tegangan) * 100) / 100
              : Math.round((adc / 4095) * 3.3 * 100) / 100;
          const status = obj.status ? String(obj.status) : classifyStatus(pct);
          return { adc, pct, volt, status };
        }
      }
    } catch (_) {
      // fall through
    }
  }

  // 2. Plain numeric string
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const adc = clamp(Math.round(Number(trimmed)), 0, 4095);
    const pct = computePercent(adc);
    return {
      adc,
      pct,
      volt: Math.round((adc / 4095) * 3.3 * 100) / 100,
      status: classifyStatus(pct)
    };
  }

  // 3. Arduino Serial text such as "Nilai Water Sensor: 1850" or "ADC: 1850 | ..."
  const labelMatch = trimmed.match(/(?:water\s*sensor|nilai\s*(?:air)?|adc)\s*[:=]\s*(\d+)/i);
  if (labelMatch) {
    const adc = clamp(Math.round(Number(labelMatch[1])), 0, 4095);
    const pct = computePercent(adc);
    return {
      adc,
      pct,
      volt: Math.round((adc / 4095) * 3.3 * 100) / 100,
      status: classifyStatus(pct)
    };
  }

  return null;
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1024 * 64) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function broadcastEvent(eventName, data) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

function recordReading(parsed, source, raw) {
  const entry = {
    ts: Date.now(),
    nilai_air: parsed.adc,
    adc: parsed.adc,
    persen: parsed.pct,
    pct: parsed.pct,
    tegangan: parsed.volt,
    volt: parsed.volt,
    status: parsed.status,
    source,
    raw: raw || JSON.stringify({ nilai_air: parsed.adc, persen: parsed.pct, tegangan: parsed.volt, status: parsed.status })
  };

  lastReading = entry;
  history.push(entry);
  if (history.length > MAX_HISTORY) {
    history.shift();
  }
  broadcastEvent("reading", entry);
  return entry;
}

function listSerialPorts() {
  return new Promise((resolve) => {
    const psCmd =
      "try { " +
      "$names = [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object; " +
      "$pnp = Get-PnpDevice -Class Ports -Status OK -ErrorAction SilentlyContinue; " +
      "$result = @($names | ForEach-Object { " +
      "$p = $_; " +
      "$match = $pnp | Where-Object { $_.FriendlyName -like ('*(' + $p + ')*') } | Select-Object -First 1; " +
      "[PSCustomObject]@{ port = $p; label = if ($match) { $match.FriendlyName } else { $p } } " +
      "}); " +
      "ConvertTo-Json -InputObject $result -Compress " +
      "} catch { '[]' }";

    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd],
      { timeout: 6000 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          resolve(Array.isArray(parsed) ? parsed : [parsed]);
        } catch (_) {
          resolve([]);
        }
      }
    );
  });
}

function disconnectSerial() {
  if (serialProc) {
    try {
      serialProc.kill();
    } catch (_) {
      // ignore
    }
    serialProc = null;
  }
  serialStdoutBuf = "";
  serialState = {
    connected: false,
    connecting: false,
    port: null,
    baud: serialState.baud || 115200,
    error: null,
    lastLine: serialState.lastLine
  };
  broadcastEvent("serial", serialState);
}

function connectSerial(portName, baudRate) {
  const safePort = String(portName || "").trim().toUpperCase();
  if (!/^COM\d+$/i.test(safePort)) {
    return { ok: false, error: "Nama port tidak valid (contoh: COM5)." };
  }
  const safeBaud = clamp(Number(baudRate) || 115200, 1200, 2000000);

  disconnectSerial();

  serialState = {
    connected: false,
    connecting: true,
    port: safePort,
    baud: safeBaud,
    error: null,
    lastLine: null
  };
  broadcastEvent("serial", serialState);

  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    `$sp = New-Object System.IO.Ports.SerialPort '${safePort}', ${safeBaud}, 'None', 8, 'One'`,
    "$sp.ReadTimeout = 500",
    "$sp.DtrEnable = $false",
    "$sp.RtsEnable = $false",
    "try {",
    "  $sp.Open()",
    `  [Console]::Out.WriteLine('__STATUS__:OPEN:${safePort}')`,
    "  [Console]::Out.Flush()",
    "  while ($true) {",
    "    try {",
    "      $line = $sp.ReadLine()",
    "      if ($null -ne $line) {",
    "        [Console]::Out.WriteLine($line.Trim())",
    "        [Console]::Out.Flush()",
    "      }",
    "    } catch [System.TimeoutException] {",
    "      # keep reading",
    "    }",
    "  }",
    "} catch {",
    "  $msg = $_.Exception.Message -replace '[\\r\\n]+', ' '",
    "  [Console]::Out.WriteLine('__ERROR__:' + $msg)",
    "  [Console]::Out.Flush()",
    "  exit 1",
    "} finally {",
    "  if ($sp -and $sp.IsOpen) { $sp.Close() }",
    "  if ($sp) { $sp.Dispose() }",
    "}"
  ].join("\n");

  const proc = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript],
    { stdio: ["ignore", "pipe", "pipe"] }
  );
  serialProc = proc;

  proc.stdout.on("data", (chunk) => {
    serialStdoutBuf += chunk.toString("utf8");
    const lines = serialStdoutBuf.split(/\r?\n/);
    serialStdoutBuf = lines.pop() || "";

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line.startsWith("__STATUS__:OPEN:")) {
        serialState.connected = true;
        serialState.connecting = false;
        serialState.error = null;
        broadcastEvent("serial", serialState);
        console.log(`[USB Serial] Terhubung ke ${safePort} @ ${safeBaud} baud`);
        continue;
      }

      if (line.startsWith("__ERROR__:")) {
        const msg = line.slice("__ERROR__:".length).trim();
        const friendly = /denied|access|in use|dipakai/i.test(msg)
          ? `Port ${safePort} sedang dipakai aplikasi lain (tutup Serial Monitor Arduino IDE dulu).`
          : `Gagal membuka ${safePort}: ${msg}`;
        serialState.connected = false;
        serialState.connecting = false;
        serialState.error = friendly;
        broadcastEvent("serial", serialState);
        console.error(`[USB Serial] ${friendly}`);
        continue;
      }

      serialState.lastLine = line;
      const parsed = parseSensorText(line);
      if (parsed) {
        recordReading(parsed, "USB-API", line);
      }
    }
  });

  proc.stderr.on("data", (chunk) => {
    const msg = chunk.toString("utf8").trim();
    if (msg && !serialState.error) {
      serialState.error = msg.slice(0, 200);
      broadcastEvent("serial", serialState);
    }
  });

  proc.on("exit", () => {
    if (serialProc === proc) {
      serialProc = null;
      const hadError = serialState.error;
      serialState.connected = false;
      serialState.connecting = false;
      if (!hadError) serialState.port = null;
      broadcastEvent("serial", serialState);
    }
  });

  return { ok: true, state: serialState };
}

async function handleApi(req, res, urlPath) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    res.end();
    return true;
  }

  if (urlPath === "/api/health" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      mode: "api",
      serial: serialState,
      calibration,
      historyCount: history.length,
      lastReading
    });
    return true;
  }

  if (urlPath === "/api/sensor" && req.method === "GET") {
    sendJson(res, 200, { ok: true, data: lastReading });
    return true;
  }

  if (urlPath === "/api/history" && req.method === "GET") {
    sendJson(res, 200, { ok: true, data: history });
    return true;
  }

  if (urlPath === "/api/history/clear" && req.method === "POST") {
    history = [];
    lastReading = null;
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (urlPath === "/api/sensor" && req.method === "POST") {
    try {
      const body = await readBody(req);
      const parsed = parseSensorText(body);
      if (!parsed) {
        sendJson(res, 400, {
          ok: false,
          error: "Format data tidak dikenali. Gunakan JSON {\"nilai_air\":1850} atau angka polos."
        });
        return true;
      }
      const entry = recordReading(parsed, "API", body.trim());
      sendJson(res, 200, { ok: true, data: entry });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  if (urlPath === "/api/config" && req.method === "POST") {
    try {
      const body = JSON.parse(await readBody(req));
      const adcDry = Number(body.adcDry ?? calibration.adcDry);
      const adcWet = Number(body.adcWet ?? calibration.adcWet);
      const thrLow = Number(body.thrLow ?? calibration.thrLow);
      const thrMid = Number(body.thrMid ?? calibration.thrMid);
      const thrHigh = Number(body.thrHigh ?? calibration.thrHigh);
      if (adcWet > adcDry && thrLow < thrMid && thrMid < thrHigh) {
        calibration = { adcDry, adcWet, thrLow, thrMid, thrHigh };
      }
      sendJson(res, 200, { ok: true, calibration });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  if (urlPath === "/api/ports" && req.method === "GET") {
    const ports = await listSerialPorts();
    sendJson(res, 200, { ok: true, ports, serial: serialState });
    return true;
  }

  if (urlPath === "/api/serial/connect" && req.method === "POST") {
    try {
      const body = JSON.parse((await readBody(req)) || "{}");
      if (body.adcDry !== undefined && body.adcWet !== undefined && Number(body.adcWet) > Number(body.adcDry)) {
        calibration.adcDry = Number(body.adcDry);
        calibration.adcWet = Number(body.adcWet);
      }
      if (body.thrLow !== undefined && body.thrMid !== undefined && body.thrHigh !== undefined) {
        calibration.thrLow = Number(body.thrLow);
        calibration.thrMid = Number(body.thrMid);
        calibration.thrHigh = Number(body.thrHigh);
      }
      const result = connectSerial(body.port, body.baud || 115200);
      sendJson(res, result.ok ? 200 : 400, result);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return true;
  }

  if (urlPath === "/api/serial/disconnect" && req.method === "POST") {
    disconnectSerial();
    sendJson(res, 200, { ok: true, serial: serialState });
    return true;
  }

  if (urlPath === "/api/stream" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*"
    });
    res.write(`event: serial\ndata: ${JSON.stringify(serialState)}\n\n`);
    if (lastReading) {
      res.write(`event: reading\ndata: ${JSON.stringify(lastReading)}\n\n`);
    }
    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch (_) {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 15000);
    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath.startsWith("/api/")) {
    const handled = await handleApi(req, res, urlPath);
    if (!handled) {
      sendJson(res, 404, { ok: false, error: "Endpoint API tidak ditemukan." });
    }
    return;
  }

  const requested = urlPath === "/" ? "/index.html" : urlPath;
  const safePath = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, "");
  const filePath = path.join(ROOT, safePath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

process.on("SIGINT", () => {
  disconnectSerial();
  process.exit(0);
});
process.on("SIGTERM", () => {
  disconnectSerial();
  process.exit(0);
});

server.listen(PORT, async () => {
  console.log(`AquaMonitor ESP32 API & Dashboard berjalan di http://localhost:${PORT}`);
  console.log(`REST API siap: GET/POST http://localhost:${PORT}/api/sensor | SSE: /api/stream`);
  const envPort = process.env.SERIAL_PORT;
  if (envPort) {
    connectSerial(envPort, process.env.SERIAL_BAUD || 115200);
  } else {
    const ports = await listSerialPorts();
    if (ports.length > 0) {
      console.log("Port USB terdeteksi:", ports.map((p) => p.label).join(", "));
      console.log("Pilih port di dashboard (tombol USB / Pengaturan) untuk mulai membaca tanpa WiFi.");
    }
  }
});
