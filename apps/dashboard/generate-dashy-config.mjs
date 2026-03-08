#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = "/srv/homelab/apps/dashboard";
const SOURCE_PATH = path.join(ROOT, "site", "app.js");
const OUTPUT_PATH = path.join(ROOT, "dashy", "conf.yml");

const DASHBOARD_URL = "https://dashboard.homelab.example.com";
const DESKTOP_URL = "https://desktop.homelab.example.com";
const TERMINAL_URL = "https://terminal.homelab.example.com";

const groupIcons = {
  quick: "fas fa-bolt",
  access: "fas fa-th-large",
  data: "fas fa-database",
  automation: "fas fa-robot",
  monitoring: "fas fa-tachometer-alt",
  internal: "fas fa-cogs",
  guides: "fas fa-book-open"
};

const serviceIcons = {
  dashboard: "hl-dashy",
  cockpit: "hl-cockpit",
  desktop: "fas fa-desktop",
  "host-terminal": "fas fa-terminal",
  "ssh-host": "fas fa-network-wired",
  portainer: "hl-portainer",
  openclaw: "fas fa-robot",
  filebrowser: "hl-filebrowser",
  hedgedoc: "hl-hedgedoc",
  pgadmin: "hl-pgadmin",
  adminer: "hl-adminer",
  "mongo-express": "hl-mongo-express",
  redisinsight: "hl-redis",
  rabbitmq: "hl-rabbitmq",
  "minio-console": "hl-minio",
  "minio-api": "hl-minio",
  "localstack-console": "hl-localstack",
  "localstack-api": "hl-localstack",
  postgres: "hl-postgresql",
  mysql: "hl-mysql",
  mongo: "hl-mongodb",
  redis: "hl-redis",
  qdrant: "hl-qdrant",
  "hedgedoc-db": "hl-postgresql",
  n8n: "hl-n8n",
  "open-webui": "hl-open-webui",
  comfyui: "hl-comfyui",
  convex: "fas fa-server",
  "whisper-asr": "fas fa-microphone",
  "openai-edge-tts": "fas fa-volume-up",
  ollama: "hl-ollama",
  grafana: "hl-grafana",
  prometheus: "hl-prometheus",
  cadvisor: "hl-cadvisor",
  "node-exporter": "hl-prometheus",
  guacd: "fas fa-plug",
  cloudflared: "hl-cloudflare",
  tailscale: "hl-tailscale",
  "grafana-residual": "fas fa-exclamation-triangle",
  "tts-residual": "fas fa-exclamation-triangle"
};

const serviceOverrides = {
  dashboard: {
    name: "Dashy Dashboard",
    summary: "Hub operacional em Dashy com todos os dominios, atalhos, endpoints copy-ready e guias operacionais.",
    notes: [
      "Credenciais continuam fora da pagina e seguem centralizadas no inventario interno.",
      "Os endpoints locais ficam copy-ready; abra Desktop ou Terminal quando o servico nao for publicado."
    ]
  }
};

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
  const dashboardLiteral = extractLiteral(source, "const dashboardData = ", "\n\nconst surfaceLabels");
  const groupMetaLiteral = extractLiteral(source, "const groupMeta = ", "\n\nconst groupOrder");
  const groupOrderLiteral = extractLiteral(source, "const groupOrder = ", ";\n\nfunction endpoint");

  const dashboardData = vm.runInNewContext(`(${dashboardLiteral})`, { endpoint });
  const groupMeta = vm.runInNewContext(`(${groupMetaLiteral})`);
  const groupOrder = vm.runInNewContext(`(${groupOrderLiteral})`);

  return { dashboardData, groupMeta, groupOrder };
}

function isHttpUrl(value) {
  return /^https?:\/\//.test(value);
}

function isLocalHttp(value) {
  return /^https?:\/\/127\.0\.0\.1(?::\d+)?/.test(value);
}

function isPublishedHttpEndpoint(endpoint) {
  const value = endpoint.href || endpoint.value;
  return endpoint.scope === "public" && isHttpUrl(value);
}

function normalizeService(service) {
  return {
    ...service,
    ...(serviceOverrides[service.id] || {})
  };
}

function collapseWhitespace(value) {
  return value.replace(/\s+/g, " ").trim();
}

