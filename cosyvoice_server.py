#!/usr/bin/env python3
"""CosyVoice 离线 TTS 推理服务器 - 基于 CosyVoice 2"""

import io, base64, time, sys, os, json, logging, hashlib
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import numpy as np
from http.server import HTTPServer, BaseHTTPRequestHandler
from scipy.io import wavfile

logging.basicConfig(level=logging.INFO, stream=sys.stdout, force=True)
log = logging.getLogger("cosyvoice_server")

# Will be set on load
model = None

# Available voices (spk_id)
COSYVOICE_VOICES = [
    {"id": "中文女", "label": "中文女"},
    {"id": "中文男", "label": "中文男"},
    {"id": "日语男", "label": "日语男"},
    {"id": "粤语女", "label": "粤语女"},
    {"id": "英文女", "label": "英文女"},
    {"id": "英文男", "label": "英文男"},
    {"id": "韩语女", "label": "韩语女"},
]


def load_model():
    global model
    t0 = time.time()
    log.info("正在加载 CosyVoice 2 模型...")

    try:
        from cosyvoice.cli.cosyvoice import CosyVoice2
        from cosyvoice.utils.file_utils import load_wav
    except ImportError:
        log.error("未安装 cosyvoice pip 包，请执行: pip install cosyvoice")
        raise

    # 使用预设模型
    model_path = "iic/CosyVoice2-0.5B"
    log.info(f"加载模型: {model_path}")
    model = CosyVoice2(model_path, load_jit=False, load_trt=False, fp16=False)
    log.info(f"模型加载完成，耗时 {time.time() - t0:.1f}s")


class CosyVoiceHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/v1/voices":
            self._respond({"voices": COSYVOICE_VOICES})
        elif self.path == "/v1/status":
            self._respond({
                "status": "running" if model is not None else "error",
                "model_loaded": model is not None,
                "model_name": "CosyVoice2-0.5B" if model is not None else "",
                "voices_count": len(COSYVOICE_VOICES),
            })
        else:
            self.send_error(404)

    def do_POST(self):
        global model
        if model is None:
            self._respond({"error": "模型未加载"}, 500)
            return

        if self.path == "/v1/synthesize":
            content_len = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_len)

            try:
                req = json.loads(body)
            except:
                self._respond({"error": "invalid json"}, 400)
                return

            text = req.get("text", "")
            voice = req.get("voice", "中文女")
            speed = req.get("speed", 1.0)
            ref_text = req.get("ref_text", "")  # for zero-shot cross-lingual

            if not text.strip():
                self._respond({"error": "text is required"}, 400)
                return

            log.info(f"合成: \"{text[:30]}...\" 音色={voice} speed={speed}")

            t0 = time.time()
            try:
                # CosyVoice2 inference
                spk_id = voice
                output = model.inference_sft(text, spk_id)

                # output is a generator, get first result
                for i, result in enumerate(output):
                    if i > 0:
                        break
                    audio_data = result["tts_speech"].numpy()

                    # Apply speed modification (resample-like)
                    if speed != 1.0:
                        original_len = len(audio_data)
                        new_len = int(original_len / speed)
                        indices = np.linspace(0, original_len - 1, new_len, dtype=np.int64)
                        indices = np.clip(indices, 0, original_len - 1)
                        audio_data = audio_data[indices]

                    # Write WAV to bytes
                    buf = io.BytesIO()
                    # Normalize to int16
                    audio_int16 = (audio_data * 32767).clip(-32768, 32767).astype(np.int16)
                    wavfile.write(buf, 22050, audio_int16)
                    wav_bytes = buf.getvalue()

                    log.info(f"完成 {time.time() - t0:.1f}s, {len(wav_bytes)} bytes")
                    self._respond({
                        "audio": base64.b64encode(wav_bytes).decode(),
                        "sample_rate": 22050,
                        "duration_s": len(audio_data) / 22050,
                    })
                    return

                self._respond({"error": "推理未返回结果"}, 500)

            except Exception as e:
                log.error(f"合成失败: {e}")
                self._respond({"error": str(e)}, 500)

        elif self.path == "/v1/synthesize_to_file":
            content_len = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(content_len)

            try:
                req = json.loads(body)
            except:
                self._respond({"error": "invalid json"}, 400)
                return

            text = req.get("text", "")
            voice = req.get("voice", "中文女")
            output_path = req.get("output_path", "")

            if not text.strip():
                self._respond({"error": "text is required"}, 400)
                return
            if not output_path:
                self._respond({"error": "output_path is required"}, 400)
                return

            log.info(f"合成到文件: \"{text[:30]}...\" → {output_path}")

            os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)

            t0 = time.time()
            try:
                output = model.inference_sft(text, voice)
                for i, result in enumerate(output):
                    if i > 0:
                        break
                    audio_data = result["tts_speech"].numpy()
                    audio_int16 = (audio_data * 32767).clip(-32768, 32767).astype(np.int16)
                    wavfile.write(output_path, 22050, audio_int16)
                    log.info(f"完成 {time.time() - t0:.1f}s, 已保存到 {output_path}")
                    self._respond({
                        "path": output_path,
                        "sample_rate": 22050,
                        "duration_s": len(audio_data) / 22050,
                    })
                    return

                self._respond({"error": "推理未返回结果"}, 500)
            except Exception as e:
                log.error(f"合成失败: {e}")
                self._respond({"error": str(e)}, 500)

        elif self.path == "/v1/check":
            try:
                import cosyvoice
                self._respond({
                    "installed": True,
                    "version": getattr(cosyvoice, "__version__", "unknown"),
                })
            except ImportError:
                self._respond({"installed": False, "version": ""})

        else:
            self.send_error(404)

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def _respond(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode())

    def log_message(self, format, *args):
        pass  # use logging instead


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 17861
    load_model()
    server = HTTPServer(("127.0.0.1", port), CosyVoiceHandler)
    log.info(f"CosyVoice TTS 服务就绪，端口 {port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()
