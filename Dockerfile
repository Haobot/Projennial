# Projennial · 年轮 — CloudBase 云托管（CloudRun）镜像
# 只跑「用户反馈」HTTP 服务（cloudbase/feedback-http/index.js）；它同时也能作为 CloudBase HTTP 云函数运行。
# 云托管平台按服务配置的端口 80 注入 PORT；CloudBase SDK 在云托管里自动读取临时凭证，无需 API Key。
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production \
    TCB_ENV=vibesounds-d7gchju7g350a512b \
    TCB_ENV_ID=vibesounds-d7gchju7g350a512b \
    CLOUDBASE_ENV_ID=vibesounds-d7gchju7g350a512b \
    FEEDBACK_PORT=80

COPY cloudbase/feedback-http/package.json cloudbase/feedback-http/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY cloudbase/feedback-http/index.js ./
EXPOSE 80
CMD ["node", "index.js"]
