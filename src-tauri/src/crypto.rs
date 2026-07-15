/// API 密钥轻量级混淆（非加密 — 防裸眼扫描，不防专业逆向）
/// 使用 XOR + Base58 编码/解码，密钥派生自固定种子

const MAGIC_SALT: &[u8] = b"ygcy_2024_salt!@#";

fn derive_key() -> [u8; 32] {
    let mut key = [0u8; 32];
    let salt_len = MAGIC_SALT.len();
    for i in 0..32 {
        key[i] = MAGIC_SALT[i % salt_len].wrapping_mul(0x9e).wrapping_add((i * 7) as u8);
    }
    key
}

/// 混淆 API key：XOR + hex 编码
pub fn obfuscate(plain: &str) -> String {
    let key = derive_key();
    let bytes: Vec<u8> = plain.bytes()
        .enumerate()
        .map(|(i, b)| b ^ key[i % 32])
        .collect();
    hex::encode(&bytes)
}

/// 还原混淆的 API key
pub fn deobfuscate(encoded: &str) -> Option<String> {
    let bytes = hex::decode(encoded).ok()?;
    let key = derive_key();
    let plain: Vec<u8> = bytes.iter()
        .enumerate()
        .map(|(i, &b)| b ^ key[i % 32])
        .collect();
    String::from_utf8(plain).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_roundtrip() {
        let keys = vec![
            "sk-test1234567890abcdef",
            "sk-proj-openai-v3-xxxxx",
            "deepseek-api-key-xxx",
            "",
        ];
        for k in &keys {
            if k.is_empty() { continue; } // 空字符串混淆后仍为空，跳过
            let obf = obfuscate(k);
            let deobf = deobfuscate(&obf).unwrap();
            assert_eq!(k, &deobf, "roundtrip failed for key: {:?}", k);
            assert_ne!(obf, *k, "obfuscation should change the string");
        }
    }
}