function truncate(value, max = 200) {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function buildServiceDescription(service) {
  const parts = [service.summary];

  // Add endpoint info inline
  const publicEndpoint = service.endpoints.find(isPublishedHttpEndpoint);
  const localEndpoints = service.endpoints.filter((e) => isLocalHttp(e.value));
  const protocolEndpoints = service.endpoints.filter((e) => !isHttpUrl(e.value) && !isLocalHttp(e.value));

  if (localEndpoints.length === 1) {
    parts.push(`Local: ${localEndpoints[0].value}`);
  } else if (localEndpoints.length > 1) {
    parts.push(`Local: ${localEndpoints.map((e) => e.value).join(" | ")}`);
  }

  if (protocolEndpoints.length) {
    parts.push(protocolEndpoints.map((e) => `${e.label}: ${e.value}`).join(" | "));
  }

  if (service.auth && !["sem login", "sem auth"].includes(service.auth)) {
    parts.push(`Auth: ${service.auth}.`);
  }

  return truncate(collapseWhitespace(parts.join(" — ")));
}

function buildGuideDescription(guide) {
  const parts = [guide.summary];
  if (guide.access) parts.push(`Acesso: ${guide.access}.`);
  if (guide.notes?.length) parts.push(guide.notes[0]);
  return truncate(collapseWhitespace(parts.join(" ")));
}

function iconForService(service) {
  if (serviceIcons[service.id]) return serviceIcons[service.id];
  if (service.tags?.includes("docker")) return "fab fa-docker";
  if (service.tags?.includes("db")) return "fas fa-database";
  if (service.tags?.includes("metrics")) return "fas fa-chart-line";
  if (service.tags?.includes("files")) return "fas fa-folder";
  if (service.tags?.includes("ai")) return "fas fa-brain";
  return "fas fa-circle-nodes";
}

function shouldPreferDesktop(service) {
  return service.endpoints.some((endpoint) => isLocalHttp(endpoint.value)) && service.surface.includes("ui");
}

function primaryActionForService(service) {
  if (service.id === "dashboard") {
    return { url: DASHBOARD_URL, target: "sametab" };
  }

  const publicHttp = service.endpoints.find(isPublishedHttpEndpoint);
  if (publicHttp) {
    return { url: publicHttp.href || publicHttp.value, target: "newtab" };
  }

  if (shouldPreferDesktop(service)) {
    return { url: DESKTOP_URL, target: "newtab" };
  }

  return { url: TERMINAL_URL, target: "newtab" };
}

function serviceItem(service) {
  const primary = primaryActionForService(service);

  return {
    title: service.name,
    description: buildServiceDescription(service),
    icon: iconForService(service),
    url: primary.url,
    target: primary.target,
    tags: Array.from(new Set([service.id, service.group, service.status, service.access, ...(service.tags || [])]))
  };
}

function endpointActionForGuide(guide) {
  if (isHttpUrl(guide.endpoint) && !isLocalHttp(guide.endpoint)) {
    return { url: guide.endpoint, target: "newtab" };
  }

  if (isLocalHttp(guide.endpoint)) {
    return { url: DESKTOP_URL, target: "newtab" };
  }

  return { url: TERMINAL_URL, target: "newtab" };
}

function guideSubItems(guide) {
  const items = [];

  if (guide.endpoint) {
    items.push({
      title: "Endpoint",
      description: guide.endpoint,
      icon: isHttpUrl(guide.endpoint) && !isLocalHttp(guide.endpoint) ? "fas fa-external-link-alt" : "fas fa-clipboard",
      url: isHttpUrl(guide.endpoint) && !isLocalHttp(guide.endpoint) ? guide.endpoint : guide.endpoint,
      target: isHttpUrl(guide.endpoint) && !isLocalHttp(guide.endpoint) ? "newtab" : "clipboard"
    });
  }

  guide.commands.forEach((command, index) => {
    items.push({
      title: `Copiar comando ${index + 1}`,
      description: truncate(command, 120),
      icon: "fas fa-clipboard",
      url: command,
      target: "clipboard"
    });
  });

  const primaryAction = endpointActionForGuide(guide);

  if (primaryAction.url !== TERMINAL_URL) {
    items.push({
      title: "Terminal do host",
      description: "Abrir shell do servidor para executar os comandos do guia.",
      icon: "fas fa-terminal",
      url: TERMINAL_URL,
      target: "newtab"
    });
  }

  if (isLocalHttp(guide.endpoint)) {
    items.push({
      title: "Desktop do host",
      description: "Abrir um browser no servidor para endpoints locais.",
      icon: "fas fa-display",
      url: DESKTOP_URL,
      target: "newtab"
    });
  }

  return items;
}

function guideIcon(guide, services) {
  const relatedService = services.find((service) => service.guideId === guide.id);
  return relatedService ? iconForService(relatedService) : "fas fa-book-open";
}

function guideItem(guide, services) {
  const primary = endpointActionForGuide(guide);
  const subItems = guideSubItems(guide);

  return {
    title: guide.title,
    description: buildGuideDescription(guide),
    icon: guideIcon(guide, services),
    url: primary.url,
    target: primary.target,
    tags: Array.from(new Set([guide.id, "guide", ...guide.title.toLowerCase().split(/\s+/)])),
    ...(subItems.length ? { subItems } : {})
  };
}

function sectionForServices(sectionName, sectionIcon, services, options = {}) {
  return {
    name: sectionName,
    icon: sectionIcon,
    displayData: {
      itemSize: options.itemSize || "medium",
      sectionLayout: "auto",
      ...(options.collapsed ? { collapsed: true } : {})
    },
    items: services.map(serviceItem)
  };
}

function toYaml(value, indent = 0) {
  const prefix = " ".repeat(indent);

  if (Array.isArray(value)) {
    if (!value.length) return `${prefix}[]`;
    return value
      .map((item) => {
        if (isScalar(item)) return `${prefix}- ${formatScalar(item)}`;
        const nested = toYaml(item, indent + 2);
        return `${prefix}-\n${nested}`;
      })
      .join("\n");
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, itemValue]) => itemValue !== undefined);
    if (!entries.length) return `${prefix}{}`;
    return entries
      .map(([key, itemValue]) => {
        if (isScalar(itemValue)) return `${prefix}${key}: ${formatScalar(itemValue)}`;
        if (Array.isArray(itemValue) && itemValue.length === 0) return `${prefix}${key}: []`;
        if (itemValue && typeof itemValue === "object" && !Array.isArray(itemValue) && Object.keys(itemValue).length === 0) {
          return `${prefix}${key}: {}`;
        }
        return `${prefix}${key}:\n${toYaml(itemValue, indent + 2)}`;
      })
      .join("\n");
  }

  return `${prefix}${formatScalar(value)}`;
}

