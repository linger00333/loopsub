# LoopSub 云端代理（可选）

把真实 LLM Key 放在服务器上，插件里只填可撤销的访问令牌。
适合：自己多设备用、给朋友/用户用、不想让用户自己申请 Key。

## 部署（Cloudflare Workers，免费额度足够个人用）

1. 注册 Cloudflare，安装 wrangler：`npm i -g wrangler`，`wrangler login`
2. 在本目录：`wrangler secret put UPSTREAM_KEY`（填 DeepSeek 等真实 Key）
3. `wrangler secret put ACCESS_TOKENS`（自己编一个长随机串，多人用逗号分隔）
4. `wrangler deploy`，得到 `https://loopsub-proxy.<你的子域>.workers.dev`
5. 插件「AI 设置」选自定义：Base URL 填 `https://loopsub-proxy.<你的子域>.workers.dev/v1`，
   模型名随便填（服务器会强制用 UPSTREAM_MODEL），API Key 填你的访问令牌

## 防滥用

- 访问令牌可随时在服务器端更换/撤销，泄露了不影响真实 Key
- 可选绑定 KV 做每令牌每日次数上限（DAILY_CAP，默认 200 次/天）
- 服务器强制模型和 max_tokens，用户改不了，成本可控

## 成本估算

一次点词解释约 500-800 token。DeepSeek 价格下约几厘钱/次；
每天点 100 个词约几毛钱。Workers 免费额度每天 10 万请求，个人用不花钱。
