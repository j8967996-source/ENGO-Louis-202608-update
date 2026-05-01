import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 只在實際用到的時候才載入特定 icon / 函式，省 RAM 與啟動時間
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "date-fns",
      "@dnd-kit/core",
      "@dnd-kit/sortable",
      "@dnd-kit/utilities",
    ],
  },
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;
