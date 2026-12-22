/**
 * Lightweight zero-dependency MQTT 3.1.1 client over WebSockets.
 * Works directly with Eclipse Mosquitto 2 (protocol websockets, port 9001).
 */
(function (global) {
  "use strict";

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const CONNACK_MESSAGES = {
    1: "Protokol MQTT tidak didukung broker.",
    2: "Client ID ditolak broker.",
    3: "Broker MQTT tidak tersedia.",
    4: "Username atau password MQTT salah.",
    5: "Koneksi tidak diizinkan (cek allow_anonymous / auth)."
  };

  function encodeRemainingLength(length) {
    const out = [];
    let x = length;
    do {
      let byte = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) byte |= 0x80;
      out.push(byte);
    } while (x > 0);
    return out;
  }

  function encodeString(str) {
    const bytes = encoder.encode(str);
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  }

  function buildPacket(fixedHeader, parts) {
    const bodyLen = parts.reduce((acc, p) => acc + p.length, 0);
    const remLen = encodeRemainingLength(bodyLen);
    const packet = new Uint8Array(1 + remLen.length + bodyLen);
    packet[0] = fixedHeader;
    packet.set(remLen, 1);
    let offset = 1 + remLen.length;
    for (const part of parts) {
      packet.set(part, offset);
      offset += part.length;
    }
    return packet;
  }

  class MiniMqttWsClient {
    constructor(options) {
      this.url = options.url;
      this.clientId = options.clientId || "AquaMonitor-" + Math.random().toString(16).slice(2, 10);
      this.username = options.username || "";
      this.password = options.password || "";
      this.keepAlive = options.keepAlive || 30;
      this.onConnect = options.onConnect || (() => {});
      this.onMessage = options.onMessage || (() => {});
      this.onError = options.onError || (() => {});
      this.onClose = options.onClose || (() => {});

      this.ws = null;
      this.buffer = new Uint8Array(0);
      this.pingTimer = null;
      this.packetId = 1;
      this.manualClose = false;
      this.connected = false;
    }

    connect() {
      this.manualClose = false;
      this.buffer = new Uint8Array(0);

      try {
        this.ws = new WebSocket(this.url, "mqtt");
      } catch (err) {
        this.onError(new Error("URL WebSocket tidak valid: " + err.message));
        return;
      }

      this.ws.binaryType = "arraybuffer";

      this.ws.addEventListener("open", () => {
        this._sendConnect();
      });

      this.ws.addEventListener("message", (event) => {
        if (event.data instanceof ArrayBuffer) {
          this._appendBuffer(new Uint8Array(event.data));
          this._parseBuffer();
        }
      });

      this.ws.addEventListener("error", () => {
        this.onError(new Error("Gagal terhubung ke " + this.url));
      });

      this.ws.addEventListener("close", (event) => {
        this._stopPing();
        const wasConnected = this.connected;
        this.connected = false;
        this.onClose({ manual: this.manualClose, wasConnected, code: event.code });
      });
    }

    subscribe(topic) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const id = this._nextPacketId();
      const packet = buildPacket(0x82, [
        new Uint8Array([(id >> 8) & 0xff, id & 0xff]),
        encodeString(topic),
        new Uint8Array([0x00]) // QoS 0
      ]);
      this.ws.send(packet);
    }

    disconnect() {
      this.manualClose = true;
      this._stopPing();
      if (this.ws) {
        try {
          if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(new Uint8Array([0xe0, 0x00]));
          }
          this.ws.close(1000, "Client disconnect");
        } catch (_) {
          // ignore close errors
        }
        this.ws = null;
      }
      this.connected = false;
    }

    _nextPacketId() {
      const id = this.packetId;
      this.packetId = (this.packetId % 65535) + 1;
      return id;
    }

    _sendConnect() {
      let flags = 0x02; // Clean session
      const payload = [encodeString(this.clientId)];

      if (this.username) {
        flags |= 0x80;
        payload.push(encodeString(this.username));
        if (this.password) {
          flags |= 0x40;
          payload.push(encodeString(this.password));
        }
      }

      const variableHeader = new Uint8Array([
        0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
        0x04,                                // Protocol level 3.1.1
        flags,
        (this.keepAlive >> 8) & 0xff,
        this.keepAlive & 0xff
      ]);

      const packet = buildPacket(0x10, [variableHeader, ...payload]);
      this.ws.send(packet);
    }

    _startPing() {
      this._stopPing();
      this.pingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(new Uint8Array([0xc0, 0x00]));
        }
      }, Math.max(10, this.keepAlive - 10) * 1000);
    }

    _stopPing() {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    }

    _appendBuffer(chunk) {
      const merged = new Uint8Array(this.buffer.length + chunk.length);
      merged.set(this.buffer, 0);
      merged.set(chunk, this.buffer.length);
      this.buffer = merged;
    }

    _parseBuffer() {
      while (this.buffer.length >= 2) {
        const header = this.buffer[0];
        let multiplier = 1;
        let remLen = 0;
        let idx = 1;
        let encodedByte;

        do {
          if (idx >= this.buffer.length) return; // Wait for more bytes
          encodedByte = this.buffer[idx++];
          remLen += (encodedByte & 0x7f) * multiplier;
          multiplier *= 128;
          if (multiplier > 128 * 128 * 128) {
            this.onError(new Error("Packet MQTT rusak (remaining length terlalu besar)."));
            this.disconnect();
            return;
          }
        } while ((encodedByte & 0x80) !== 0);

        const totalLen = idx + remLen;
        if (this.buffer.length < totalLen) return; // Wait for full packet

        const body = this.buffer.subarray(idx, totalLen);
        this.buffer = this.buffer.subarray(totalLen);

        const packetType = header >> 4;
        if (packetType === 2) {
          // CONNACK
          const returnCode = body[1];
          if (returnCode === 0) {
            this.connected = true;
            this._startPing();
            this.onConnect();
          } else {
            this.onError(new Error(CONNACK_MESSAGES[returnCode] || "CONNACK error: " + returnCode));
            this.disconnect();
          }
        } else if (packetType === 3) {
          // PUBLISH
          this._handlePublish(header, body);
        }
        // SUBACK (9) & PINGRESP (13) require no extra action
      }
    }

    _handlePublish(header, body) {
      if (body.length < 2) return;
      const qos = (header >> 1) & 0x03;
      const topicLen = (body[0] << 8) | body[1];
      let offset = 2 + topicLen;
      if (offset > body.length) return;

      const topic = decoder.decode(body.subarray(2, offset));

      if (qos > 0) {
        if (offset + 2 > body.length) return;
        const idHi = body[offset];
        const idLo = body[offset + 1];
        offset += 2;
        if (qos === 1 && this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(new Uint8Array([0x40, 0x02, idHi, idLo])); // PUBACK
        }
      }

      const payload = decoder.decode(body.subarray(offset));
      this.onMessage(topic, payload);
    }
  }

  global.MiniMqttWsClient = MiniMqttWsClient;
})(window);
