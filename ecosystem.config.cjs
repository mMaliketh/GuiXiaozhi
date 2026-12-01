module.exports = {
  apps: [{
    name: "fangge-agent-studio",
    script: "./server.mjs",
    cwd: "/home/admin/webapp/数智辅导员智能体/app",
    interpreter: "/usr/bin/node",
    interpreter_args: "--experimental-modules --no-warnings",
    env: { PORT: "3000", NODE_ENV: "production" },
    autorestart: true,
    max_restarts: 10,
    restart_delay: 2000,
    merge_logs: true,
    log_date_format: "YYYY-MM-DD HH:mm:ss Z",
    wait_ready: true,
    listen_timeout: 10000
  }]
};
