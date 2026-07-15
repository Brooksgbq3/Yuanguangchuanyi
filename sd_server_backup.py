#!/usr/bin/env python3
"""
SD Server v2 — Multi-model, async generation queue, connection pool, timeout control
API extends /sdapi/v1/txt2img with lifecycle and management endpoints.

Usage:
  python3 sd_server_v2.py [port]

Endpoints:
  POST /sdapi/v1/txt2img       — Generate image (queued, async)
  GET  /v1/models               — List scanned models
  POST /v1/models/load          — Load a model by path
  POST /v1/models/unload        — Unload current model
  POST /v1/pause                — Pause generation queue
  POST /v1/resume               — Resume generation queue
  GET  /v1/status               — Server status: running, model, queue, uptime
  POST /v1/params               — Set generation and server params
  GET  /v1/params               — Get current params
  GET  /v1/queue                — Queue status (waiting/running/completed)
  GET  /v1/estimate             — Time estimates for preset resolutions
"""
import io, base64, time, sys, os, logging, json
import asyncio
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional, List
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["PYTORCH_MPS_HIGH_WATERMARK_RATIO"] = "0.0"
os.environ["PYTORCH_MPS_LOW_WATERMARK_RATIO"] = "0.0"
# 限制 MPS 最大分配内存比例
os.environ["PYTORCH_NO_MPS_FOR_FALLBACK"] = "1"
import torch
import uvicorn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, stream=sys.stdout, force=True)
log = logging.getLogger("sd_server_v2")
app = FastAPI(title="SD Server v2")

# ── Globals ──────────────────────────────────────────────
pipe = None
current_model_path = None
paused = False
generation_params = {
    "steps": 20,
    "width": 512,
    "height": 512,
    "cfg_scale": 7.0,
    "negative_prompt": "lowres, bad anatomy, bad hands, text, error, extra fingers, fewer fingers",
}
server_config = {
    "max_concurrent": 1,
    "max_response_time": 300,  # seconds
    "model_path": "",
}
start_time = time.time()
gen_count = 0
gen_total_time = 0.0

# ── Async Generation Queue ──────────────────────────────
# Track in-flight generations for concurrency control
class TaskStatus(str, Enum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    TIMEOUT = "timeout"
    CANCELLED = "cancelled"

@dataclass
class GenTask:
    id: str
    status: TaskStatus
    prompt: str
    params: dict
    created_at: float
    started_at: Optional[float] = None
    completed_at: Optional[float] = None
    result: Optional[dict] = None
    error: Optional[str] = None

_gen_tasks: dict = {}  # id -> GenTask
_running_tasks: set = set()
_task_counter: int = 0
_queue_lock = asyncio.Lock()

async def enqueue_generation(prompt: str, params: dict) -> dict:
    """Enqueue a generation task. Returns immediately with task info."""
    global _task_counter
    async with _queue_lock:
        _task_counter += 1
        task_id = f"gen_{int(time.time()*1000)}_{_task_counter}"
        task = GenTask(
            id=task_id,
            status=TaskStatus.QUEUED,
            prompt=prompt,
            params=params,
            created_at=time.time(),
        )
        _gen_tasks[task_id] = task
    # Start processing in background (non-blocking)
    asyncio.create_task(_process_generation(task_id))
    return {
        "task_id": task_id,
        "status": TaskStatus.QUEUED,
        "position": len(_running_tasks) + sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.QUEUED),
    }

