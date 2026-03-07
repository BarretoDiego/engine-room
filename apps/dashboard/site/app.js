const dashboardData = {
  generatedAt: "2026-03-07",
  groups: [
    {
      id: "operations",
      title: "Acesso e operacao",
      description: "Pontos de entrada para administrar o host, abrir consoles e manter o dia a dia do homelab.",
      services: [
        {
          name: "Dashboard",
          description: "Hub central com links para dominios, portas locais e guias rapidos para servicos sem UI.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://dashboard.homelab.example.com",
          localUrl: "http://127.0.0.1:3010",
          tags: ["hub", "docs", "operacao"]
        },
        {
          name: "Cockpit",
          description: "Painel do host para administracao, logs e gerenciamento de servicos do sistema.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://cockpit.homelab.example.com",
          localUrl: "https://127.0.0.1:9091",
          tags: ["host", "admin"]
        },
        {
          name: "Host Terminal",
          description: "Terminal web preso ao SSH do host para operacao rapida sem abrir cliente externo.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://terminal.homelab.example.com",
          localUrl: "http://127.0.0.1:3009",
          tags: ["host", "ssh", "shell"]
        },
        {
          name: "SSH via tunnel",
          description: "Acesso SSH externo com cloudflared no cliente. Use o guia rapido para o comando completo.",
          exposure: "public",
          category: "noui",
          publicUrl: "ssh://ssh.homelab.example.com",
          localUrl: "ssh://7.7.0.142:22",
          guideId: "ssh",
          tags: ["ssh", "access", "tunnel"]
        },
        {
          name: "Portainer",
          description: "Operacao de Docker e containers. A senha atual nao e recuperavel pelo estado do cluster.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://portainer.homelab.example.com",
          localUrl: "https://127.0.0.1:9443",
          tags: ["docker", "ops"]
        },
        {
          name: "OpenClaw",
          description: "Gateway host-native para automacao e agentes. O primeiro acesso pode pedir token e pairing.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://openclaw.homelab.example.com",
          localUrl: "http://127.0.0.1:18789",
          tags: ["agents", "gateway"]
        },
        {
          name: "HedgeDoc",
          description: "Editor colaborativo de markdown para runbooks maiores, notas de incidente e documentacao compartilhada.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://docs.homelab.example.com",
          localUrl: "http://127.0.0.1:3000",
          tags: ["docs", "markdown"]
        },
        {
          name: "Filebrowser",
          description: "Acesso web ao conteudo em /srv/homelab/share para upload, download e organizacao de arquivos.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://files.homelab.example.com",
          localUrl: "http://127.0.0.1:8082",
          tags: ["files", "share"]
        }
      ]
    },
    {
      id: "data",
      title: "Dados, mensageria e storage",
      description: "Bancos, consoles de apoio e endpoints tecnicos para conexoes sem interface grafica.",
      services: [
        {
          name: "PgAdmin",
          description: "Console web para Postgres quando voce preferir UI em vez de psql.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://pgadmin.homelab.example.com",
          localUrl: "http://127.0.0.1:8080",
          tags: ["postgres", "db"]
        },
        {
          name: "Adminer",
          description: "Console simples de MySQL. Use server=mysql e as credenciais do inventario.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://mysql.homelab.example.com",
          localUrl: "http://127.0.0.1:8083",
          tags: ["mysql", "db"]
        },
        {
          name: "Mongo Express",
          description: "UI auxiliar para inspecionar dados no MongoDB sem abrir shell do banco.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://mongo.homelab.example.com",
          localUrl: "http://127.0.0.1:8081",
          tags: ["mongo", "db"]
        },
        {
          name: "RedisInsight",
          description: "Painel para explorar o Redis. A conexao pede a senha que esta no inventario interno.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://redisinsight.homelab.example.com",
          localUrl: "http://127.0.0.1:5540",
          tags: ["redis", "cache"]
        },
        {
          name: "RabbitMQ",
          description: "Management UI e broker AMQP. O card aponta tanto a UI quanto a porta tecnica.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://rabbitmq.homelab.example.com",
          localUrl: "http://127.0.0.1:15672 and 127.0.0.1:5672",
          tags: ["queue", "amqp"]
        },
        {
          name: "MinIO Console",
          description: "Console web do storage S3 compativel com MinIO.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://minio-console.homelab.example.com",
          localUrl: "http://127.0.0.1:9001",
          tags: ["s3", "storage"]
        },
        {
          name: "MinIO API",
          description: "Endpoint S3 sem interface propria. Use mc, aws cli ou SDK.",
          exposure: "public",
          category: "noui",
          publicUrl: "https://minio.homelab.example.com",
          localUrl: "http://127.0.0.1:9000",
          guideId: "minio",
          tags: ["s3", "api", "storage"]
        },
        {
          name: "LocalStack Console",
          description: "Painel auxiliar do LocalStack para navegar recursos AWS locais.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://localstack.homelab.example.com/_admin/",
          localUrl: "http://127.0.0.1:4567/_admin/",
          tags: ["aws", "localstack", "ui"]
        },
        {
          name: "LocalStack API",
          description: "Endpoint compativel com APIs AWS. Use o console para inspecao e CLI para operacao real.",
          exposure: "public",
          category: "noui",
          publicUrl: "https://localstack.homelab.example.com",
          localUrl: "http://127.0.0.1:4566",
          guideId: "localstack",
          tags: ["aws", "api", "emulator"]
        },
        {
          name: "Postgres",
          description: "Banco relacional principal. Acesso via psql, DSN ou pela UI do PgAdmin.",
          exposure: "local",
          category: "noui",
          localUrl: "127.0.0.1:5432",
          guideId: "postgres",
          tags: ["db", "sql", "postgres"]
        },
        {
          name: "MySQL",
          description: "Banco relacional secundario. Use CLI ou Adminer quando a UI for mais pratica.",
          exposure: "local",
          category: "noui",
          localUrl: "127.0.0.1:3306",
          guideId: "mysql",
          tags: ["db", "sql", "mysql"]
        },
        {
          name: "MongoDB",
          description: "Banco documento local. Shell, drivers ou UI auxiliar via Mongo Express.",
          exposure: "local",
          category: "noui",
          localUrl: "127.0.0.1:27017",
          guideId: "mongo",
          tags: ["db", "mongo", "document"]
        },
        {
          name: "Redis",
          description: "Cache e estrutura em memoria. O painel de apoio e o RedisInsight, mas o uso normal e via redis-cli ou cliente.",
          exposure: "local",
          category: "noui",
          localUrl: "127.0.0.1:6379",
          guideId: "redis",
          tags: ["cache", "redis"]
        },
        {
          name: "Qdrant",
          description: "Banco vetorial local exposto em REST e gRPC. Sem autenticacao no estado atual.",
          exposure: "local",
          category: "noui",
          localUrl: "http://127.0.0.1:6333 and 127.0.0.1:6334",
          guideId: "qdrant",
          tags: ["vector", "ai", "db"]
        }
      ]
    },
    {
      id: "automation-ai",
      title: "Automacao e IA",
      description: "Ferramentas de workflow, inferencia, geracao e APIs usadas por automacoes e agentes.",
      services: [
        {
          name: "n8n",
          description: "Editor de automacoes e workflows. O owner existe, mas a senha atual nao e recuperavel pelo estado atual.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://n8n.homelab.example.com",
          localUrl: "http://127.0.0.1:5678",
          tags: ["automation", "workflow"]
        },
        {
          name: "Open WebUI",
          description: "Interface para usar Ollama e integracoes de audio. O primeiro usuario cria o admin.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://chat.homelab.example.com",
          localUrl: "http://127.0.0.1:3002",
          tags: ["llm", "chat", "ai"]
        },
        {
          name: "ComfyUI",
          description: "Geracao visual com GPU, workflows graficos e pastas de input/output no share.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://comfy.homelab.example.com",
          localUrl: "http://127.0.0.1:8188",
          tags: ["image", "gpu", "ai"]
        },
        {
          name: "Whisper ASR",
          description: "API de speech-to-text. A documentacao interativa ja fica publica em /docs.",
          exposure: "public",
          category: "noui",
          publicUrl: "https://stt.homelab.example.com/docs",
          localUrl: "http://127.0.0.1:9002/docs",
          guideId: "whisper",
          tags: ["audio", "stt", "api"]
        },
        {
          name: "OpenAI Edge TTS",
          description: "API de texto para fala. GET /v1/models abre sem auth; geracao de audio pede bearer especifico.",
          exposure: "public",
          category: "noui",
          publicUrl: "https://tts.homelab.example.com/v1/models",
          localUrl: "http://127.0.0.1:5050/v1/models",
          guideId: "tts",
          tags: ["audio", "tts", "api"]
        },
        {
          name: "Ollama",
          description: "Runtime local de modelos. Sem auth e sem UI propria; normalmente consumido por API local ou Open WebUI.",
          exposure: "local",
          category: "noui",
          localUrl: "http://127.0.0.1:11434",
          guideId: "ollama",
          tags: ["llm", "local", "ai"]
        }
      ]
    },
    {
      id: "monitoring",
      title: "Monitoramento",
      description: "Metrica, observabilidade e endpoints tecnicos usados para acompanhar o host e os containers.",
      services: [
        {
          name: "Grafana",
          description: "Dashboard de monitoramento com Prometheus provisionado como datasource.",
          exposure: "public",
          category: "ui",
          publicUrl: "https://grafana.homelab.example.com",
          localUrl: "http://127.0.0.1:3001",
          tags: ["metrics", "observability"]
        },
        {
          name: "Prometheus",
          description: "UI local e API de consultas para metricas coletadas de host, containers e Qdrant.",
          exposure: "local",
          category: "ui",
          localUrl: "http://127.0.0.1:9090",
          tags: ["metrics", "monitoring"]
        },
        {
          name: "cAdvisor",
          description: "Metrica e pagina local de containers. Boa para inspecao rapida de consumo.",
          exposure: "local",
          category: "ui",
          localUrl: "http://127.0.0.1:9080",
          tags: ["containers", "metrics"]
        },
        {
          name: "node-exporter",
          description: "Endpoint tecnico de metricas do host para Prometheus. Nao e UI, mas e util para debug rapido.",
          exposure: "local",
          category: "noui",
          localUrl: "http://127.0.0.1:9100/metrics",
          guideId: "node-exporter",
          tags: ["metrics", "host", "exporter"]
        }
      ]
    }
  ],
  guides: [
    {
      id: "ssh",
      title: "SSH externo via Cloudflare Tunnel",
      endpoint: "ssh.homelab.example.com",
      auth: "Use usuario local permitido e chave privada correspondente",
      summary: "Acesso SSH remoto com cloudflared no cliente, sem expor a porta 22 diretamente na internet.",
      commands: [
        "ssh -o ProxyCommand='cloudflared access ssh --hostname %h' -i ~/.ssh/SUA_CHAVE_PRIVADA user@ssh.homelab.example.com",
        "ssh -o ProxyCommand='cloudflared access ssh --hostname %h' -i ~/.ssh/SUA_CHAVE_PRIVADA homelabadmin@ssh.homelab.example.com"
      ],
      notes: [
        "Usuarios atualmente permitidos: diego e homelabadmin.",
        "Para terminal direto no browser, continue usando terminal.homelab.example.com."
      ]
    },
    {
      id: "postgres",
      title: "Postgres",
      endpoint: "127.0.0.1:5432",
      auth: "Use senha do inventario interno",
      summary: "Banco principal da stack. Conecte via psql, app client ou DSN local.",
      commands: [
        "PGPASSWORD='<senha do inventario>' psql -h 127.0.0.1 -p 5432 -U app -d app",
        "postgresql://app:<senha do inventario>@127.0.0.1:5432/app"
      ],
      notes: [
        "PgAdmin fica disponivel em pgadmin.homelab.example.com quando uma UI for mais pratica.",
        "Existe tambem o usuario agent no banco."
      ]
    },
    {
      id: "mysql",
      title: "MySQL",
      endpoint: "127.0.0.1:3306",
      auth: "Use senha do inventario interno",
      summary: "Banco MySQL local. O usuario agent continua com TEMP_AGENT_PASSWORD no estado atual.",
      commands: [
        "mysql -h 127.0.0.1 -P 3306 -u app -p'<senha do inventario>' app",
        "mysql -h 127.0.0.1 -P 3306 -u agent -p'TEMP_AGENT_PASSWORD' app"
      ],
      notes: [
        "Adminer fica em mysql.homelab.example.com para acesso por navegador.",
        "Nao altere a senha do usuario agent sem alinhar o inventario."
      ]
    },
    {
      id: "mongo",
      title: "MongoDB",
      endpoint: "127.0.0.1:27017",
      auth: "Use usuario e senha do inventario interno",
      summary: "Banco documento local. Use mongosh, driver da aplicacao ou Mongo Express para inspecao visual.",
      commands: [
        "mongosh 'mongodb://app:<senha do inventario>@127.0.0.1:27017/app?authSource=admin'",
        "mongosh 'mongodb://admin:<senha do inventario>@127.0.0.1:27017/admin?authSource=admin'"
      ],
      notes: [
        "Mongo Express ajuda em verificacoes pontuais pela web.",
        "O acesso nativo continua sendo pela porta 27017."
      ]
    },
    {
      id: "redis",
      title: "Redis",
      endpoint: "127.0.0.1:6379",
      auth: "Use a senha do inventario interno",
      summary: "Cache local protegido por senha. Bom para testes rapidos com redis-cli e para depuracao via RedisInsight.",
      commands: [
        "redis-cli -h 127.0.0.1 -p 6379 -a '<senha do inventario>' ping",
        "redis-cli -h 127.0.0.1 -p 6379 -a '<senha do inventario>' keys '*'"
      ],
      notes: [
        "RedisInsight nao pede login na UI, mas precisa da senha ao cadastrar a conexao."
      ]
    },
    {
      id: "qdrant",
      title: "Qdrant",
      endpoint: "http://127.0.0.1:6333",
      auth: "Sem auth no estado atual",
      summary: "Banco vetorial local com REST em 6333 e gRPC em 6334.",
      commands: [
        "curl http://127.0.0.1:6333/collections",
        "curl -X PUT http://127.0.0.1:6333/collections/teste -H 'Content-Type: application/json' -d '{\"vectors\":{\"size\":384,\"distance\":\"Cosine\"}}'"
      ],
      notes: [
        "Consuma pela porta 6334 quando precisar de gRPC."
      ]
    },
    {
      id: "minio",
      title: "MinIO API",
      endpoint: "https://minio.homelab.example.com",
      auth: "Use usuario e senha do inventario interno",
      summary: "Endpoint S3 compativel. Console separado em minio-console.homelab.example.com.",
      commands: [
        "aws --endpoint-url https://minio.homelab.example.com s3 ls",
        "mc alias set homelab https://minio.homelab.example.com <usuario> <senha do inventario>"
      ],
      notes: [
        "Prefira HTTPS publico quando estiver fora do host e 127.0.0.1:9000 dentro do servidor."
      ]
    },
    {
      id: "localstack",
      title: "LocalStack API",
      endpoint: "https://localstack.homelab.example.com",
      auth: "AWS_ACCESS_KEY_ID=test / AWS_SECRET_ACCESS_KEY=test",
      summary: "Emulador AWS com console em /_admin/ e endpoint principal em / para SDKs e CLI.",
      commands: [
        "AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws --endpoint-url https://localstack.homelab.example.com s3 ls",
        "AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws --endpoint-url https://localstack.homelab.example.com sqs list-queues"
      ],
      notes: [
        "Use o console somente para navegacao e verificacao rapida.",
        "Os servicos ativos incluem s3, sqs, sns, lambda, dynamodb, apigateway, cloudwatch, sts e iam."
      ]
    },
    {
      id: "ollama",
      title: "Ollama",
      endpoint: "http://127.0.0.1:11434",
      auth: "Sem auth no estado atual",
      summary: "Runtime local de modelos para uso via API. Modelos atuais: llama3.2:3b e nomic-embed-text.",
      commands: [
        "curl http://127.0.0.1:11434/api/tags",
        "curl http://127.0.0.1:11434/api/generate -d '{\"model\":\"llama3.2:3b\",\"prompt\":\"Explique o estado do homelab em 3 linhas.\"}'"
      ],
      notes: [
        "Open WebUI consome este endpoint por baixo quando a interface web e a melhor opcao."
      ]
    },
    {
      id: "whisper",
      title: "Whisper ASR",
      endpoint: "https://stt.homelab.example.com",
      auth: "Sem auth no estado atual",
      summary: "Servico STT com Swagger publico em /docs e endpoint principal POST /asr.",
      commands: [
        "curl https://stt.homelab.example.com/docs",
        "curl -X POST https://stt.homelab.example.com/asr -F 'audio_file=@audio.wav' -F 'task=transcribe'"
      ],
      notes: [
        "Dentro do host, o endpoint local equivalente e http://127.0.0.1:9002."
      ]
    },
    {
      id: "tts",
      title: "OpenAI Edge TTS",
      endpoint: "https://tts.homelab.example.com",
      auth: "GET /v1/models sem auth; POST /v1/audio/speech exige Bearer your_api_key_here",
      summary: "API TTS compativel. O dashboard mostra o fluxo minimo e deixa o segredo fora da pagina.",
      commands: [
        "curl https://tts.homelab.example.com/v1/models",
        "curl -X POST https://tts.homelab.example.com/v1/audio/speech -H 'Authorization: Bearer your_api_key_here' -H 'Content-Type: application/json' -d '{\"model\":\"tts-1\",\"voice\":\"alloy\",\"input\":\"O homelab esta online.\"}' --output fala.mp3"
      ],
      notes: [
        "Nao reutilize a chave do Open WebUI aqui; o servico atual espera exatamente o bearer documentado."
      ]
    },
    {
      id: "node-exporter",
      title: "node-exporter",
      endpoint: "http://127.0.0.1:9100/metrics",
      auth: "Sem auth no estado atual",
      summary: "Endpoint tecnico de metricas do host. Uso principal e debug ou scraping pelo Prometheus.",
      commands: [
        "curl http://127.0.0.1:9100/metrics | head",
        "curl http://127.0.0.1:9100/metrics | rg 'node_load|node_memory'"
      ],
      notes: [
        "Para visualizacao, prefira Grafana ou Prometheus local."
      ]
    }
  ]
};

