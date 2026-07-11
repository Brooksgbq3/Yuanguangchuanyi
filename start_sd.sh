#!/bin/bash
# 启动 SD 服务并过滤 MallocStackLogging 噪音
cd "$(dirname "$0")"
exec python3 sd_server.py "$@" 2>&1 | grep -v "MallocStackLogging"
