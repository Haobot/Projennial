# Projennial · 年轮 — CloudBase 云托管（CloudRun）镜像
# 只跑「用户反馈」HTTP 服务（cloudbase/feedback-http/index.js）；它同时也能作为 CloudBase HTTP 云函数运行。
# 平台端口 80；实测 CloudRun 不会自动带 CloudBase 凭证，需在服务配置「API Key 设置」注入 CLOUDBASE_APIKEY。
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
COPY cloudbase/feedback-http/admin.html cloudbase/feedback-http/admin.css cloudbase/feedback-http/admin-theme.css cloudbase/feedback-http/admin.js cloudbase/feedback-http/admin-icon.svg ./
EXPOSE 80
CMD ["node", "index.js"]