def _run_inference(task_id: str, prompt: str, params: dict) -> dict:
    """Synchronous inference call (runs in thread pool to avoid blocking event loop).
    Supports both txt2img and img2img (when params contains 'init_image' and 'strength')."""
    global gen_count, gen_total_time, current_model_path
    import subprocess
    t0 = time.time()
    steps = params.get("steps", 20)
    width = max(64, ((params.get("width", 512) + 63) // 64) * 64)
    height = max(64, ((params.get("height", 512) + 63) // 64) * 64)
    cfg = params.get("cfg_scale", 7.0)
    neg = params.get("negative_prompt", "")

    # 内存保护：检查可用内存，不足时强制切 CPU
    use_cpu = False
    try:
        mem_result = subprocess.run(
            ["sh", "-c", "vm_stat 2>/dev/null | grep 'free' | head -1 | awk '{print $NF}' | tr -d '.'"],
            capture_output=True, text=True, timeout=5
        )
        free_pages = int(mem_result.stdout.strip()) if mem_result.stdout.strip() else 0
        free_mb = free_pages * 16384 / 1024 / 1024  # macOS 页大小 16KB
        log.info(f"可用内存: {free_mb:.0f}MB, 请求: {width}x{height} @ {steps}步")

        # 可用内存 < 3GB → 强制 CPU 模式（MPS 在 8GB 上推理极慢或 OOM）
        if free_mb < 3000:
            use_cpu = True
            new_w = min(width, 384)
            new_h = min(height, 384)
            new_w = max(64, ((new_w + 63) // 64) * 64)
            new_h = max(64, ((new_h + 63) // 64) * 64)
            if new_w != width or new_h != height:
                log.warning(f"可用内存 {free_mb:.0f}MB < 3GB, 分辨率降级 {width}x{height} → {new_w}x{new_h}")
                width, height = new_w, new_h
            if steps > 15:
                steps = min(steps, 12)
                log.warning(f"步数降级到 {steps}")
    except Exception as e:
        log.warning(f"内存检查出错: {e}")

    # ── 图生图：解码参考图（如有） ──
    init_image_b64 = params.get("init_image", "")
    init_img = None
    if init_image_b64:
        from PIL import Image
        try:
            img_bytes = base64.b64decode(init_image_b64)
            init_img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
            log.info(f"图生图: 参考图已加载 ({init_img.size}), strength={params.get('strength', 0.8)}")
        except Exception as e:
            return {"images": [], "error": f"图生图解码失败: {str(e)[:80]}"}
    strength = params.get("strength", 0.8)

    g = torch.Generator(device="cpu")
    seed = params.get("seed", -1)
    if seed >= 0:
        g.manual_seed(seed)

    # 每次推理前清 MPS 缓存
    torch.mps.empty_cache()

    # 如果 MPS 内存不足或显式 use_cpu，走 CPU
    result = None
    if use_cpu:
        log.info("内存不足，使用 CPU 模式（4线程）")
        torch.set_num_threads(4)
        try:
            kw = dict(
                prompt=prompt, negative_prompt=neg or None,
                num_inference_steps=steps, width=width, height=height,
                guidance_scale=cfg, num_images_per_prompt=1,
                generator=g if seed >= 0 else None,
            )
            if init_img is not None:
                kw["image"] = init_img
                kw.pop("width", None)
                kw.pop("height", None)
                kw["strength"] = strength
            result = pipe(**kw)
        except RuntimeError as e:
            log.warning(f"CPU 推理也失败: {str(e)[:60]}")
            return {"images": [], "error": f"推理失败: {str(e)[:80]}"}
    else:
        # MPS 模式：推理前切到 MPS，完成后切回 CPU
        log.info("使用 MPS 模式推理")
        pipe.to("mps")
        torch.mps.empty_cache()
        try:
            kw = dict(
                prompt=prompt, negative_prompt=neg or None,
                num_inference_steps=steps, width=width, height=height,
                guidance_scale=cfg, num_images_per_prompt=1,
                generator=g if seed >= 0 else None,
            )
            if init_img is not None:
                kw["image"] = init_img
                kw.pop("width", None)
                kw.pop("height", None)
                kw["strength"] = strength
            result = pipe(**kw)
        except RuntimeError as e:
            log.warning(f"MPS 推理失败({str(e)[:60]}), 返回错误")
            return {"images": [], "error": f"MPS 推理失败: {str(e)[:80]}"}
        finally:
            pipe.to("cpu")
            torch.mps.empty_cache()

    if result is None:
        return {"images": [], "error": "推理失败"}

    # 正常执行完成（MPS或CPU fallback 两种路径都走到这里）
    imgs = []
    for img in result.images:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        imgs.append(base64.b64encode(buf.getvalue()).decode())
    elapsed = time.time() - t0
    gen_count += 1
    gen_total_time += elapsed
    log.info(f"Done in {elapsed:.1f}s: {prompt[:50]}")
    return {"images": imgs, "elapsed": round(elapsed, 1)}
# _run_inference 结束, 外面不接 except


async def _process_generation(task_id: str):
    """Process a single generation task with timeout and concurrency control."""
    global pipe
    max_concurrent = server_config.get("max_concurrent", 1)
    max_timeout = server_config.get("max_response_time", 300)

    # Wait until we're under the concurrency limit
    while True:
        async with _queue_lock:
            if len(_running_tasks) < max_concurrent:
                _running_tasks.add(task_id)
                task = _gen_tasks.get(task_id)
                if task:
                    task.status = TaskStatus.RUNNING
                    task.started_at = time.time()
                break
        await asyncio.sleep(0.5)

    if task_id not in _gen_tasks:
        # Cancelled while waiting
        async with _queue_lock:
            _running_tasks.discard(task_id)
        return

    task = _gen_tasks[task_id]
    try:
        # Run inference in thread pool to not block event loop
        loop = asyncio.get_event_loop()
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_inference, task_id, task.prompt, task.params),
            timeout=max_timeout
        )
        async with _queue_lock:
            if task_id in _gen_tasks:
                task = _gen_tasks[task_id]
                if result.get("error"):
                    task.status = TaskStatus.FAILED
                    task.error = result["error"]
                else:
                    task.status = TaskStatus.COMPLETED
                task.result = result
                task.completed_at = time.time()
    except asyncio.TimeoutError:
        async with _queue_lock:
            if task_id in _gen_tasks:
                _gen_tasks[task_id].status = TaskStatus.TIMEOUT
                _gen_tasks[task_id].error = f"Generation timed out after {max_timeout}s"
                _gen_tasks[task_id].completed_at = time.time()
        log.warning(f"Task {task_id} timed out after {max_timeout}s")
    except Exception as e:
        async with _queue_lock:
            if task_id in _gen_tasks:
                _gen_tasks[task_id].status = TaskStatus.FAILED
                _gen_tasks[task_id].error = str(e)
                _gen_tasks[task_id].completed_at = time.time()
        log.error(f"Task {task_id} failed: {e}")
    finally:
        async with _queue_lock:
            _running_tasks.discard(task_id)
            # Clean up old tasks (keep last 100)
            if len(_gen_tasks) > 100:
                sorted_ids = sorted(_gen_tasks.keys())
                for old_id in sorted_ids[:-100]:
                    del _gen_tasks[old_id]

# ── Model discovery ──────────────────────────────────────
KNOWN_CACHE_DIRS = [
    os.path.expanduser("~/.cache/huggingface/hub"),
    os.path.expanduser("~/.cache/modelscope/hub"),
    os.path.expanduser("~/潮汐/models"),
    "/tmp",
]

def scan_models() -> list[dict]:
    """Scan known dirs for .safetensors / .ckpt files that are loadable single-file models."""
    found = []
    seen = set()
    for base in KNOWN_CACHE_DIRS:
        if not os.path.isdir(base):
            continue
        for root, dirs, files in os.walk(base):
            rel = os.path.relpath(root, base)
            if rel.count(os.sep) > 5:
                continue
            for f in files:
                if f.endswith((".safetensors", ".ckpt", ".bin")):
                    if f in ("model.safetensors", "diffusion_pytorch_model.safetensors"):
                        parent = os.path.basename(root)
                        if parent in ("safety_checker", "text_encoder", "unet", "vae"):
                            continue
                    fp = os.path.join(root, f)
                    size_mb = os.path.getsize(fp) / (1024 * 1024)
                    if size_mb < 50:
                        continue
                    key = fp
                    if key not in seen:
                        seen.add(key)
                        name = os.path.splitext(f)[0]
                        short_path = fp.replace(os.path.expanduser("~"), "~")
                        found.append({"path": fp, "name": name, "size_mb": round(size_mb, 1), "short_path": short_path})
    return found

@app.on_event("startup")
def startup():
    global current_model_path, pipe
    log.info("SD Server v2 starting (with async queue)...")
    cfg_path = os.path.join(os.path.dirname(__file__), "sd_server_config.json")
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path) as f:
                cfg = json.load(f)
            server_config.update(cfg.get("server", {}))
            generation_params.update(cfg.get("generation", {}))
            mp = server_config.get("model_path", "")
            if mp and os.path.exists(mp):
                log.info(f"Auto-loading model: {mp}")
                _load_model(mp)
        except Exception as e:
            log.warning(f"Config load failed: {e}")
    log.info("Server ready on http://127.0.0.1:17860")

def _load_model(path: str):
    global pipe, current_model_path
    from diffusers import StableDiffusionPipeline, DPMSolverMultistepScheduler
    log.info(f"Loading model: {path}")
    t0 = time.time()
    if path.endswith(".safetensors") or path.endswith(".ckpt"):
        pipe = StableDiffusionPipeline.from_single_file(
            path,
            torch_dtype=torch.float32,
            safety_checker=None,
            load_safety_checker=False,
            use_safetensors=path.endswith(".safetensors"),
        )
    else:
        pipe = StableDiffusionPipeline.from_pretrained(
            path,
            torch_dtype=torch.float32,
            safety_checker=None,
            requires_safety_checker=False,
            local_files_only=True,
        )
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(
        pipe.scheduler.config, use_karras_sigmas=True
    )
    pipe.enable_attention_slicing(slice_size="max")
    pipe.enable_vae_slicing()
    pipe.safety_checker = None
    # 模型加载到 CPU，推理时动态切到 MPS
    pipe.to("cpu")
    current_model_path = path
    log.info(f"Loaded in {time.time()-t0:.1f}s")
    server_config["model_path"] = path
    _save_config()

def _save_config():
    cfg_path = os.path.join(os.path.dirname(__file__), "sd_server_config.json")
    try:
        with open(cfg_path, "w") as f:
            json.dump({"server": server_config, "generation": generation_params}, f, indent=2)
    except Exception as e:
        log.warning(f"Config save failed: {e}")

# ── Request models ───────────────────────────────────────
class Txt2ImgReq(BaseModel):
    prompt: str = ""
    negative_prompt: Optional[str] = None
    steps: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    cfg_scale: Optional[float] = None
    seed: int = -1
    batch_size: int = 1
    async_mode: bool = False  # if True, return task_id immediately instead of waiting

class Img2ImgReq(BaseModel):
    prompt: str = ""
    negative_prompt: Optional[str] = None
    init_image: str = ""  # base64 encoded image
    strength: float = 0.8
    steps: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    cfg_scale: Optional[float] = None
    seed: int = -1
    batch_size: int = 1
    async_mode: bool = False

class LoadModelReq(BaseModel):
    path: str

class SetParamsReq(BaseModel):
    steps: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    cfg_scale: Optional[float] = None
    negative_prompt: Optional[str] = None
    max_concurrent: Optional[int] = None
    max_response_time: Optional[int] = None

# ── API Endpoints ────────────────────────────────────────
@app.post("/sdapi/v1/txt2img")
async def txt2img(req: Txt2ImgReq):
    global pipe, gen_count, gen_total_time
    if paused:
        raise HTTPException(status_code=503, detail="Server paused")
    if pipe is None:
        raise HTTPException(status_code=503, detail="No model loaded")

    params = {**generation_params}
    if req.steps is not None: params["steps"] = req.steps
    if req.width is not None: params["width"] = req.width
    if req.height is not None: params["height"] = req.height
    if req.cfg_scale is not None: params["cfg_scale"] = req.cfg_scale
    if req.negative_prompt is not None: params["negative_prompt"] = req.negative_prompt

    # Check if max_concurrent is reached
    if len(_running_tasks) >= server_config.get("max_concurrent", 1):
        raise HTTPException(
            status_code=429,
            detail=f"Max concurrent ({server_config['max_concurrent']}) reached. Use async_mode=true to queue."
        )

    # Async mode: enqueue and return task_id immediately
    if req.async_mode:
        return await enqueue_generation(req.prompt, params)

    # Sync mode: wait for generation (legacy compatible)
    t0 = time.time()
    g = torch.Generator(device="cpu")
    if req.seed >= 0:
        g.manual_seed(req.seed)

    max_timeout = server_config.get("max_response_time", 300)
    try:
        loop = asyncio.get_event_loop()
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_inference, "sync", req.prompt, params),
            timeout=max_timeout
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=f"Generation timed out after {max_timeout}s")

@app.post("/sdapi/v1/img2img")
async def img2img(req: Img2ImgReq):
    global pipe
    if paused:
        raise HTTPException(status_code=503, detail="Server paused")
    if pipe is None:
        raise HTTPException(status_code=503, detail="No model loaded")
    if not req.init_image:
        raise HTTPException(status_code=400, detail="init_image is required")

    params = {**generation_params}
    params["init_image"] = req.init_image
    params["strength"] = req.strength
    if req.steps is not None: params["steps"] = req.steps
    if req.width is not None: params["width"] = req.width
    if req.height is not None: params["height"] = req.height
    if req.cfg_scale is not None: params["cfg_scale"] = req.cfg_scale
    if req.negative_prompt is not None: params["negative_prompt"] = req.negative_prompt
    params["seed"] = req.seed

    # Sync mode: wait for generation
    max_timeout = server_config.get("max_response_time", 300)
    try:
        loop = asyncio.get_event_loop()
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_inference, "sync", req.prompt, params),
            timeout=max_timeout
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=f"img2img timed out after {max_timeout}s")

@app.get("/v1/queue")
async def queue_status():
    """Get current queue status."""
    async with _queue_lock:
        queued = [{"task_id": tid, "status": t.status.value, "prompt": t.prompt[:50], "created_at": t.created_at}
                  for tid, t in list(_gen_tasks.items())[-50:]]
        return {
            "running": len(_running_tasks),
            "max_concurrent": server_config.get("max_concurrent", 1),
            "queued_count": sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.QUEUED),
            "completed_count": sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.COMPLETED),
            "failed_count": sum(1 for t in _gen_tasks.values() if t.status in (TaskStatus.FAILED, TaskStatus.TIMEOUT)),
            "recent": queued[-10:],
        }

