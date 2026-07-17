# Docs MCP Server — 产品演示幻灯片

## 打开

```bash
cd docs-mcp-server
python3 -m http.server 8765
# → http://127.0.0.1:8765/ppt/index.html
```

**可选 — 每页「演讲 / 停止」语音讲解**（Edge TTS 晓伊 · 20 岁年轻女声）：

```bash
pip install edge-tts
python3 ppt/tts-proxy.py   # → http://127.0.0.1:8896
```

## 操作

| 按键 / 操作 | 功能 |
|-------------|------|
| 每页「演讲」 | 从当前页开始讲解；同步高亮、聚光灯、流程动画与底部字幕 |
| 每页「停止」 | 停止讲解并清除引导效果 |
| `→` / `空格` | 下一页 |
| `←` | 上一页 |
| 点击图片 | 放大查看 |
| `Esc` | 关闭放大 |

## 幻灯片目录

1. **使用 — 选中并捕获**（GIF · Live Demo）
2. **效果 — 智能体精准读取**（GIF · Live Demo）
3. 产品介绍（封面 · [GitHub 开源](https://github.com/jsCanvas/docs-mcp-server)）
4. 痛点对比
5. 系统架构（流程图）
6. Chrome 扩展使用（截图可放大）
7. HTML 快照优势
8. MCP 接入（截图可放大）
9. 端到端工作流
10. 快速开始
11. 总结