function isScalar(value) {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function formatScalar(value) {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  return String(value);
}

function buildConfig() {
  const { dashboardData, groupMeta, groupOrder } = loadDashboardSource();
  const services = dashboardData.services.map(normalizeService);
  const quickLaunchIds = dashboardData.quickLaunchIds.filter((id) => id !== "dashboard");

  const quickServices = quickLaunchIds
    .map((id) => services.find((service) => service.id === id))
    .filter(Boolean);

  const sections = [
    sectionForServices("Acesso rapido", groupIcons.quick, quickServices, { itemSize: "large" })
  ];

  groupOrder.forEach((groupId) => {
    const groupServices = services.filter((service) => service.group === groupId);
    sections.push(
      sectionForServices(
        `${groupMeta[groupId].title} (${groupServices.length})`,
        groupIcons[groupId] || "fas fa-circle-nodes",
        groupServices,
        { collapsed: groupId === "internal" }
      )
    );
  });

  sections.push({
    name: `Guias operacionais (${dashboardData.guides.length})`,
    icon: groupIcons.guides,
    displayData: {
      itemSize: "large",
      sectionLayout: "auto",
      collapsed: true
    },
    items: dashboardData.guides.map((guide) => guideItem(guide, services))
  });

  return {
    pageInfo: {
      title: "Diego Homelab",
      description: "Dashy para abrir dominios publicados, copiar endpoints locais e cair no caminho operacional certo sem expor segredos.",
      navLinks: [
        { title: "Desktop", path: DESKTOP_URL, target: "newtab" },
        { title: "Terminal", path: TERMINAL_URL, target: "newtab" },
        { title: "Cockpit", path: "https://cockpit.homelab.example.com", target: "newtab" },
        { title: "Docs", path: "https://docs.homelab.example.com", target: "newtab" },
        { title: "Grafana", path: "https://grafana.homelab.example.com", target: "newtab" },
        { title: "Chat", path: "https://chat.homelab.example.com", target: "newtab" }
      ],
      footerText: "Credenciais e tokens continuam em /srv/homelab/HOMELAB_ACCESS.md. Endpoints 127.0.0.1 significam uso dentro do host, Desktop do host ou Terminal."
    },
    appConfig: {
      theme: "one-dark",
      startingView: "default",
      defaultOpeningMethod: "newtab",
      statusCheck: false,
      disableUpdateChecks: true,
      disableSmartSort: true
    },
    sections
  };
}

function main() {
  const config = buildConfig();
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const yaml = [
    "# Generated from /srv/homelab/apps/dashboard/site/app.js",
    "# Regenerate with: node /srv/homelab/apps/dashboard/generate-dashy-config.mjs",
    toYaml(config),
    ""
  ].join("\n");

  fs.writeFileSync(OUTPUT_PATH, yaml, "utf8");
  console.log(`Wrote ${OUTPUT_PATH}`);
  console.log(`Sections: ${config.sections.length}`);
  console.log(`Services: ${config.sections.slice(0, -1).reduce((count, section) => count + section.items.length, 0)}`);
  console.log(`Guides: ${config.sections.at(-1).items.length}`);
}

main();