@app.get("/v1/estimate")
async def estimate_time():
    """Return estimated generation times for preset resolutions."""
    # Based on measured M3 Mac + AnythingV5 fp32 DPMSolverMultistepScheduler
    # Baseline: 512*512=262144px @ 20 steps = 44s
    # Formula: scale = (px/262144) * (steps/20) * 44
    def estimate_ms(w: int, h: int, steps: int) -> float:
        px = w * h
        scale_sec = (px / 262144.0) * (steps / 20.0) * 44.0
        return round(scale_sec * 1000)  # milliseconds

    return {
        "presets": [
            {"label": "快速预览", "width": 384, "height": 384, "steps": 20, "time_ms": estimate_ms(384, 384, 20), "time_readable": f"≈{estimate_ms(384, 384, 20)/1000:.0f}s"},
            {"label": "标准·20步", "width": 512, "height": 512, "steps": 20, "time_ms": estimate_ms(512, 512, 20), "time_readable": "≈44s"},
            {"label": "标准·30步", "width": 512, "height": 512, "steps": 30, "time_ms": estimate_ms(512, 512, 30), "time_readable": "≈66s"},
            {"label": "高清·20步", "width": 768, "height": 768, "steps": 20, "time_ms": estimate_ms(768, 768, 20), "time_readable": f"≈{estimate_ms(768, 768, 20)/1000:.0f}s"},
            {"label": "1920×1080·30步", "width": 1920, "height": 1080, "steps": 30, "time_ms": estimate_ms(1920, 1080, 30), "time_readable": f"≈{estimate_ms(1920, 1080, 30)/1000:.0f}s"},
        ],
        "note": "M3 Mac 8GB fp32实测。1920×1080@30步需要~7.5GB显存，M3 8GB可能OOM，建议用远程API",
        "oom_warning": "1920x1080@30步",
    }