const state = {
  query: "",
  view: "all"
};

const servicesRoot = document.getElementById("services-root");
const servicesEmpty = document.getElementById("services-empty");
const guidesRoot = document.getElementById("guides-root");
const searchInput = document.getElementById("search");
const viewButtons = Array.from(document.querySelectorAll(".view-button"));

const statPublic = document.getElementById("public-count");
const statLocal = document.getElementById("local-count");
const statGuide = document.getElementById("guide-count");
const statGeneratedAt = document.getElementById("generated-at");

function matchesView(service) {
  if (state.view === "all") return true;
  if (state.view === "public") return service.exposure === "public";
  if (state.view === "local") return service.exposure === "local";
  if (state.view === "noui") return service.category === "noui";
  return true;
}

function matchesQuery(entry) {
  if (!state.query) return true;
  const haystack = [
    entry.name,
    entry.description,
    entry.publicUrl,
    entry.localUrl,
    entry.summary,
    entry.endpoint,
    entry.auth,
    ...(entry.tags || []),
    ...(entry.notes || []),
    ...(entry.commands || [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return haystack.includes(state.query);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function endpointMarkup(label, value) {
  if (!value) return "";

  return `
    <div class="endpoint-item">
      <span class="endpoint-label">${escapeHtml(label)}</span>
      <span class="endpoint-value">${escapeHtml(value)}</span>
    </div>
  `;
}

function badgeMarkup(service) {
  const badges = [];

  if (service.exposure === "public") {
    badges.push('<span class="badge">publico</span>');
  }

  if (service.exposure === "local") {
    badges.push('<span class="badge local">local</span>');
  }

  if (service.category === "noui") {
    badges.push('<span class="badge noui">sem ui</span>');
  } else {
    badges.push('<span class="badge">ui</span>');
  }

  return badges.join("");
}

function actionMarkup(service) {
  const actions = [];

  if (service.publicUrl && service.publicUrl.startsWith("http")) {
    actions.push(
      `<a class="action-link primary" href="${escapeHtml(service.publicUrl)}" target="_blank" rel="noreferrer">Abrir</a>`
    );
  }

  if (service.guideId) {
    actions.push(`<a class="action-link" href="#guide-${escapeHtml(service.guideId)}">Guia rapido</a>`);
  }

  return actions.join("");
}

function renderServices() {
  const groups = dashboardData.groups
    .map((group) => {
      const services = group.services.filter((service) => matchesView(service) && matchesQuery(service));
      return { ...group, services };
    })
    .filter((group) => group.services.length > 0);

  servicesRoot.innerHTML = groups
    .map((group) => {
      const cards = group.services
        .map((service) => {
          const tags = service.tags
            .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
            .join("");
          const actions = actionMarkup(service);

          return `
            <article class="service-card">
              <div class="service-top">
                <div>
                  <p class="group-meta">${escapeHtml(group.title)}</p>
                  <h3 class="service-name">${escapeHtml(service.name)}</h3>
                  <p class="service-desc">${escapeHtml(service.description)}</p>
                </div>
                <div class="badge-row">${badgeMarkup(service)}</div>
              </div>

              <div class="endpoint-list">
                ${endpointMarkup("URL publica", service.publicUrl)}
                ${endpointMarkup("Endpoint local", service.localUrl)}
              </div>

              <div class="tag-row">${tags}</div>
              ${actions ? `<div class="action-row">${actions}</div>` : ""}
            </article>
          `;
        })
        .join("");

      return `
        <section class="service-group">
          <div class="group-head">
            <div>
              <p class="group-meta">${escapeHtml(group.id)}</p>
              <h3 class="group-title">${escapeHtml(group.title)}</h3>
              <p class="group-description">${escapeHtml(group.description)}</p>
            </div>
            <span class="group-count">${group.services.length}</span>
          </div>
          <div class="service-grid">${cards}</div>
        </section>
      `;
    })
    .join("");

  servicesEmpty.hidden = groups.length > 0;
}

function renderGuides() {
  const guides = dashboardData.guides.filter(matchesQuery);

  guidesRoot.innerHTML = guides
    .map((guide) => {
      const commands = guide.commands
        .map((command) => `<pre class="guide-code"><code>${escapeHtml(command)}</code></pre>`)
        .join("");
      const notes = guide.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("");

      return `
        <details class="guide-card" id="guide-${escapeHtml(guide.id)}">
          <summary>
            <div>
              <span class="guide-auth">${escapeHtml(guide.auth)}</span>
              <h3 class="guide-title">${escapeHtml(guide.title)}</h3>
              <p class="guide-summary">${escapeHtml(guide.summary)}</p>
            </div>
            <span class="guide-endpoint">${escapeHtml(guide.endpoint)}</span>
          </summary>
          <div class="guide-body">
            <div class="guide-meta">
              <span class="guide-auth">endpoint</span>
              <strong>${escapeHtml(guide.endpoint)}</strong>
            </div>
            ${commands}
            <ul class="guide-note-list">${notes}</ul>
          </div>
        </details>
      `;
    })
    .join("");
}

function updateStats() {
  const services = dashboardData.groups.flatMap((group) => group.services);
  statPublic.textContent = services.filter((service) => service.exposure === "public").length;
  statLocal.textContent = services.filter((service) => service.exposure === "local").length;
  statGuide.textContent = dashboardData.guides.length;
  statGeneratedAt.textContent = dashboardData.generatedAt;
}

searchInput.addEventListener("input", (event) => {
  state.query = event.target.value.trim().toLowerCase();
  renderServices();
  renderGuides();
});

viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    viewButtons.forEach((candidate) => candidate.classList.toggle("is-active", candidate === button));
    renderServices();
  });
});

updateStats();
renderServices();
renderGuides();
