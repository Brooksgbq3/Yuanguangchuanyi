use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub mod storyboard;

/// 统一的图片生成请求格式
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerateRequest {
    pub prompt: String,
    pub negative_prompt: Option<String>,
    pub model: String,            // midjourney / jimeng / sd / flux / doubao / dalle
    pub style: Option<String>,     // 风格预设名（对应 mj_suffixes）
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub count: Option<u32>,
    pub reference_image: Option<String>,  // 图生图参考图路径
    pub extra_params: Option<HashMap<String, String>>,  // 模型特有参数
}

/// 统一的生成结果
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerateResponse {
    pub success: bool,
    pub images: Vec<String>,       // 生成的图片 URL 或本地路径
    pub task_id: Option<String>,   // 异步任务 ID（用于轮询进度）
    pub error: Option<String>,
}

/// 分镜专用请求
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoryboardFrame {
    pub id: String,
    pub prompt: String,             // 提示词（已翻译成英文）
    pub original_prompt: String,    // 原始中文
    pub character_refs: Vec<String>, // 角色名称列表
    pub style: Option<String>,       // 风格预设
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub image_path: Option<String>,  // 生成的图片路径
    pub status: String,              // pending / generating / done / failed
}

/// 各平台的 API 实现
pub mod providers {
    use super::*;
    use anyhow::{Result, anyhow};

