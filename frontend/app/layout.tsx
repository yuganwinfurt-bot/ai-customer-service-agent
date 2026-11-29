import type { Metadata } from "next";
import Script from "next/script";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import AppShell from "@/components/AppShell";

export const metadata: Metadata = {
  title: "客服工单系统",
  description: "AI 客服工单处理与知识库管理平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full bg-[#f4f6f9]">
        <AuthProvider><AppShell>{children}</AppShell></AuthProvider>
        <Script src={`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/password-input.js?v=20261127-2`} strategy="afterInteractive" />
      </body>
    </html>
  );
}
