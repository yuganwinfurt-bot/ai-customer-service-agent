# 智能客服工单系统

面向电商售后的客服工作台，使用 Next.js 16、React 19、TypeScript、FastAPI、SQLAlchemy 与 SQLite。认证复用电商工作人员账号，业务工单与商城售后通过受保护接口联动。

## 功能与边界

- 咨询、售后工单、消息历史、AI 分析与回复、人工接待及批量处理入口。
- 工作台复用双栏会话组件，列表、聊天和资料独立滚动，支持真实历史返回。
- 通知未读、单条和全部已读、工作人员收据隔离。
- 消息幂等标识、待送队列、失败重试；未送达的回复不会冒充发送成功。
- 售后同意、拒绝、完成和真实商城状态同步；结束聊天不关闭售后申请。
- 启用知识条目和匿名统计增量同步至管理员可见的“客服工单系统”知识库。

AI 自动接待不等于审核通过或退款到账。首次欢迎语有超时降级，会明确作为系统接待；普通咨询可调用 Agent 当前已发布的真实模型。客服 SQLite 只保存工作台资料，交易数据库仍由电商后端持有。

## 启动与依赖

需要先配置电商 API **8001** 的工作人员认证和业务桥接；Agent **8020** 提供共享模型，可选 RAG API **8000** 提供知识同步与检索。

首次依据 backend/.env.example 填写 ECOMMERCE_BASE_URL、ECOMMERCE_BRIDGE_TOKEN、AGENT_SERVICE_URL、RAG_BASE_URL 及集成令牌。不要覆盖现有 .env 或 tickets.db。后端数据库可用 SUPPORT_DATABASE_URL 指向自用 SQLite 路径。

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8002
```

另开终端：

```powershell
cd frontend
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3300
```

Python 与 Node 依赖按 requirements.txt、package.json 和锁文件安装。仓库不附工作人员密码，登录页只读取后端明确公开的演示凭据。

## 结构

| 位置 | 职责 |
|---|---|
| frontend/components/AppShell、SupportWorkspace | 公共布局、工作台及导航 |
| frontend/app/agent、tickets | 客服助手、工单和处理页面 |
| backend/services/ecommerce_integration.py | 电商会话、工单与售后同步 |
| backend/services/delivery_queue.py | 待送队列及重试 |
| backend/services/agent_model_bridge.py | 模型接待与回复 |
| backend/services/support_notifications.py | 通知与已读收据 |
| backend/services/rag_integration.py | 脱敏快照、增量同步进度 |

共享模型的选中状态位于 Agent 进程内存，重启后需要管理员重新打开控制台发布；不把 API Key 写入客服数据库。客服 RAG 知识库为 staff 权限，游客不能因本机访问而自动读取。

## 检查

```powershell
# backend，使用独立 SQLite、集成测试服务和端口
python -m pytest tests -q
# frontend
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
```

当前后端 12 项测试及真实“商城售后 → AI → 人工 → 审批 → 商城消息”链路通过。前端公共密码资源已包含；Linux 路径前缀通过 NEXT_PUBLIC_BASE_PATH 配合实际代理配置，不能直接套用本地端口。

![商城侧真实售后沟通联动，隔离数据](https://raw.githubusercontent.com/yuganwinfurt-bot/one-project/main/assets/store-support.png)

[电商后端](https://github.com/yuganwinfurt-bot/ecommerce-analysis-platform) · [Agent](https://github.com/yuganwinfurt-bot/yugan-agent) · [RAG](https://github.com/yuganwinfurt-bot/rag-assistant)
