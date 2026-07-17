#!/usr/bin/env python3
"""Edge TTS HTTP 代理 — 浏览器无法直连 Bing WebSocket，由本服务代为合成。

注意: edge_tts.Communicate 会把传入字符串当纯文本（内部再包 SSML），
      切勿传入完整 SSML  markup，否则会把 http:// 等标签内容念出来。

用法:
  python3 tts-proxy.py
  POST /tts  JSON {text, voice?, rate?, pitch?, volume?} → audio/mpeg
  GET  /health
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn

try:
    import edge_tts
except ImportError:
    print("请先安装: pip install edge-tts", file=sys.stderr)
    sys.exit(1)

PORT = int(os.environ.get("TTS_PROXY_PORT", "8896"))
DEFAULT_VOICE = os.environ.get("EDGE_TTS_VOICE", "zh-CN-XiaoyiNeural")  # 晓伊 · 青年女声
DEFAULT_RATE = os.environ.get("EDGE_TTS_RATE", "+12%")
DEFAULT_PITCH = os.environ.get("EDGE_TTS_PITCH", "+14Hz")


def _clean_text(text: str) -> str:
    """去掉 URL / 路径片段，避免 TTS 念出 http 或 dot cursor。"""
    t = text.strip()
    t = re.sub(r"https?://\S+", "", t)
    t = re.sub(r"\bdot\s+cursor\b", "Cursor 配置", t, flags=re.I)
    t = re.sub(r"\s{2,}", " ", t)
    return t.strip()


async def _synthesize(
    text: str,
    voice: str,
    rate: str = "+0%",
    pitch: str = "+0Hz",
    volume: str = "+0%",
) -> bytes:
    text = _clean_text(text)
    if not text:
        raise ValueError("text is empty after cleanup")
    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, volume=volume)
    fd, path = tempfile.mkstemp(suffix=".mp3")
    os.close(fd)
    try:
        await comm.save(path)
        with open(path, "rb") as f:
            return f.read()
    finally:
        os.unlink(path)


class TTSHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print(f"[tts-proxy] {fmt % args}")

    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    {"ok": True, "engine": "edge-tts", "voice": DEFAULT_VOICE, "rate": DEFAULT_RATE, "pitch": DEFAULT_PITCH},
                    ensure_ascii=False,
                ).encode()
            )
            return
        self.send_error(404)

    def do_POST(self) -> None:
        if self.path != "/tts":
            self.send_error(404)
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(n))
            text = body.get("text") or body.get("ssml")  # 兼容旧字段，仍当纯文本
            if not text:
                raise ValueError("text required")
            data = asyncio.run(
                _synthesize(
                    text,
                    body.get("voice", DEFAULT_VOICE),
                    body.get("rate", DEFAULT_RATE),
                    body.get("pitch", DEFAULT_PITCH),
                    body.get("volume", "+0%"),
                )
            )
            self.send_response(200)
            self._cors()
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as e:
            self.send_response(500)
            self._cors()
            self.send_header("Content-Type", "application/json")
            msg = json.dumps({"error": str(e)}, ensure_ascii=False).encode()
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)


class ThreadedHTTPServer(ThreadingMixIn, HTTPServer):
    daemon_threads = True


if __name__ == "__main__":
    srv = ThreadedHTTPServer(("127.0.0.1", PORT), TTSHandler)
    print(f"Edge TTS proxy → http://127.0.0.1:{PORT}")
    print(f"  默认音色: {DEFAULT_VOICE}（青年女声） rate={DEFAULT_RATE} pitch={DEFAULT_PITCH}")
    print("  POST /tts   JSON {text, rate?, pitch?, volume?, voice?}")
    print("  GET  /health")
    srv.serve_forever()
