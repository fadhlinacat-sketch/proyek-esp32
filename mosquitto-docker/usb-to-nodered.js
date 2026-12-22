/**
 * USB Serial -> Node-RED Port 1880 Bridge (Tanpa WiFi, Tanpa Port 3000)
 *
 * Membaca data sensor air dari ESP32 via kabel USB (mis. COM5, 115200 baud)
 * lalu mengirim langsung ke API Node-RED:
 *   POST http://localhost:1880/api/sensor
 *
 * Fitur: Otomatis mencoba ulang setiap 2 detik jika port COM sedang
 *        terkunci oleh Serial Monitor Arduino IDE.
 */
const http = require("http");
const { spawn, execFile } = require("child_process");

const TARGET_HOST = "127.0.0.1";
const TARGET_PORT = 1880;
const TARGET_PATH = "/api/sensor";
const BAUD = Number(process.env.SERIAL_BAUD) || 115200;

let activeProc = null;
let stopping = false;

function detectPort() {
  if (process.env.SERIAL_PORT) return Promise.resolve(process.env.SERIAL_PORT);
  return new Promise((resolve) => {
    const cmd =
      "try { " +
      "$names = [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object; " +
      "$pnp = Get-PnpDevice -Class Ports -Status OK -ErrorAction SilentlyContinue; " +
      "$list = @($names | ForEach-Object { " +
      "$p=$_; $m=$pnp | Where-Object { $_.FriendlyName -like ('*('+$p+')*') } | Select-Object -First 1; " +
      "[PSCustomObject]@{ port=$p; label=if($m){$m.FriendlyName}else{$p} } " +
      "}); ConvertTo-Json -InputObject $list -Compress } catch { '[]' }";
    execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd], { timeout: 6000 }, (err, out) => {
      if (err || !out.trim()) return resolve(null);
      try {
        const parsed = JSON.parse(out.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const usb = arr.find((x) => /ch340|cp210|ftdi|usb|serial|esp/i.test(x.label || "") && x.port !== "COM1");
        if (usb) return resolve(usb.port);
        const nonCom1 = arr.find((x) => x.port && x.port !== "COM1");
        resolve(nonCom1 ? nonCom1.port : null);
      } catch (_) {
        resolve(null);
      }
    });
  });
}

function postToNodeRed(rawLine) {
  return new Promise((resolve) => {
    const body = rawLine.trim();
    const isJson = body.startsWith("{");
    const req = http.request(
      {
        host: TARGET_HOST,
        port: TARGET_PORT,
        path: TARGET_PATH,
        method: "POST",
        headers: {
          "Content-Type": isJson ? "application/json" : "text/plain",
          "Content-Length": Buffer.byteLength(body)
        },
        timeout: 3000
      },
      (res) => {
        let resp = "";
        res.on("data", (c) => (resp += c));
        res.on("end", () => resolve({ status: res.statusCode, body: resp }));
      }
    );
    req.on("error", (err) => resolve({ error: err.message }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ error: "timeout" });
    });
    req.write(body);
    req.end();
  });
}

async function startLoop() {
  if (stopping) return;

  const port = await detectPort();
  if (!port) {
    console.log("[MENUNGGU] Port USB ESP32 belum terdeteksi, mencoba lagi dalam 2 detik...");
    setTimeout(startLoop, 2000);
    return;
  }

  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    `$sp = New-Object System.IO.Ports.SerialPort '${port}', ${BAUD}, 'None', 8, 'One'`,
    "$sp.ReadTimeout = 500",
    "$sp.DtrEnable = $false",
    "$sp.RtsEnable = $false",
    "try {",
    "  $sp.Open()",
    `  [Console]::Out.WriteLine('__OPEN__:${port}')`,
    "  [Console]::Out.Flush()",
    "  while ($true) {",
    "    try {",
    "      $line = $sp.ReadLine()",
    "      if ($null -ne $line) {",
    "        [Console]::Out.WriteLine($line.Trim())",
    "        [Console]::Out.Flush()",
    "      }",
    "    } catch [System.TimeoutException] {}",
    "  }",
    "} catch {",
    "  $msg = $_.Exception.Message -replace '[\\r\\n]+', ' '",
    "  [Console]::Out.WriteLine('__ERR__:' + $msg)",
    "  [Console]::Out.Flush()",
    "  exit 1",
    "} finally {",
    "  if ($sp -and $sp.IsOpen) { $sp.Close() }",
    "  if ($sp) { $sp.Dispose() }",
    "}"
  ].join("\n");

  const proc = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript], {
    stdio: ["ignore", "pipe", "pipe"]
  });
  activeProc = proc;

  let buf = "";
  proc.stdout.on("data", async (chunk) => {
    buf += chunk.toString("utf8");
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;

      if (line.startsWith("__OPEN__:")) {
        console.log(`[TERHUBUNG] Membaca data sensor dari ${port} @ ${BAUD} baud -> Node-RED :${TARGET_PORT}`);
        continue;
      }

      if (line.startsWith("__ERR__:")) {
        const msg = line.slice("__ERR__:".length).trim();
        if (/denied|access|in use|dipakai/i.test(msg)) {
          console.log(`[MENUNGGU] ${port} sedang dipakai (tutup Serial Monitor Arduino IDE). Mencoba lagi dalam 2 detik...`);
        } else {
          console.log(`[RETRY] ${msg} — mencoba lagi dalam 2 detik...`);
        }
        continue;
      }

      const res = await postToNodeRed(line);
      if (res.error) {
        console.log(`[DATA] ${line} -> Node-RED GAGAL: ${res.error}`);
      } else {
        console.log(`[DATA] ${line} -> Node-RED (${res.status})`);
      }
    }
  });

  proc.on("exit", () => {
    activeProc = null;
    if (!stopping) {
      setTimeout(startLoop, 2000);
    }
  });
}

console.log("=====================================================");
console.log(`USB -> Node-RED Bridge (Port ${TARGET_PORT}) TANPA WIFI`);
console.log(`Endpoint   : http://localhost:${TARGET_PORT}${TARGET_PATH}`);
console.log(`Dashboard  : http://localhost:${TARGET_PORT}/dashboard/`);
console.log("=====================================================");

process.on("SIGINT", () => {
  stopping = true;
  if (activeProc) activeProc.kill();
  process.exit(0);
});

startLoop();