@app.get("/v1/models")
async def list_models():
    models = scan_models()
    return {
        "models": models,
        "current_model": current_model_path,
        "count": len(models),
    }

@app.post("/v1/models/load")
async def load_model(req: LoadModelReq):
    global pipe
    if not os.path.exists(req.path):
        raise HTTPException(status_code=404, detail=f"File not found: {req.path}")
    _load_model(req.path)
    return {"status": "ok", "model": req.path}

@app.post("/v1/models/unload")
async def unload_model():
    global pipe, current_model_path
    pipe = None
    current_model_path = None
    torch.mps.empty_cache()
    log.info("Model unloaded")
    return {"status": "ok"}

@app.post("/v1/pause")
async def pause():
    global paused
    paused = True
    log.info("Server paused")
    return {"status": "paused"}

@app.post("/v1/resume")
async def resume():
    global paused
    paused = False
    log.info("Server resumed")
    return {"status": "resumed"}

@app.get("/v1/status")
async def status():
    uptime = time.time() - start_time
    avg_time = gen_total_time / gen_count if gen_count > 0 else 0
    return {
        "status": "paused" if paused else "running",
        "model_loaded": current_model_path is not None,
        "current_model": current_model_path,
        "paused": paused,
        "uptime_seconds": round(uptime, 1),
        "generation_count": gen_count,
        "avg_generation_time": round(avg_time, 1),
        "params": generation_params,
        "server_config": server_config,
        "queue": {
            "running": len(_running_tasks),
            "max_concurrent": server_config.get("max_concurrent", 1),
        },
    }