    // ─── 即梦 AI（字节跳动，默认） ───
    pub async fn jimeng_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .post("https://open.jimeng.cn/api/v1/images/generations")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "model": "jimeng-2.0",
                "prompt": req.prompt,
                "negative_prompt": req.negative_prompt.clone().unwrap_or_default(),
                "n": req.count.unwrap_or(1),
                "size": format!("{}x{}", req.width.unwrap_or(1024), req.height.unwrap_or(1024)),
                "style": req.style.clone().unwrap_or("auto".to_string()),
            }))
            .send()
            .await
            .map_err(|e| anyhow!("即梦 API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await
            .map_err(|e| anyhow!("即梦 API 解析失败: {}", e))?;

        let task_id = result["data"]["task_id"].as_str().map(String::from);
        let images: Vec<String> = result["data"]["image_urls"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: !images.is_empty() || task_id.is_some(),
            images,
            task_id,
            error: None,
        })
    }

    /// 即梦任务轮询
    pub async fn jimeng_poll(api_key: &str, task_id: &str) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .get(format!("https://open.jimeng.cn/api/v1/tasks/{}", task_id))
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await?;

        let result: serde_json::Value = resp.json().await?;
        let status = result["data"]["status"].as_str().unwrap_or("unknown");
        let images: Vec<String> = result["data"]["image_urls"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: status == "succeeded",
            images,
            task_id: Some(task_id.to_string()),
            error: if status == "failed" { result["data"]["error"].as_str().map(String::from) } else { None },
        })
    }

    // ─── Midjourney（通过 API 代理） ───
    pub async fn midjourney_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        // 构造完整的 MJ 提示词（包含风格后缀）
        let full_prompt = build_mj_prompt(req);
        let resp = client
            .post("https://api.aibh.site/mj/v2/imagine")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "prompt": full_prompt,
                "width": req.width.unwrap_or(1024),
                "height": req.height.unwrap_or(1024),
            }))
            .send()
            .await
            .map_err(|e| anyhow!("MJ API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await?;
        let task_id = result["result"].as_str().map(String::from);
        let images: Vec<String> = result["image_url"]
            .as_str()
            .map(|u| vec![u.to_string()])
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: result.get("code").and_then(|c| c.as_i64()) == Some(0),
            images,
            task_id,
            error: result.get("description").and_then(|d| d.as_str().map(String::from)),
        })
    }

    /// 构造 MJ 风格提示词
    fn build_mj_prompt(req: &GenerateRequest) -> String {
        let mut parts = vec![req.prompt.clone()];
        // 如果有风格预设，从 mj_suffixes 读取后缀
        if let Some(ref style) = req.style {
            // 从存储的 mj_suffixes.json 读取风格后缀
            let raw = crate::api::storyboard::load_style_presets();
            if let Some(preset) = raw.iter().find(|p| p.name == *style) {
                if !preset.style_prompt.is_empty() {
                    parts.push(preset.style_prompt.clone());
                }
                if !preset.mj_command.is_empty() {
                    parts.push(preset.mj_command.clone());
                }
            }
        }
        // 负面提示词
        if let Some(ref neg) = req.negative_prompt {
            if !neg.is_empty() {
                parts.push(format!("--no {}", neg));
            }
        }
        // 参考图
        if let Some(ref ref_img) = req.reference_image {
            parts.push(format!("--sref {}", ref_img));
        }
        parts.join(" ")
    }

    pub async fn midjourney_poll(api_key: &str, task_id: &str) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .get(format!("https://api.aibh.site/mj/v2/status/{}", task_id))
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await?;

        let result: serde_json::Value = resp.json().await?;
        let status = result["status"].as_str().unwrap_or("unknown");
        let images: Vec<String> = result["image_url"]
            .as_str()
            .map(|u| vec![u.to_string()])
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: status == "finished",
            images,
            task_id: Some(task_id.to_string()),
            error: None,
        })
    }

    // ─── Stable Diffusion (Stability AI API) ───
    pub async fn sd_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .post("https://api.stability.ai/v1/generation/text-to-image")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "text_prompts": [
                    {"text": req.prompt, "weight": 1.0},
                    {"text": req.negative_prompt.clone().unwrap_or_default(), "weight": -1.0}
                ],
                "cfg_scale": 7,
                "height": req.height.unwrap_or(1024),
                "width": req.width.unwrap_or(1024),
                "samples": req.count.unwrap_or(1),
                "steps": 30,
            }))
            .send()
            .await
            .map_err(|e| anyhow!("SD API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await?;
        let images: Vec<String> = result["artifacts"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|item| item["base64"].as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: !images.is_empty(),
            images,
            task_id: None,
            error: None,
        })
    }

    // ─── Flux（通过 Replicate） ───
    pub async fn flux_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .post("https://api.replicate.com/v1/predictions")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "version": "black-forest-labs/flux.1-schnell",
                "input": {
                    "prompt": req.prompt,
                    "negative_prompt": req.negative_prompt.clone().unwrap_or_default(),
                    "width": req.width.unwrap_or(1024),
                    "height": req.height.unwrap_or(1024),
                    "num_outputs": req.count.unwrap_or(1),
                }
            }))
            .send()
            .await
            .map_err(|e| anyhow!("Flux API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await?;
        let task_id = result["id"].as_str().map(String::from);

        Ok(GenerateResponse {
            success: true,
            images: vec![],
            task_id,
            error: None,
        })
    }

    pub async fn flux_poll(api_key: &str, task_id: &str) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .get(format!("https://api.replicate.com/v1/predictions/{}", task_id))
            .header("Authorization", format!("Bearer {}", api_key))
            .send()
            .await?;

        let result: serde_json::Value = resp.json().await?;
        let status = result["status"].as_str().unwrap_or("unknown");
        let images: Vec<String> = result["output"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: status == "succeeded",
            images,
            task_id: Some(task_id.to_string()),
            error: None,
        })
    }

    // ─── 豆包 / 火山引擎 ───
    pub async fn doubao_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let resp = client
            .post("https://ark.cn-beijing.volces.com/api/v1/images/generations")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "model": "doubao-1.5-pro-32k",
                "prompt": req.prompt,
                "n": req.count.unwrap_or(1),
                "size": format!("{}x{}", req.width.unwrap_or(1024), req.height.unwrap_or(1024)),
            }))
            .send()
            .await
            .map_err(|e| anyhow!("豆包 API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await?;
        let images: Vec<String> = result["data"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|item| item["url"].as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: !images.is_empty(),
            images,
            task_id: None,
            error: None,
        })
    }

    // ─── DALL-E 3 (OpenAI 格式) ───
    pub async fn dalle_generate(api_key: &str, req: &GenerateRequest) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let size = format!("{}x{}", req.width.unwrap_or(1024), req.height.unwrap_or(1024));
        let resp = client
            .post("https://api.openai.com/v1/images/generations")
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "model": "dall-e-3",
                "prompt": req.prompt,
                "n": req.count.unwrap_or(1),
                "size": size,
            }))
            .send()
            .await
            .map_err(|e| anyhow!("DALL-E API 请求失败: {}", e))?;

        let result: serde_json::Value = resp.json().await?;
        let images: Vec<String> = result["data"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|item| item["url"].as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: !images.is_empty(),
            images,
            task_id: None,
            error: None,
        })
    }

    // ─── OpenAI 兼容格式（通用适配层） ───
    // 任何兼容 OpenAI 格式的 API 都可以用这个
    pub async fn openai_compat_generate(
        api_base: &str,
        api_key: &str,
        model: &str,
        req: &GenerateRequest,
    ) -> Result<GenerateResponse> {
        let client = reqwest::Client::new();
        let size = format!("{}x{}", req.width.unwrap_or(1024), req.height.unwrap_or(1024));
        let url = format!("{}/v1/images/generations", api_base.trim_end_matches('/'));
        let resp = client
            .post(&url)
            .header("Authorization", format!("Bearer {}", api_key))
            .json(&serde_json::json!({
                "model": model,
                "prompt": req.prompt,
                "n": req.count.unwrap_or(1),
                "size": size,
            }))
            .send()
            .await?;

        let result: serde_json::Value = resp.json().await?;
        let images: Vec<String> = result["data"]
            .as_array()
            .map(|arr| arr.iter().filter_map(|item| item["url"].as_str().map(String::from)).collect())
            .unwrap_or_default();

        Ok(GenerateResponse {
            success: !images.is_empty(),
            images,
            task_id: None,
            error: None,
        })
    }

    /// 根据模型名选择对应生成器
    pub async fn dispatch(
        model: &str,
        api_key: &str,
        req: &GenerateRequest,
        extra_endpoint: Option<&str>,
    ) -> Result<GenerateResponse> {
        match model {
            "jimeng" => jimeng_generate(api_key, req).await,
            "midjourney" | "mj" => midjourney_generate(api_key, req).await,
            "sd" | "stable-diffusion" => sd_generate(api_key, req).await,
            "flux" => flux_generate(api_key, req).await,
            "doubao" => doubao_generate(api_key, req).await,
            "dalle" | "dall-e" => dalle_generate(api_key, req).await,
            // OpenAI 兼容格式：需要提供额外的 endpoint
            _ if extra_endpoint.is_some() => {
                openai_compat_generate(extra_endpoint.unwrap(), api_key, model, req).await
            }
            _ => Err(anyhow!("不支持的模型: {}", model)),
        }
    }

    /// 轮询异步任务状态
    pub async fn poll(
        model: &str,
        api_key: &str,
        task_id: &str,
    ) -> Result<GenerateResponse> {
        match model {
            "jimeng" => jimeng_poll(api_key, task_id).await,
            "midjourney" | "mj" => midjourney_poll(api_key, task_id).await,
            "flux" => flux_poll(api_key, task_id).await,
            _ => Err(anyhow!("模型 {} 不支持轮询", model)),
        }
    }
}
