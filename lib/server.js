const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 13370; // Checkpoint default sync port
const STATE_FILE = path.join(os.tmpdir(), 'checkpoint-browser-state.json');

function startServer() {
  const server = http.createServer((req, res) => {
    // Enable CORS for the extension
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'POST' && req.url === '/api/browser/state') {
      let body = '';
      req.on('data', chunk => { body += chunk.toString(); });
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          fs.writeFileSync(STATE_FILE, JSON.stringify(data, null, 2));
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } catch (e) {
          res.writeHead(400);
          res.end('Invalid JSON');
        }
      });
    } else if (req.method === 'GET' && req.url === '/api/browser/state') {
      if (fs.existsSync(STATE_FILE)) {
        const data = fs.readFileSync(STATE_FILE, 'utf8');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(data);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tabs: [] }));
      }
    } else {
      res.writeHead(404);
      res.end('Not Found');
    }
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Checkpoint Sync Server running at http://127.0.0.1:${PORT}`);
  });
}

function getBrowserState() {
  if (fs.existsSync(STATE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch (e) {
      return { tabs: [] };
    }
  }
  return { tabs: [] };
}

module.exports = { startServer, getBrowserState };