@app.post("/v1/params")
async def set_params(req: SetParamsReq):
    if req.steps is not None: generation_params["steps"] = req.steps
    if req.width is not None: generation_params["width"] = req.width
    if req.height is not None: generation_params["height"] = req.height
    if req.cfg_scale is not None: generation_params["cfg_scale"] = req.cfg_scale
    if req.negative_prompt is not None: generation_params["negative_prompt"] = req.negative_prompt
    if req.max_concurrent is not None: server_config["max_concurrent"] = req.max_concurrent
    if req.max_response_time is not None: server_config["max_response_time"] = req.max_response_time
    _save_config()
    log.info(f"Params updated: {generation_params}")
    return {
        "status": "ok",
        "generation_params": generation_params,
        "server_config": server_config,
    }

@app.get("/v1/params")
async def get_params():
    return {
        "generation_params": generation_params,
        "server_config": server_config,
    }

@app.get("/v1/health")
async def health():
    return {
        "status": "healthy",
        "model_loaded": pipe is not None,
        "paused": paused,
        "queue_depth": len(_running_tasks),
    }

# ============================================================
# 角色记忆系统
# ============================================================

CHARACTERS_FILE = os.path.join(os.path.dirname(__file__), "sd_characters.json")

def _load_characters() -> dict:
    """从本地文件加载已存储的角色"""
    if os.path.exists(CHARACTERS_FILE):
        try:
            with open(CHARACTERS_FILE, "r") as f:
                return json.load(f)
        except:
            return {}
    return {}

