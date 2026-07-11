#!/usr/bin/env python3
"""SD 生图服务 - Anything V5 (fp32 MPS) - 用 http.server 代替 uvicorn"""

import io, base64, time, sys, os, json, logging
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import torch
from http.server import HTTPServer, BaseHTTPRequestHandler
from diffusers import StableDiffusionPipeline

logging.basicConfig(level=logging.INFO, stream=sys.stdout, force=True)
log = logging.getLogger("sd_server")

MODEL_PATH = os.path.expanduser(
    "~/.cache/huggingface/hub/models--Yntec--AnythingV5/"
    "snapshots/ca6595b27b8dce279b8f2b075a1e373907fda95b/"
    "Anything-v5.0-PRT.safetensors"
)
pipe = None

def load_model():
    global pipe
    log.info("加载 Anything V5 (fp32 MPS)...")
    t0 = time.time()
    pipe = StableDiffusionPipeline.from_single_file(
        MODEL_PATH,
        torch_dtype=torch.float32,
        safety_checker=None,
        load_safety_checker=False,
        use_safetensors=True,
    )
    pipe.enable_attention_slicing(slice_size="max")
    pipe.enable_vae_slicing()
    pipe.to("mps")
    pipe.safety_checker = None
    pipe.feature_extractor = None
    log.info("模型加载完成，耗时 %ds", time.time() - t0)

class SDHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        global pipe
        if self.path != "/sdapi/v1/txt2img":
            self.send_error(404)
            return
        
        content_len = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(content_len)
        
        try:
            req = json.loads(body)
        except:
            self._respond({"error": "invalid json"}, 400)
            return
        
        prompt = req.get("prompt", "")
        neg = req.get("negative_prompt", "")
        steps = req.get("steps", 25)
        width = max(64, ((req.get("width", 512) + 63) // 64) * 64)
        height = max(64, ((req.get("height", 512) + 63) // 64) * 64)
        cfg = req.get("cfg_scale", 7.0)
        seed = req.get("seed", -1)
        
        log.info("生成: %s (%d步 %dx%d)", prompt[:50], steps, width, height)
        t0 = time.time()
        
        generator = torch.Generator(device="cpu")
        if seed >= 0:
            generator.manual_seed(seed)
        
        try:
            r = pipe(
                prompt=prompt,
                negative_prompt=neg or None,
                num_inference_steps=steps,
                width=width, height=height,
                guidance_scale=cfg,
                num_images_per_prompt=req.get("batch_size", 1),
                generator=generator if seed >= 0 else None,
            )
            imgs = []
            for img in r.images:
                buf = io.BytesIO()
                img.save(buf, format="PNG")
                imgs.append(base64.b64encode(buf.getvalue()).decode())
            log.info("完成 %.1fs", time.time() - t0)
            self._respond({"images": imgs})
        except Exception as e:
            log.error("生图失败: %s", e)
            self._respond({"images": [], "error": str(e)}, 500)
    
    def _respond(self, data, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
    
    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
    
    def log_message(self, format, *args):
        pass  # 用 logging 代替

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 17860
    load_model()
    server = HTTPServer(("127.0.0.1", port), SDHandler)
    log.info("HTTP 服务就绪，端口 %d", port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()
