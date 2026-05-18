#!/bin/bash
# Run these cells in Google Colab one by one

# ── Cell 1: Install Bun ────────────────────────────────────────────────────
curl -fsSL https://bun.sh/install | bash
export BUN_INSTALL="$HOME/.bun"
export PATH="$BUN_INSTALL/bin:$PATH"
bun --version

# ── Cell 2: Clone your repo ────────────────────────────────────────────────
# Replace with your actual GitHub repo URL
git clone https://github.com/YOUR_USERNAME/YOUR_REPO_NAME.git
cd YOUR_REPO_NAME

# ── Cell 3: Install dependencies ───────────────────────────────────────────
bun install

# ── Cell 4: Set your session token (paste your real token here) ────────────
echo "SESSION_TOKEN=80dc414810b6cd2fd7e6384a139510bbc30393de43870cc400e417cde2354264" > .env
echo "API_BASE_URL=http://185.190.142.81/api/user/history" >> .env

# ── Cell 5: Run the script ─────────────────────────────────────────────────
export BUN_INSTALL="$HOME/.bun"
export PATH="$BUN_INSTALL/bin:$PATH"
cd YOUR_REPO_NAME
bun index.js

# ── Cell 6 (optional): Run with debug output ───────────────────────────────
bun index.js --debug

# ── Cell 7: Download saved JSON files from Colab to your machine ───────────
# Run this in a Python cell in Colab:
# from google.colab import files
# files.download('otp_success_2026-05-19.json')
# files.download('otp_all_2026-05-19.json')