def _save_characters(chars: dict):
    """保存角色到本地文件"""
    try:
        with open(CHARACTERS_FILE, "w") as f:
            json.dump(chars, f, indent=2, ensure_ascii=False)
    except Exception as e:
        log.warning(f"角色保存失败: {e}")

class CharacterData(BaseModel):
    id: str
    name: str
    description: str
    category: Optional[str] = ""

@app.get("/v1/characters")
async def list_characters():
    """列出所有已存储的角色"""
    return _load_characters()

@app.post("/v1/characters/sync")
async def sync_character(char: CharacterData):
    """同步角色到服务端。返回状态：new/updated/duplicate/stored_already"""
    chars = _load_characters()
    result = {"status": "new", "changed": False, "reason": ""}

    if char.id in chars:
        existing = chars[char.id]
        if existing.get("description") == char.description:
            # 描述一致，已经存过了
            result["status"] = "stored_already"
            # 统计第几次发送相同内容
            send_count = existing.get("_send_count", 0) + 1
            chars[char.id]["_send_count"] = send_count
            if send_count >= 3:
                result["reason"] = "已存储，无需重复发送"
                result["status"] = "redundant"
        else:
            # 描述变了，更新
            chars[char.id] = char.model_dump()
            chars[char.id]["_send_count"] = 1
            result["status"] = "updated"
            result["changed"] = True
            log.info(f"角色 {char.name}({char.id[:8]}) 描述已更新")
    else:
        # 新角色
        chars[char.id] = char.model_dump()
        chars[char.id]["_send_count"] = 1
        result["status"] = "new"
        log.info(f"新角色 {char.name}({char.id[:8]}) 已存储")

    _save_characters(chars)
    return result

