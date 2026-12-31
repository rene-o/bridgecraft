"""Starts the browser playtest, test/playtest.js, with the same arguments (needs Node and Playwright for Node).

  npm install -g playwright && npx playwright install --with-deps chromium webkit
  python3 test/playtest.py OUT_DIR [chromium|webkit] [level ids, comma separated]
"""
import os, subprocess, sys

env = dict(os.environ)
modules = subprocess.run(['npm', 'root', '-g'], capture_output=True, text=True).stdout.strip()
env['NODE_PATH'] = os.pathsep.join(p for p in (env.get('NODE_PATH'), modules) if p)
script = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'playtest.js')
sys.exit(subprocess.run(['node', script] + sys.argv[1:], env=env).returncode)
