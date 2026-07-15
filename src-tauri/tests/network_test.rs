/// 验证 generate_local_sd 中 call_sd_via_tcp 的局域网兼容性问题
/// 
/// 问题：SocketAddr 解析器不支持主机名/域名，只能解析 IPv4/IPv6 地址
/// 如果用户设置了 sd_path = "http://192.168.1.100:17860"，那么：
///   1. trim_start_matches("http://") → "192.168.1.100:17860"
///   2. parse::<SocketAddr>() → Ok(192.168.1.100:17860)
///   这个能工作。
///
/// 但如果 sd_path 来自局域网发现（域名形式或 localhost 已展开），
/// 或者用户手动输入了 "127.0.0.1:17860"（无 http://）：
///   1. trim_start_matches("http://") → "127.0.0.1:17860"（不变）
///   2. parse::<SocketAddr>() → Ok(127.0.0.1:17860)
///   这个也能工作。
///
/// 但如果用户从局域网发现得到了主机名（如 "ygcy-server.local:17860"）：
///   1. trim_start_matches("http://") → "ygcy-server.local:17860"
///   2. parse::<SocketAddr>() → Err ❌ 因为 SocketAddr 不支持 DNS 解析！
///
/// 这就是问题所在。UDP 广播发现返回的是机器 hostname，而 SocketAddr 无法解析主机名。
/// 应该改用 TcpStream::connect() 接受 &str 形式（它会内部做 DNS 解析），而不是
/// SocketAddr::parse()。
#[test]
fn test_call_sd_via_tcp_supports_hostname() {
    // 模拟局域网发现场景：sd_path 可能是 hostname:port
    let sd_urls = vec![
        "http://127.0.0.1:17860",
        "http://192.168.1.100:17860",
        "127.0.0.1:17860",               // 无 http:// 前缀
        "ygcy-server.local:17860",       // 主机名形式 ❌ 会失败
    ];

    for url in &sd_urls {
        let host_port = url
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .trim_end_matches('/')
            .to_string();
        
        let result: Result<std::net::SocketAddr, _> = host_port.parse();
        println!("url={:30} -> host_port={:30} -> SocketAddr: {:?}", url, host_port, result);
        
        // 使用 TcpStream::connect（会 DNS 解析）替代 SocketAddr::parse
        let via_connect = std::net::TcpStream::connect(&host_port);
        println!("  TcpStream::connect: {:?}", via_connect.as_ref().map(|_| "ok").unwrap_or(&"err"));
    }
}