@app.get("/v1/characters/{char_id}")
async def get_character(char_id: str):
    """获取单个角色描述（通过角色ID）"""
    chars = _load_characters()
    if char_id in chars:
        return chars[char_id]
    raise HTTPException(status_code=404, detail="角色未找到")

# ============================================================
# 系统信息与权重计算
# ============================================================

import platform

@app.get("/v1/system-info")
async def system_info():
    """返回本机硬件和系统信息，用于客户端计算权重和定位"""
    info = {
        "hostname": platform.node(),
        "os": f"{platform.system()} {platform.release()}",
        "os_version": platform.version(),
        "cpu": platform.processor() or "unknown",
        "cpu_count": os.cpu_count() or 1,
        "architecture": platform.machine(),
        "python_version": platform.python_version(),
    }

    # MAC 地址（第一张网卡）
    try:
        import uuid
        mac = uuid.getnode()
        info["mac"] = ':'.join(f"{(mac >> (5 - i) * 8) & 0xff:02x}" for i in range(6))
    except:
        info["mac"] = "unknown"

    # 序列号
    import subprocess
    try:
        serial = subprocess.check_output(
            ["sh", "-c", "system_profiler SPHardwareDataType 2>/dev/null | grep 'Serial Number' | awk '{print $NF}'"],
            text=True
        ).strip()
        info["serial"] = serial if serial else "unknown"
    except:
        info["serial"] = "unknown"

    # 内存
    try:
        mem = subprocess.check_output(
            ["sh", "-c", "sysctl hw.memsize 2>/dev/null | awk '{print $2}'"],
            text=True
        ).strip()
        info["memory_gb"] = round(int(mem) / (1024**3), 1) if mem else 0
    except:
        info["memory_gb"] = 0

    # 计算权重分数（基于 CPU 核心数 + 内存 + GPU 类型）
    weight = info["cpu_count"] * 10
    if info["memory_gb"] > 0:
        weight = int(weight * (info["memory_gb"] / 8.0))
    # MPS 可用 → 加分
    try:
        if torch.backends.mps.is_available():
            weight = int(weight * 1.5)
            info["gpu"] = "Apple MPS"
        else:
            info["gpu"] = "CPU only"
    except:
        info["gpu"] = "unknown"

    info["weight"] = max(weight, 10)
    return info

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 17860
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info", access_log=False)
