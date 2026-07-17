#!/usr/bin/env python3
"""
SD Server v5 — 多模型切换 + SDXL/Refiner + M3 8GB 强化 OOM 防护
=================================================================
核心改动:
  1. 自动检测模型类型 (SD1.5 / SDXL / SDXL-Refiner)
  2. 切换模型时先卸载旧模型 → 清 MPS 缓存 → 加载新模型
  3. OOM 防护: 自动降分辨率 / 步数 / MPS→CPU fallback
  4. /v1/models 返回模型列表 + 类型 + 建议分辨率
  5. 模型名美化显示（中文/友好名）
  6. SDXL 在 M3 8GB 的保守 OOM 策略（640px上限, 20步）

用法: python3 sd_server.py [port]
"""

import io, base64, time, sys, os, logging, json, gc
import asyncio
from dataclasses import dataclass
from enum import Enum
from typing import Optional

# 允许联网下载 HuggingFace 组件配置（单文件模型也需 config）
os.environ["HF_HUB_OFFLINE"] = "0"
os.environ["PYTORCH_MPS_HIGH_WATERMARK_RATIO"] = "0.0"
os.environ["PYTORCH_MPS_LOW_WATERMARK_RATIO"] = "0.0"
os.environ["PYTORCH_NO_MPS_FOR_FALLBACK"] = "1"

import torch
import uvicorn
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, stream=sys.stdout, force=True)
log = logging.getLogger("sd_server_v4")
app = FastAPI(title="SD Server v4")

# ── Globals ──
pipe = None
pipe_type = None       # "sd15" | "sdxl" | "sdxl-refiner"
current_model_path = None
paused = False

# 异步模型加载状态
_model_loading_status = {"in_progress": False, "stage": "idle", "message": "", "model": None, "error": None}

# 默认生图参数 (SD1.5 友好)
generation_params = {
    "steps": 20, "width": 512, "height": 512, "cfg_scale": 7.0,
    "negative_prompt": "",
}
server_config = {
    "max_concurrent": 3, "max_response_time": 600,
    "model_path": "",
    "model_type": None,
    "auto_downscale": True,        # OOM 时自动降分辨率
}

start_time = time.time()
gen_count = 0
gen_total_time = 0.0

# ── 模型类型检测 ──
def detect_model_type(path: str) -> str:
    """根据文件名或路径检测模型类型"""
    name = os.path.basename(path).lower()
    if "xl" in name and "refiner" in name:
        return "sdxl-refiner"
    elif "xl" in name:
        return "sdxl"
    else:
        return "sd15"

def get_suggested_res(model_type: str) -> dict:
    """根据模型类型建议默认分辨率"""
    if model_type == "sdxl":
        return {"width": 1024, "height": 1024, "min": 512, "max": 1536}
    elif model_type == "sdxl-refiner":
        return {"width": 1024, "height": 1024, "min": 512, "max": 1536}
    else:  # sd15
        return {"width": 512, "height": 512, "min": 256, "max": 768}

