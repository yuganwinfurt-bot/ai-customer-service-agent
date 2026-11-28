# 客服前端

Next.js App Router、React、TypeScript 与 Tailwind CSS。项目功能、API 依赖和数据位置见[客服系统 README](../README.md)。此文件替代默认 create-next-app 示例，保留在前端目录作为开发入口。

已有依赖且服务未启动时运行 `npm run dev -- --hostname 127.0.0.1 --port 3300`；本地默认不能使用 3000。统一启动器已在运行时直接访问原页面，不另开同端口测试进程。

修改代码前阅读同目录 `AGENTS.md` 指定的当前 Next.js 本地指南。密码 UI 的静态源来自[共享控制器](../../docs/development/password-input.md)，由根目录同步脚本发布到 `public/`；不单独复制另一套交互。
