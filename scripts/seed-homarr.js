// seed.js
const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();
const { v4: uuidv4 } = require('uuid');

const SOURCE_PATH = "/srv/homelab/apps/dashboard/site/app.js";
const DB_PATH = "/srv/homelab/data/homarr/db/db.sqlite";

function extractLiteral(source, startToken, endToken) {
  const start = source.indexOf(startToken);
  if (start === -1) throw new Error(`Token not found: ${startToken}`);
  const fromStart = source.slice(start + startToken.length);
  const end = fromStart.indexOf(endToken);
  if (end === -1) throw new Error(`End token not found for ${startToken}`);
  return fromStart.slice(0, end).trim().replace(/;$/, "");
}

function loadDashboardSource() {
  const source = fs.readFileSync(SOURCE_PATH, "utf8");
  const endpoint = (label, value, scope, href = null) => ({ label, value, scope, href });
  
  // Use a simple evaluator for the app.js syntax
  const dashboardLiteral = extractLiteral(source, "const dashboardData = ", "\n\nconst surfaceLabels");
  const dashboardData = (new Function('endpoint', `return ${dashboardLiteral}`))((label, value, scope, href=null) => ({label, value, scope, href}));
  
  return dashboardData;
}

const serviceIcons = {
  dashboard: "hl-dashy", cockpit: "hl-cockpit", desktop: "fas fa-desktop", "host-terminal": "fas fa-terminal",
  "ssh-host": "fas fa-network-wired", portainer: "hl-portainer", openclaw: "fas fa-robot", filebrowser: "hl-filebrowser",
  hedgedoc: "hl-hedgedoc", pgadmin: "hl-pgadmin", adminer: "hl-adminer", "mongo-express": "hl-mongo-express",
  redisinsight: "hl-redis", rabbitmq: "hl-rabbitmq", "minio-console": "hl-minio", "minio-api": "hl-minio",
  "localstack-console": "hl-localstack", "localstack-api": "hl-localstack", postgres: "hl-postgresql",
  mysql: "hl-mysql", mongo: "hl-mongodb", redis: "hl-redis", qdrant: "hl-qdrant", "hedgedoc-db": "hl-postgresql",
  n8n: "hl-n8n", "open-webui": "hl-open-webui", comfyui: "hl-comfyui", "whisper-asr": "fas fa-microphone",
  "openai-edge-tts": "fas fa-volume-up", ollama: "hl-ollama", grafana: "hl-grafana", prometheus: "hl-prometheus",
  cadvisor: "hl-cadvisor", "node-exporter": "hl-prometheus", guacd: "fas fa-plug", cloudflared: "hl-cloudflare",
  tailscale: "hl-tailscale", "grafana-residual": "fas fa-exclamation-triangle", "tts-residual": "fas fa-exclamation-triangle"
};

function buildDescription(service) {
  let notes = service.summary;
  if(service.auth && service.auth !== 'sem login' && service.auth !== 'sem auth') {
    notes += ` — Auth: ${service.auth}`;
  }
  return notes.length > 200 ? notes.substring(0, 197) + '...' : notes;
}

function getIconUrl(serviceId) {
  const icon = serviceIcons[serviceId] || 'fas fa-server';
  if (icon.startsWith('hl-')) return `https://cdn.jsdelivr.net/gh/walkxcode/dashboard-icons/png/${icon.replace('hl-','')}.png`;
  return ''; // fallback to fontawesome or empty
}

function findHref(service) {
  let pub = service.endpoints.find(e => e.scope === 'public' && e.value && e.value.startsWith('http'));
  if (pub) return pub.href || pub.value;
  let loc = service.endpoints.find(e => e.value && e.value.startsWith('http://127.0.0.1'));
  if (loc) return loc.value;
  return null;
}

const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
  console.log("Starting seed process...");
  
  // Find or Create board
  db.get("SELECT id FROM board WHERE name = 'Homelab'", (err, row) => {
    let boardId;
    if (row) {
      boardId = row.id;
      console.log("Found existing board:", boardId);
      // Clean up existing layout/items for this board to run clean
      db.run("DELETE FROM item_layout WHERE item_id IN (SELECT id FROM item WHERE board_id = ?)", [boardId]);
      db.run("DELETE FROM item WHERE board_id = ?", [boardId]);
      db.run("DELETE FROM section_layout WHERE section_id IN (SELECT id FROM section WHERE board_id = ?)", [boardId]);
      db.run("DELETE FROM section WHERE board_id = ?", [boardId]);
      // App table isn't tied directly to board, but we'll clear it just to be safe
      db.run("DELETE FROM app");
    } else {
      boardId = uuidv4();
      db.run(`INSERT INTO board (id, name, is_public, primary_color, secondary_color) VALUES (?, 'Homelab', 1, '#228be6', '#fa5252')`, [boardId]);
      console.log("Created new board:", boardId);
      db.run("DELETE FROM app");
    }

    // Read our apps
    const data = loadDashboardSource();
    let services = data.services;
    
    // Create Main Section
    const sectionId = uuidv4();
    db.run(`INSERT INTO section (id, board_id, kind, name, options) VALUES (?, ?, 'empty', 'Homelab Services', '{"json":{}}')`, [sectionId, boardId]);
    
    const layoutId = uuidv4();
    db.run(`INSERT INTO layout (id, board_id, name, column_count) VALUES (?, ?, 'default', 10)`, [layoutId, boardId]);
    db.run(`INSERT INTO section_layout (section_id, layout_id, x_offset, y_offset, width, height) VALUES (?, ?, 0, 0, 10, 100)`, [sectionId, layoutId]);
    
    let x = 0;
    let y = 0;

    services.forEach((s) => {
      const href = findHref(s);
      if (!href) return;

      const appId = uuidv4();
      const name = s.name;
      const desc = buildDescription(s);
      const iconUrl = getIconUrl(s.id);
      
      db.run(
        `INSERT INTO app (id, name, description, icon_url, href) VALUES (?, ?, ?, ?, ?)`,
        [appId, name, desc, iconUrl, href]
      );

      const itemId = uuidv4();
      const itemOptions = JSON.stringify({json: {appId}});
      db.run(
        `INSERT INTO item (id, board_id, kind, options) VALUES (?, ?, 'app', ?)`,
        [itemId, boardId, itemOptions]
      );

      db.run(
        `INSERT INTO item_layout (item_id, section_id, layout_id, x_offset, y_offset, width, height) VALUES (?, ?, ?, ?, ?, 2, 2)`,
        [itemId, sectionId, layoutId, x, y]
      );

      x += 2;
      if (x >= 10) {
        x = 0;
        y += 2;
      }
    });

    console.log("Complete. Check the DB.");
  });
});