# ── OOM 防护 ──
def safe_resolution(w: int, h: int, model_type: str) -> tuple[int, int]:
    """检查分辨率是否适合当前模型和内存，必要时降级"""
    sugg = get_suggested_res(model_type)
    # M3 8GB 硬限制 (共享内存，系统占用后实际可用 ~5-6GB)
    # SDXL 管线加载后需要 ~4-5GB，推理时额外 1-2GB
    max_pixels = {
        "sd15": 512 * 512,          # SD1.5 安全上限
        "sdxl": 640 * 640,          # SDXL 在 M3 8GB 上只能跑低分辨率 (从768->640更保守)
        "sdxl-refiner": 512 * 512,  # Refiner 更保守（img2img管线额外开销）
    }.get(model_type, 512 * 512)

    pixels = w * h
    if pixels > max_pixels and server_config.get("auto_downscale", True):
        scale = (max_pixels / pixels) ** 0.5
        new_w = int((w * scale) // 64 * 64)
        new_h = int((h * scale) // 64 * 64)
        new_w = max(64, min(new_w, sugg["max"]))
        new_h = max(64, min(new_h, sugg["max"]))
        log.warning(f"分辨率 {w}x{h}({pixels}px) 超出 {model_type} 安全上限 "
                    f"{max_pixels}px, 自动降级至 {new_w}x{new_h}")
        return new_w, new_h
    return w, h

# ── 模型加载 ──
def _unload_model():
    """彻底卸载模型并释放显存"""
    global pipe, pipe_type, current_model_path
    global _model_loading_status
    _model_loading_status.update({"stage": "unloading", "message": "正在卸载旧模型...", "in_progress": True})
    if pipe is not None:
        log.info("正在卸载旧模型...")
        # 将模型移到 CPU 再删除
        try:
            pipe.to("cpu")
        except:
            pass
        del pipe
    pipe = None
    pipe_type = None
    current_model_path = None
    # 强制 GC + 清空 MPS 缓存
    gc.collect()
    if torch.backends.mps.is_available():
        torch.mps.empty_cache()
    log.info("模型已卸载，MPS 缓存已清空")
    _model_loading_status.update({"stage": "unloaded", "message": "旧模型已卸载，正在加载新模型...", "in_progress": True})

def _load_model(path: str):
    """加载模型，自动检测 SD1.5 / SDXL，先卸载旧模型"""
    global pipe, pipe_type, current_model_path
    global _model_loading_status

    # 先卸载旧模型（安全地）
    _unload_model()

    # 检测类型
    model_type = detect_model_type(path)
    t0 = time.time()
    log.info(f"开始加载 [{model_type}] 模型: {os.path.basename(path)}")
    _model_loading_status.update({"stage": "loading", "message": f"正在加载 [{model_type}] {os.path.basename(path)}...", "model": path, "error": None, "in_progress": True})
    
    try:
        if model_type.startswith("sdxl"):
            _load_sdxl(path, model_type)
        else:
            _load_sd15(path)

        # 通用设置
        try:
            from diffusers import DPMSolverMultistepScheduler
            pipe.scheduler = DPMSolverMultistepScheduler.from_config(
                pipe.scheduler.config, use_karras_sigmas=True)
        except Exception as e:
            log.warning(f"Scheduler 设置失败: {e}")

        try:
            pipe.enable_attention_slicing(slice_size="max")
            pipe.enable_vae_slicing()
        except:
            pass

        try:
            pipe.safety_checker = None
        except:
            pass

        # 初始放在 CPU（推理时才移到 MPS）
        try:
            pipe.to("cpu")
        except:
            pass

        current_model_path = path
        server_config["model_path"] = path
        server_config["model_type"] = model_type
        log.info(f"✅ [{model_type}] 模型加载完成: {time.time()-t0:.1f}s")
        _model_loading_status.update({"stage": "done", "message": "模型加载完成", "in_progress": False, "error": None})
        _save_config()
    except Exception as e:
        log.error(f"❌ 模型加载失败: {e}")
        import traceback
        traceback.print_exc()
        # 出错后确保状态干净
        pipe = None
        pipe_type = None
        current_model_path = None
        _model_loading_status.update({"stage": "error", "message": f"模型加载失败: {str(e)[:100]}", "error": str(e)[:200], "in_progress": False})
        raise

def _load_sd15(path: str):
    """加载 SD 1.5 模型"""
    global pipe, pipe_type
    from diffusers import StableDiffusionPipeline
    if path.endswith(".safetensors") or path.endswith(".ckpt"):
        pipe = StableDiffusionPipeline.from_single_file(
            path, torch_dtype=torch.float32,
            safety_checker=None, load_safety_checker=False,
            use_safetensors=path.endswith(".safetensors"),
        )
    else:
        pipe = StableDiffusionPipeline.from_pretrained(
            path, torch_dtype=torch.float32,
            safety_checker=None, requires_safety_checker=False,
            local_files_only=True,
        )
    pipe_type = "sd15"

def _load_sdxl(path: str, model_type: str):
    """加载 SDXL / SDXL-Refiner 模型"""
    global pipe, pipe_type
    from diffusers import StableDiffusionXLPipeline
    import torch

    try:
        if path.endswith(".safetensors") or path.endswith(".ckpt"):
            pipe = StableDiffusionXLPipeline.from_single_file(
                path, torch_dtype=torch.float32,
                use_safetensors=path.endswith(".safetensors"),
            )
        else:
            pipe = StableDiffusionXLPipeline.from_pretrained(
                path, torch_dtype=torch.float32,
                local_files_only=True,
            )
    except Exception as e:
        log.error(f"SDXL 加载失败: {e}")
        raise

    pipe_type = model_type

    # 确保所有组件在 MPS 上 + 设置默认设备
    try:
        device = "mps" if torch.backends.mps.is_available() else "cpu"
        log.info(f"移动模型到 {device}...")
        torch.set_default_device(device)
        pipe = pipe.to(device)
        for attr in ['unet', 'vae', 'text_encoder', 'text_encoder_2']:
            if hasattr(pipe, attr) and getattr(pipe, attr) is not None:
                setattr(pipe, attr, getattr(pipe, attr).to(device))
        log.info(f"模型已在 {device} 上")
    except Exception as e:
        log.warning(f"设备迁移失败（将延迟移动）: {e}")

def _save_config():
    cfg_path = os.path.join(os.path.dirname(__file__), "sd_server_config.json")
    try:
        with open(cfg_path, "w") as f:
            json.dump({
                "server": server_config,
                "generation": generation_params,
            }, f, indent=2)
    except Exception as e:
        log.warning(f"Config 保存失败: {e}")

# ── Prompt 工程（洛水风格增强版）──
HAND_POSITIVE = ", (detailed hands:1.2), (perfect hands:1.2), (five fingers:1.1)"
HAND_NEGATIVE = "lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, jpeg artifacts, signature, watermark, username, blurry, ugly, deformed, malformed limbs, bad proportions, fused fingers, misplaced fingers, mutated hands, missing arms, extra arms, duplicate, morbid, mutilated, poorly drawn hands, poorly drawn face, mutation, deformed, bad anatomy, bad proportions, cloned face, disfigured, gross proportions"

# 场景风格前缀 — 根据 prompt 内容自动匹配
SCENE_STYLE_PREFIXES = {
    "sky|night|star|moon|space|fly|fall|cloud": "cinematic aerial shot, breathtaking view, atmospheric, dramatic lighting, volumetric clouds, epic scale, (masterpiece:1.2), (best quality:1.2), ",
    "fantasy|magic|glow|mystical|spirit|tower|realm": "ethereal fantasy art, magical glow, epic fantasy, detailed environment, mystical atmosphere, (masterpiece:1.2), (best quality:1.2), ",
    "forest|tree|grass|wilderness|mountain|river": "lush natural landscape, detailed foliage, atmospheric depth, cinematic lighting, photorealistic nature, (masterpiece:1.2), ",
    "tower|building|city|castle|room|interior": "detailed architecture, atmospheric interior, cinematic lighting, moody ambiance, professional photography, (masterpiece:1.2), ",
    "person|man|woman|figure|portrait|face": "beautiful detailed face and eyes, perfect skin texture, natural expression, professional portrait lighting, (masterpiece:1.2), (best quality:1.2), ",
    "fight|battle|action|explosion|crash": "dynamic action scene, dramatic motion blur, cinematic composition, high energy, intense atmosphere, (masterpiece:1.2), ",
    "water|sea|ocean|rain|flood": "reflective water surface, atmospheric, cinematic lighting, ripples, droplets, (masterpiece:1.2), ",
    "fire|flame|lava|burn": "warm glowing light, fire particles, dramatic lighting, dynamic composition, (masterpiece:1.2), ",
    "robot|cyber|tech|machine|futuristic": "sci-fi concept art, technological detail, neon lighting, futuristic atmosphere, (masterpiece:1.2), ",
}

def optimize_prompt(prompt: str, neg: str = "") -> tuple[str, str]:
    """增强版 prompt 优化 — 融合洛水风格的场景描述模板"""
    p = prompt
    n = neg if neg else generation_params.get("negative_prompt", "")

    # 1. 场景风格匹配（检测 prompt 关键词，自动加前缀）
    prompt_lower = p.lower()
    matched_prefix = ""
    for keywords, prefix in SCENE_STYLE_PREFIXES.items():
        if any(kw.strip() in prompt_lower for kw in keywords.split("|")):
            matched_prefix = prefix
            break

    if matched_prefix:
        p = matched_prefix + p

    # 2. 手部增强
    if "detailed hands" not in p.lower() and "hand" in prompt_lower:
        p += ", (detailed hands:1.1), (perfect hands:1.1)"

    # 3. 负面提示词补全
    if not n:
        n = HAND_NEGATIVE
    else:
        for hk in ["lowres", "worst quality", "low quality", "blurry", "bad anatomy", "bad hands"]:
            if hk not in n.lower():
                n = f"{n}, {hk}"

    # 4. 通用质量标签
    if "masterpiece" not in p.lower() and "best quality" not in p.lower():
        p += ", (masterpiece:1.1), (best quality:1.1)"

    return p.strip(), n.strip()

# ── 推理核心 ──
def _run_inference(task_id: str, prompt: str, params: dict) -> dict:
    global gen_count, gen_total_time
    t0 = time.time()

    steps = params.get("steps", 20)
    width = max(64, ((params.get("width", 512) + 63) // 64) * 64)
    height = max(64, ((params.get("height", 512) + 63) // 64) * 64)
    cfg = params.get("cfg_scale", 7.0)
    neg = params.get("negative_prompt", "")
    seed = params.get("seed", -1)

    # OOM 防护: 安全分辨率
    model_type = pipe_type or "sd15"
    width, height = safe_resolution(width, height, model_type)

    # 提示词优化
    prompt, neg = optimize_prompt(prompt, neg)

    g = torch.Generator(device="cpu")
    if seed >= 0:
        g.manual_seed(seed)

    # 推理前清空缓存 + 移到 MPS
    torch.mps.empty_cache()
    try:
        pipe.to("mps")
    except Exception as e:
        log.error(f"MPS 移动失败: {e}")
        return {"images": [], "error": f"MPS 错误: {str(e)[:80]}"}

    try:
        # SDXL 推理（带步数限制）
        if model_type.startswith("sdxl"):
            # SDXL 在 M3 上步数不宜过多，显存压力大
            safe_steps = min(steps, 20)
            result = pipe(
                prompt=prompt, negative_prompt=neg or None,
                num_inference_steps=safe_steps,
                width=width, height=height,
                guidance_scale=cfg, num_images_per_prompt=1,
                generator=g if seed >= 0 else None,
            )
        else:
            result = pipe(
                prompt=prompt, negative_prompt=neg or None,
                num_inference_steps=steps,
                width=width, height=height,
                guidance_scale=cfg, num_images_per_prompt=1,
                generator=g if seed >= 0 else None,
            )
        images = result.images
    except RuntimeError as e:
        err = str(e)[:120]
        log.error(f"推理失败: {err}")
        # OOM 重试: 降 resolution 再试一次
        if "memory" in err.lower() or "MPS" in err or "out of" in err.lower():
            log.warning("OOM 检测, 回退到 CPU 模式重试...")
            try:
                pipe.to("cpu")
                if model_type.startswith("sdxl"):
                    # SDXL 在 CPU 上极度保守：256x256, 10步
                    result = pipe(
                        prompt=prompt, negative_prompt=neg or None,
                        num_inference_steps=min(steps, 10),
                        width=min(width, 384), height=min(height, 384),
                        guidance_scale=cfg, num_images_per_prompt=1,
                        generator=g if seed >= 0 else None,
                    )
                else:
                    result = pipe(
                        prompt=prompt, negative_prompt=neg or None,
                        num_inference_steps=steps,
                        width=min(width, 384), height=min(height, 384),
                        guidance_scale=cfg, num_images_per_prompt=1,
                        generator=g if seed >= 0 else None,
                    )
                images = result.images
                log.warning("CPU fallback 成功")
            except Exception as e2:
                return {"images": [], "error": f"CPU fallback 也失败: {str(e2)[:80]}"}
        else:
            return {"images": [], "error": f"推理失败: {err}"}
    finally:
        # 推理完立刻移回 CPU 释放 MPS
        try:
            pipe.to("cpu")
            torch.mps.empty_cache()
        except:
            pass

    imgs = []
    for img in images:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        imgs.append(base64.b64encode(buf.getvalue()).decode())
    elapsed = time.time() - t0
    gen_count += 1
    gen_total_time += elapsed
    log.info(f"✅ 完成 {elapsed:.1f}s [{pipe_type}] {prompt[:40]}")
    return {"images": imgs, "elapsed": round(elapsed, 1)}

# ── 队列 ──
class TaskStatus(str, Enum):
    QUEUED = "queued"; RUNNING = "running"; COMPLETED = "completed"
    FAILED = "failed"; TIMEOUT = "timeout"; CANCELLED = "cancelled"

@dataclass
class GenTask:
    id: str; status: TaskStatus; prompt: str; params: dict
    created_at: float; started_at: Optional[float] = None
    completed_at: Optional[float] = None; result: Optional[dict] = None; error: Optional[str] = None

_gen_tasks: dict = {}
_running_tasks: set = set()
_task_counter: int = 0
_queue_lock = asyncio.Lock()

async def enqueue_generation(prompt: str, params: dict) -> dict:
    global _task_counter
    async with _queue_lock:
        _task_counter += 1
        task_id = f"gen_{int(time.time()*1000)}_{_task_counter}"
        task = GenTask(id=task_id, status=TaskStatus.QUEUED, prompt=prompt, params=params, created_at=time.time())
        _gen_tasks[task_id] = task
    asyncio.create_task(_process_generation(task_id))
    return {"task_id": task_id, "status": TaskStatus.QUEUED,
            "position": len(_running_tasks) + sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.QUEUED)}

async def _process_generation(task_id: str):
    max_concurrent = server_config.get("max_concurrent", 1)
    max_timeout = server_config.get("max_response_time", 300)
    while True:
        async with _queue_lock:
            if len(_running_tasks) < max_concurrent:
                _running_tasks.add(task_id)
                if task := _gen_tasks.get(task_id):
                    task.status = TaskStatus.RUNNING
                    task.started_at = time.time()
                break
        await asyncio.sleep(0.5)
    if task_id not in _gen_tasks:
        async with _queue_lock: _running_tasks.discard(task_id)
        return
    task = _gen_tasks[task_id]
    try:
        loop = asyncio.get_event_loop()
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_inference, task_id, task.prompt, task.params),
            timeout=max_timeout)
        async with _queue_lock:
            if task_id in _gen_tasks:
                t = _gen_tasks[task_id]
                t.status = TaskStatus.FAILED if result.get("error") else TaskStatus.COMPLETED
                t.error = result.get("error"); t.result = result; t.completed_at = time.time()
    except asyncio.TimeoutError:
        async with _queue_lock:
            if task_id in _gen_tasks:
                _gen_tasks[task_id].status = TaskStatus.TIMEOUT
                _gen_tasks[task_id].error = f"超时 {max_timeout}s"
                _gen_tasks[task_id].completed_at = time.time()
    except Exception as e:
        async with _queue_lock:
            if task_id in _gen_tasks:
                _gen_tasks[task_id].status = TaskStatus.FAILED
                _gen_tasks[task_id].error = str(e); _gen_tasks[task_id].completed_at = time.time()
    finally:
        async with _queue_lock:
            _running_tasks.discard(task_id)
            if len(_gen_tasks) > 1000:
                for old_id in sorted(_gen_tasks.keys())[:-100]: del _gen_tasks[old_id]

# ── 模型扫描 ──
KNOWN_CACHE_DIRS = [
    os.path.expanduser("~/.cache/huggingface/hub"),
    os.path.expanduser("~/.cache/modelscope/hub"),
    os.path.expanduser("~/潮汐/models"), "/tmp",
]

MODEL_TYPE_MAP = {}  # path -> type (populated on scan)

def scan_models() -> list[dict]:
    found, seen = {}, set()
    for base in KNOWN_CACHE_DIRS:
        if not os.path.isdir(base): continue
        for root, dirs, files in os.walk(base):
            if os.path.relpath(root, base).count(os.sep) > 5: continue
            for f in files:
                if f.endswith((".safetensors", ".ckpt", ".bin")):
                    if f in ("model.safetensors", "diffusion_pytorch_model.safetensors"):
                        if os.path.basename(root) in ("safety_checker","text_encoder","unet","vae"): continue
                    fp = os.path.join(root, f)
                    if fp in seen: continue
                    seen.add(fp)
                    size_mb = os.path.getsize(fp) / (1024*1024)
                    if size_mb < 50: continue
                    # 美化模型名：去掉 _v6.0 _v10 _PRT 等后缀
                    raw_name = os.path.splitext(f)[0]
                    name = raw_name
                    for suffix in ["_PRT", "_v6.0", "_v10", "_v60", "_v1.0"]:
                        name = name.replace(suffix, "")
                    name = name.replace("_", " ")  # 下划线变空格
                    # SDXL Refiner 特殊处理
                    if "refiner" in name.lower():
                        name = "SDXL Refiner (画质增强)"
                    name = name.strip()
                    mtype = detect_model_type(fp)
                    MODEL_TYPE_MAP[fp] = mtype
                    sugg = get_suggested_res(mtype)
                    found[fp] = {
                        "path": fp,
                        "name": name,
                        "type": mtype,
                        "size_mb": round(size_mb, 1),
                        "suggested_width": sugg["width"],
                        "suggested_height": sugg["height"],
                        "short_path": fp.replace(os.path.expanduser("~"), "~"),
                        "is_loaded": fp == current_model_path,
                    }
    return list(found.values())

# ── MPS 兼容补丁 ──
# diffusers 内部某些地方对 MPS tensor 调用 .numpy() 会崩溃
# 通过猴子补丁让所有 tensor 在 .numpy() 前自动 .cpu()
def _patch_mps_numpy():
    import torch
    if not torch.backends.mps.is_available():
        return
    orig_numpy = torch.Tensor.numpy
    def mps_safe_numpy(self):
        if self.device.type == 'mps':
            return orig_numpy(self.cpu())
        return orig_numpy(self)
    torch.Tensor.numpy = mps_safe_numpy

    # 也 patch 一下 scheduler 的 set_timesteps（SDXL 的步数计算会调用 numpy）
    from diffusers.schedulers.scheduling_dpmsolver_multistep import DPMSolverMultistepScheduler
    orig_set_timesteps = DPMSolverMultistepScheduler.set_timesteps
    def patched_set_timesteps(self, num_inference_steps, device=None, **kwargs):
        # 强制用 CPU 计算 timesteps，避免 MPS tensor → numpy 转换
        return orig_set_timesteps(self, num_inference_steps, device='cpu', **kwargs)
    DPMSolverMultistepScheduler.set_timesteps = patched_set_timesteps

    # 同样 patch 其他常用 scheduler
    try:
        from diffusers.schedulers.scheduling_ddpm import DDPMScheduler
        DDPMScheduler.set_timesteps = patched_set_timesteps
    except ImportError:
        pass
    try:
        from diffusers.schedulers.scheduling_euler_discrete import EulerDiscreteScheduler
        orig = EulerDiscreteScheduler.set_timesteps
        def euler_patched(self, num_inference_steps, device=None, **kwargs):
            return orig(self, num_inference_steps, device='cpu', **kwargs)
        EulerDiscreteScheduler.set_timesteps = euler_patched
    except ImportError:
        pass

    log.info("已应用 MPS 兼容补丁（numpy + scheduler）")

_patch_mps_numpy()

# ── API Models ──
class Txt2ImgReq(BaseModel):
    prompt: str = ""
    negative_prompt: Optional[str] = None
    steps: Optional[int] = None; width: Optional[int] = None
    height: Optional[int] = None; cfg_scale: Optional[float] = None
    seed: int = -1; batch_size: int = 1; async_mode: bool = False

class LoadModelReq(BaseModel):
    path: str
    auto_downscale: Optional[bool] = True

class SetParamsReq(BaseModel):
    steps: Optional[int] = None; width: Optional[int] = None
    height: Optional[int] = None; cfg_scale: Optional[float] = None
    negative_prompt: Optional[str] = None
    max_concurrent: Optional[int] = None; max_response_time: Optional[int] = None
    auto_downscale: Optional[bool] = None

# ── API Endpoints ──
@app.on_event("startup")
def startup():
    global current_model_path, pipe, pipe_type
    log.info("SD Server v4 启动中...")
    cfg_path = os.path.join(os.path.dirname(__file__), "sd_server_config.json")
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path) as f:
                cfg = json.load(f)
            server_config.update(cfg.get("server", {}))
            generation_params.update(cfg.get("generation", {}))
            mp = server_config.get("model_path", "")
            if mp and os.path.exists(mp):
                log.info(f"自动加载模型: {mp}")
                _load_model(mp)
        except Exception as e:
            log.warning(f"配置加载失败: {e}")
    log.info("服务器就绪: http://127.0.0.1:17860")

@app.post("/sdapi/v1/txt2img")
async def txt2img(req: Txt2ImgReq):
    if paused: raise HTTPException(status_code=503, detail="Server paused")
    if pipe is None: raise HTTPException(status_code=503, detail="No model loaded")
    params = {**generation_params}
    if req.steps is not None: params["steps"] = req.steps
    if req.width is not None: params["width"] = req.width
    if req.height is not None: params["height"] = req.height
    if req.cfg_scale is not None: params["cfg_scale"] = req.cfg_scale
    if req.negative_prompt is not None: params["negative_prompt"] = req.negative_prompt
    if req.seed != -1: params["seed"] = req.seed
    if len(_running_tasks) >= server_config.get("max_concurrent", 1):
        raise HTTPException(status_code=429, detail="Max concurrent reached. Use async_mode=true.")
    if req.async_mode: return await enqueue_generation(req.prompt, params)
    max_timeout = server_config.get("max_response_time", 300)
    try:
        loop = asyncio.get_event_loop()
        result = await asyncio.wait_for(
            loop.run_in_executor(None, _run_inference, "sync", req.prompt, params),
            timeout=max_timeout,
        )
        return result
    except asyncio.TimeoutError:
        raise HTTPException(status_code=504, detail=f"Generation timed out after {max_timeout}s")

# ── 模型管理端点 ──
@app.get("/v1/models")
async def list_models():
    models = scan_models()
    return {
        "models": models,
        "current_model": current_model_path,
        "current_type": pipe_type,
        "count": len(models),
    }

@app.post("/v1/models/load")
async def load_model(req: LoadModelReq):
    if not os.path.exists(req.path):
        raise HTTPException(status_code=404, detail=f"File not found: {req.path}")
    server_config["auto_downscale"] = req.auto_downscale
    try:
        _load_model(req.path)
        return {"status": "ok", "model": req.path, "type": pipe_type}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"模型加载失败: {str(e)[:200]}")

@app.post("/v1/models/unload")
async def unload_model():
    _unload_model()
    server_config["model_path"] = ""
    server_config["model_type"] = None
    _save_config()
    return {"status": "ok"}

@app.post("/v1/pause")
async def pause(): global paused; paused = True; return {"status": "paused"}
@app.post("/v1/resume")
async def resume(): global paused; paused = False; return {"status": "resumed"}

@app.get("/v1/status")
async def status():
    uptime = time.time() - start_time
    avg_time = gen_total_time / gen_count if gen_count > 0 else 0
    return {
        "status": "paused" if paused else "running",
        "model_loaded": current_model_path is not None,
        "current_model": current_model_path,
        "current_type": pipe_type,
        "loading_status": _model_loading_status,
        "paused": paused,
        "uptime_seconds": round(uptime, 1),
        "generation_count": gen_count,
        "avg_generation_time": round(avg_time, 1),
        "params": generation_params,
        "server_config": {k: v for k, v in server_config.items() if k != "model_path"},
        "version": "v4",
    }

@app.get("/v1/health")
async def health():
    return {"status": "healthy", "model_loaded": pipe is not None, "paused": paused,
            "model_type": pipe_type}

@app.post("/v1/params")
async def set_params(req: SetParamsReq):
    if req.steps is not None: generation_params["steps"] = req.steps
    if req.width is not None: generation_params["width"] = req.width
    if req.height is not None: generation_params["height"] = req.height
    if req.cfg_scale is not None: generation_params["cfg_scale"] = req.cfg_scale
    if req.negative_prompt is not None: generation_params["negative_prompt"] = req.negative_prompt
    if req.max_concurrent is not None: server_config["max_concurrent"] = req.max_concurrent
    if req.max_response_time is not None: server_config["max_response_time"] = req.max_response_time
    if req.auto_downscale is not None: server_config["auto_downscale"] = req.auto_downscale
    _save_config()
    return {"status": "ok", "generation_params": generation_params,
            "server_config": {k: v for k, v in server_config.items() if k != "model_path"}}

@app.get("/v1/params")
async def get_params():
    return {"generation_params": generation_params,
            "server_config": {k: v for k, v in server_config.items() if k != "model_path"}}

@app.get("/v1/queue")
async def queue_status():
    async with _queue_lock:
        queued = [{"task_id": tid, "status": t.status.value, "prompt": t.prompt[:50], "created_at": t.created_at}
                  for tid, t in list(_gen_tasks.items())[-50:]]
        return {"running": len(_running_tasks), "max_concurrent": server_config.get("max_concurrent", 1),
                "queued_count": sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.QUEUED),
                "completed_count": sum(1 for t in _gen_tasks.values() if t.status == TaskStatus.COMPLETED),
                "failed_count": sum(1 for t in _gen_tasks.values() if t.status in (TaskStatus.FAILED, TaskStatus.TIMEOUT)),
                "recent": queued[-10:]}

