#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const prebuilds = path.join(root, "node_modules", "node-pty", "prebuilds");

if (!fs.existsSync(prebuilds)) {
  process.exit(0);
}

for (const platformDir of fs.readdirSync(prebuilds)) {
  const helper = path.join(prebuilds, platformDir, "spawn-helper");
  if (!fs.existsSync(helper)) continue;
  const stat = fs.statSync(helper);
  fs.chmodSync(helper, stat.mode | 0o755);
}