# ── 角色记忆 (移植自 v3) ──
CHARACTERS_FILE = os.path.join(os.path.dirname(__file__), "sd_characters.json")
class CharacterData(BaseModel):
    id: str; name: str; description: str; category: Optional[str] = ""

def _load_characters() -> dict:
    if os.path.exists(CHARACTERS_FILE):
        try:
            with open(CHARACTERS_FILE, "r") as f: return json.load(f)
        except: return {}
    return {}

def _save_characters(chars: dict):
    try:
        with open(CHARACTERS_FILE, "w") as f:
            json.dump(chars, f, indent=2, ensure_ascii=False)
    except Exception as e: log.warning(f"角色保存失败: {e}")

@app.get("/v1/characters")
async def list_characters(): return _load_characters()

@app.post("/v1/characters/sync")
async def sync_character(char: CharacterData):
    chars = _load_characters()
    result = {"status": "new", "changed": False, "reason": ""}
    if char.id in chars:
        existing = chars[char.id]
        if existing.get("description") == char.description:
            send_count = existing.get("_send_count", 0) + 1
            chars[char.id]["_send_count"] = send_count
            result["status"] = "stored_already"
            if send_count >= 3:
                result["reason"] = "已存储，无需重复发送"
                result["status"] = "redundant"
        else:
            chars[char.id] = char.model_dump()
            chars[char.id]["_send_count"] = 1
            result["status"] = "updated"; result["changed"] = True
    else:
        chars[char.id] = char.model_dump()
        chars[char.id]["_send_count"] = 1
        result["status"] = "new"
    _save_characters(chars)
    return result

@app.get("/v1/characters/{char_id}")
async def get_character(char_id: str):
    chars = _load_characters()
    if char_id in chars: return chars[char_id]
    raise HTTPException(status_code=404, detail="角色未找到")

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 17860
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info", access_log=False)
