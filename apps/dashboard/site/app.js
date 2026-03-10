const THEME_STORAGE_KEY = "homelab-dashboard-theme";

const groupMeta = {
  access: {
    title: "Acesso e operacao",
    description: "Entradas principais do ambiente: browser, terminal, docs e consoles de operacao."
  },
  data: {
    title: "Dados e storage",
    description: "Bancos, storage, consoles auxiliares e endpoints de dados que sustentam o stack."
  },
  automation: {
    title: "Automacao e IA",
    description: "Ferramentas de workflow, inferencia, audio e interfaces para agentes e modelos."
  },
  monitoring: {
    title: "Monitoramento",
    description: "Observabilidade, metricas e endpoints de inspeccao do host e dos containers."
  },
  internal: {
    title: "Infra interna e edge cases",
    description: "Servico interno, componentes off e containers residuais que exigem cuidado operacional."
  }
};

const groupOrder = ["access", "data", "automation", "monitoring", "internal"];

function endpoint(label, value, scope, href = null) {
  return { label, value, scope, href };
}

const dashboardData = {
  inventoryDate: "2026-03-07",
  quickLaunchIds: [
    "dashboard",
    "desktop",
    "cockpit",
    "host-terminal",
    "portainer",
    "grafana",
    "hedgedoc",
    "filebrowser",
    "n8n",
    "open-webui",
    "services-demo",
    "convex"
  ],
  services: [
    {
      id: "dashboard",
      group: "access",
      name: "Dashboard",
      status: "up",
      surface: "ui-docs",
      access: "public",
      auth: "sem login",
      summary: "Hub central com cobertura completa do inventario, links, status e guias operacionais.",
      endpoints: [
        endpoint("Public URL", "https://dashboard.homelab.example.com", "public", "https://dashboard.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3010", "local")
      ],
      tags: ["hub", "docs", "inventory"],
      notes: ["Credenciais continuam fora da pagina e seguem centralizadas no inventario interno."]
    },
    {
      id: "cockpit",
      group: "access",
      name: "Cockpit",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "usuarios locais do host",
      summary: "Painel do host para administracao do sistema, servicos, logs e sessoes.",
      endpoints: [
        endpoint("Public URL", "https://cockpit.homelab.example.com", "public", "https://cockpit.homelab.example.com"),
        endpoint("Local URL", "https://127.0.0.1:9091", "local")
      ],
      tags: ["host", "admin"],
      notes: ["A porta 9091 foi usada porque 9090 ja esta ocupada pelo Prometheus."]
    },
    {
      id: "desktop",
      group: "access",
      name: "Host Desktop",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "login Guacamole",
      summary: "Desktop real do host no browser, abrindo a sessao GNOME do diego pelo Guacamole.",
      endpoints: [
        endpoint("Public URL", "https://desktop.homelab.example.com", "public", "https://desktop.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3011", "local")
      ],
      tags: ["host", "desktop", "browser", "rdp"],
      guideId: "desktop-browser",
      notes: [
        "A conexao salva no Guacamole abre a sessao GNOME real do host.",
        "O RDP bruto do host fica filtrado para loopback e redes Docker."
      ]
    },
    {
      id: "host-terminal",
      group: "access",
      name: "Host Terminal",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "login SSH do host",
      summary: "Terminal web preso ao SSH do host, bom para operacao rapida sem abrir cliente local.",
      endpoints: [
        endpoint("Public URL", "https://terminal.homelab.example.com", "public", "https://terminal.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3009", "local")
      ],
      tags: ["host", "ssh", "shell"],
      notes: ["O destino SSH ja vem preconfigurado para este host."]
    },
    {
      id: "ssh-host",
      group: "access",
      name: "SSH via Tunnel",
      status: "up",
      surface: "network",
      access: "protocol",
      auth: "chave publica ou senha local",
      summary: "Acesso SSH externo pelo Cloudflare Tunnel para quem prefere shell nativa.",
      endpoints: [
        endpoint("Public host", "ssh://ssh.homelab.example.com", "public"),
        endpoint("Direct host", "ssh://7.7.0.142:22", "local")
      ],
      tags: ["ssh", "access", "tunnel"],
      guideId: "ssh",
      notes: ["Usuarios permitidos no host: diego e homelabadmin."]
    },
    {
      id: "portainer",
      group: "access",
      name: "Portainer",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "hash-only",
      summary: "Console de operacao Docker para containers, volumes e stacks.",
      endpoints: [
        endpoint("Public URL", "https://portainer.homelab.example.com", "public", "https://portainer.homelab.example.com"),
        endpoint("Local URL", "https://127.0.0.1:9443", "local")
      ],
      tags: ["docker", "ops"],
      notes: ["A senha atual nao e recuperavel a partir do estado atual."]
    },
    {
      id: "openclaw",
      group: "access",
      name: "OpenClaw",
      status: "up",
      surface: "ui-api",
      access: "public",
      auth: "token no inventario",
      summary: "Gateway host-native para agentes e automacoes, publicado pelo tunnel.",
      endpoints: [
        endpoint("Public URL", "https://openclaw.homelab.example.com", "public", "https://openclaw.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:18789", "local")
      ],
      tags: ["agents", "gateway"],
      notes: ["O primeiro acesso no browser pode pedir token e pairing."]
    },
    {
      id: "filebrowser",
      group: "access",
      name: "Filebrowser",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "credenciais no inventario",
      summary: "Acesso web ao share do host em /srv/homelab/share para upload e download.",
      endpoints: [
        endpoint("Public URL", "https://files.homelab.example.com", "public", "https://files.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:8082", "local")
      ],
      tags: ["files", "share"]
    },
    {
      id: "hedgedoc",
      group: "access",
      name: "HedgeDoc",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "sem login por padrao",
      summary: "Editor colaborativo de markdown para runbooks, notas de incidente e docs vivas.",
      endpoints: [
        endpoint("Public URL", "https://docs.homelab.example.com", "public", "https://docs.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3000", "local")
      ],
      tags: ["docs", "markdown"]
    },
    {
      id: "pgadmin",
      group: "data",
      name: "PgAdmin",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "credenciais no inventario",
      summary: "Console web para o Postgres quando voce prefere UI em vez de psql.",
      endpoints: [
        endpoint("Public URL", "https://pgadmin.homelab.example.com", "public", "https://pgadmin.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:8080", "local")
      ],
      tags: ["postgres", "db"]
    },
    {
      id: "adminer",
      group: "data",
      name: "Adminer",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "usa credenciais do MySQL",
      summary: "UI simples para MySQL. Escolha server=mysql e informe as credenciais do inventario.",
      endpoints: [
        endpoint("Public URL", "https://mysql.homelab.example.com", "public", "https://mysql.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:8083", "local")
      ],
      tags: ["mysql", "db"]
    },
    {
      id: "mongo-express",
      group: "data",
      name: "Mongo Express",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "basic auth no inventario",
      summary: "UI auxiliar para inspeccao do MongoDB sem abrir shell do banco.",
      endpoints: [
        endpoint("Public URL", "https://mongo.homelab.example.com", "public", "https://mongo.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:8081", "local")
      ],
      tags: ["mongo", "db"]
    },
    {
      id: "redisinsight",
      group: "data",
      name: "RedisInsight",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "sem login na UI",
      summary: "Painel visual do Redis. Ao cadastrar a conexao, use a senha do inventario.",
      endpoints: [
        endpoint("Public URL", "https://redisinsight.homelab.example.com", "public", "https://redisinsight.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:5540", "local")
      ],
      tags: ["redis", "cache"]
    },
    {
      id: "rabbitmq",
      group: "data",
      name: "RabbitMQ",
      status: "up",
      surface: "ui-api",
      access: "public",
      auth: "admin no inventario",
      summary: "Management UI e broker AMQP do ambiente.",
      endpoints: [
        endpoint("Public UI", "https://rabbitmq.homelab.example.com", "public", "https://rabbitmq.homelab.example.com"),
        endpoint("Local UI", "http://127.0.0.1:15672", "local"),
        endpoint("AMQP", "127.0.0.1:5672", "local")
      ],
      tags: ["queue", "amqp"],
      notes: ["O usuario agent nao existe no broker atual; so o admin esta ativo."]
    },
    {
      id: "minio-console",
      group: "data",
      name: "MinIO Console",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "credenciais no inventario",
      summary: "Console web do storage S3 compativel com MinIO.",
      endpoints: [
        endpoint("Public URL", "https://minio-console.homelab.example.com", "public", "https://minio-console.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:9001", "local")
      ],
      tags: ["s3", "storage"]
    },
    {
      id: "minio-api",
      group: "data",
      name: "MinIO API",
      status: "up",
      surface: "api",
      access: "public",
      auth: "credenciais no inventario",
      summary: "Endpoint S3 do MinIO para aws cli, mc e SDKs.",
      endpoints: [
        endpoint("Public URL", "https://minio.homelab.example.com", "public", "https://minio.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:9000", "local")
      ],
      tags: ["s3", "api", "storage"],
      guideId: "minio",
      notes: ["Nao e tela de UI; o console fica em minio-console.homelab.example.com."]
    },
    {
      id: "localstack-console",
      group: "data",
      name: "LocalStack Console",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "lsadmin no inventario",
      summary: "Painel auxiliar do LocalStack para navegar recursos AWS locais.",
      endpoints: [
        endpoint("Public URL", "https://localstack.homelab.example.com/_admin/", "public", "https://localstack.homelab.example.com/_admin/"),
        endpoint("Local URL", "http://127.0.0.1:4567/_admin/", "local")
      ],
      tags: ["aws", "localstack", "ui"]
    },
    {
      id: "services-demo",
      group: "access",
      name: "Services Demo",
      status: "up",
      surface: "ui-api",
      access: "public",
      auth: "sem auth",
      summary: "Interface web e API que conecta a todos os servicos do homelab para verificacao de status em tempo real.",
      endpoints: [
        endpoint("Public UI", "https://services-demo.homelab.example.com", "public", "https://services-demo.homelab.example.com"),
        endpoint("Local UI", "http://127.0.0.1:3020", "local"),
        endpoint("All Status", "/api/status", "public", "https://services-demo.homelab.example.com/api/status"),
        endpoint("Services List", "/api/services", "public", "https://services-demo.homelab.example.com/api/services"),
        endpoint("Health", "/health", "public", "https://services-demo.homelab.example.com/health")
      ],
      tags: ["api", "demo", "monitoring", "status"],
      notes: ["UI com cards de status em tempo real com auto-refresh.", "Monitora: PostgreSQL, MySQL, MongoDB, Redis, RabbitMQ, MinIO, LocalStack, Qdrant, Ollama, Whisper, TTS"]
    },
    {
      id: "localstack-api",
      group: "data",
      name: "LocalStack API",
      status: "up",
      surface: "api",
      access: "public",
      auth: "AWS_ACCESS_KEY_ID=test / AWS_SECRET_ACCESS_KEY=test",
      summary: "Endpoint principal do emulador AWS para CLI, SDKs e testes de integracao.",
      endpoints: [
        endpoint("Public URL", "https://localstack.homelab.example.com", "public", "https://localstack.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:4566", "local")
      ],
      tags: ["aws", "api", "emulator"],
      guideId: "localstack"
    },
    {
      id: "postgres",
      group: "data",
      name: "Postgres",
      status: "up",
      surface: "protocol",
      access: "protocol",
      auth: "credenciais no inventario",
      summary: "Banco relacional principal da stack, acessado por psql, drivers ou PgAdmin.",
      endpoints: [
        endpoint("Host endpoint", "127.0.0.1:5432", "local")
      ],
      tags: ["db", "sql", "postgres"],
      guideId: "postgres"
    },
    {
      id: "mysql",
      group: "data",
      name: "MySQL",
      status: "up",
      surface: "protocol",
      access: "protocol",
      auth: "credenciais no inventario",
      summary: "Banco MySQL local, com Adminer como UI auxiliar.",
      endpoints: [
        endpoint("Host endpoint", "127.0.0.1:3306", "local")
      ],
      tags: ["db", "sql", "mysql"],
      guideId: "mysql",
      notes: ["O usuario agent segue com TEMP_AGENT_PASSWORD no estado atual."]
    },
    {
      id: "mongo",
      group: "data",
      name: "MongoDB",
      status: "up",
      surface: "protocol",
      access: "protocol",
      auth: "credenciais no inventario",
      summary: "Banco documento local, consumido via shell, drivers ou Mongo Express.",
      endpoints: [
        endpoint("Host endpoint", "127.0.0.1:27017", "local")
      ],
      tags: ["db", "mongo", "document"],
      guideId: "mongo"
    },
    {
      id: "redis",
      group: "data",
      name: "Redis",
      status: "up",
      surface: "protocol",
      access: "protocol",
      auth: "senha no inventario",
      summary: "Cache e estrutura em memoria protegidos por senha.",
      endpoints: [
        endpoint("Host endpoint", "127.0.0.1:6379", "local")
      ],
      tags: ["cache", "redis"],
      guideId: "redis"
    },
    {
      id: "qdrant",
      group: "data",
      name: "Qdrant",
      status: "up",
      surface: "api",
      access: "protocol",
      auth: "sem auth",
      summary: "Banco vetorial local com REST em 6333 e gRPC em 6334.",
      endpoints: [
        endpoint("REST", "http://127.0.0.1:6333", "local"),
        endpoint("gRPC", "127.0.0.1:6334", "local")
      ],
      tags: ["vector", "ai", "db"],
      guideId: "qdrant"
    },
    {
      id: "hedgedoc-db",
      group: "data",
      name: "HedgeDoc DB",
      status: "up",
      surface: "protocol",
      access: "internal",
      auth: "credenciais no inventario",
      summary: "Banco dedicado do HedgeDoc, exposto apenas na rede Docker interna.",
      endpoints: [
        endpoint("Internal DSN host", "hedgedoc-db:5432", "internal")
      ],
      tags: ["postgres", "internal", "docs"],
      guideId: "hedgedoc-db",
      notes: ["Nao ha porta publicada no host para este banco."]
    },
    {
      id: "n8n",
      group: "automation",
      name: "n8n",
      status: "up",
      surface: "ui-api",
      access: "public",
      auth: "hash-only",
      summary: "Editor de automacoes e workflows publicado no tunnel.",
      endpoints: [
        endpoint("Public URL", "https://n8n.homelab.example.com", "public", "https://n8n.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:5678", "local")
      ],
      tags: ["automation", "workflow"],
      notes: ["O owner existe, mas a senha atual nao e recuperavel."]
    },
    {
      id: "open-webui",
      group: "automation",
      name: "Open WebUI",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "onboarding",
      summary: "Interface web para consumir Ollama e integracoes de audio.",
      endpoints: [
        endpoint("Public URL", "https://chat.homelab.example.com", "public", "https://chat.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3002", "local")
      ],
      tags: ["llm", "chat", "ai"],
      notes: ["O primeiro usuario criado no browser vira o admin."]
    },
    {
      id: "comfyui",
      group: "automation",
      name: "ComfyUI",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "sem auth",
      summary: "Interface de geracao visual com GPU, workflows graficos e folders de input/output.",
      endpoints: [
        endpoint("Public URL", "https://comfy.homelab.example.com", "public", "https://comfy.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:8188", "local")
      ],
      tags: ["image", "gpu", "ai"]
    },
    {
      id: "convex",
      group: "automation",
      name: "Convex",
      status: "up",
      surface: "ui-api",
      access: "public",
      auth: "Conta Convex",
      summary: "Backend as a Service SaaS gerenciado com database, auth, functions e subscriptions em tempo real.",
      endpoints: [
        endpoint("Public URL", "https://convex.homelab.example.com", "public", "https://convex.homelab.example.com")
      ],
      tags: ["backend", "baas", "serverless", "saas"],
      notes: ["NAO e self-hosted - e um servico SaaS gerenciado apenas."],
      external: true
    },
    {
      id: "whisper-asr",
      group: "automation",
      name: "Whisper ASR",
      status: "up",
      surface: "api",
      access: "public",
      auth: "sem auth",
      summary: "API de STT com Swagger publico em /docs e endpoint principal POST /asr.",
      endpoints: [
        endpoint("Public docs", "https://stt.homelab.example.com/docs", "public", "https://stt.homelab.example.com/docs"),
        endpoint("Local docs", "http://127.0.0.1:9002/docs", "local")
      ],
      tags: ["audio", "stt", "api"],
      guideId: "whisper"
    },
    {
      id: "openai-edge-tts",
      group: "automation",
      name: "OpenAI Edge TTS",
      status: "up",
      surface: "api",
      access: "public",
      auth: "bearer especifico",
      summary: "API de texto para fala. GET /v1/models abre sem auth; geracao pede bearer documentado.",
      endpoints: [
        endpoint("Public models", "https://tts.homelab.example.com/v1/models", "public", "https://tts.homelab.example.com/v1/models"),
        endpoint("Local models", "http://127.0.0.1:5050/v1/models", "local")
      ],
      tags: ["audio", "tts", "api"],
      guideId: "tts"
    },
    {
      id: "ollama",
      group: "automation",
      name: "Ollama",
      status: "up",
      surface: "api",
      access: "protocol",
      auth: "sem auth",
      summary: "Runtime local de modelos para uso via API, CLI e Open WebUI.",
      endpoints: [
        endpoint("Local API", "http://127.0.0.1:11434", "local")
      ],
      tags: ["llm", "local", "ai"],
      guideId: "ollama",
      notes: ["Modelos atuais: llama3.2:3b e nomic-embed-text."]
    },
    {
      id: "grafana",
      group: "monitoring",
      name: "Grafana",
      status: "up",
      surface: "ui",
      access: "public",
      auth: "credenciais no inventario",
      summary: "Dashboard de monitoramento com Prometheus provisionado como datasource.",
      endpoints: [
        endpoint("Public URL", "https://grafana.homelab.example.com", "public", "https://grafana.homelab.example.com"),
        endpoint("Local URL", "http://127.0.0.1:3001", "local")
      ],
      tags: ["metrics", "observability"]
    },
    {
      id: "prometheus",
      group: "monitoring",
      name: "Prometheus",
      status: "up",
      surface: "ui-api",
      access: "local",
      auth: "sem auth",
      summary: "UI local e API de consultas para metricas coletadas do host, containers e Qdrant.",
      endpoints: [
        endpoint("Local UI", "http://127.0.0.1:9090", "local")
      ],
      tags: ["metrics", "monitoring"],
      guideId: "prometheus"
    },
    {
      id: "cadvisor",
      group: "monitoring",
      name: "cAdvisor",
      status: "up",
      surface: "ui-api",
      access: "local",
      auth: "sem auth",
      summary: "Metricas e UI local para inspecionar consumo de containers.",
      endpoints: [
        endpoint("Local UI", "http://127.0.0.1:9080", "local")
      ],
      tags: ["containers", "metrics"],
      guideId: "cadvisor"
    },
    {
      id: "node-exporter",
      group: "monitoring",
      name: "node-exporter",
      status: "up",
      surface: "api",
      access: "protocol",
      auth: "sem auth",
      summary: "Endpoint tecnico de metricas do host, consumido pelo Prometheus.",
      endpoints: [
        endpoint("Metrics endpoint", "http://127.0.0.1:9100/metrics", "local")
      ],
      tags: ["metrics", "host", "exporter"],
      guideId: "node-exporter"
    },
    {
      id: "guacd",
      group: "internal",
      name: "guacd",
      status: "up",
      surface: "internal",
      access: "internal",
      auth: "sem acesso direto",
      summary: "Proxy interno do Guacamole que intermedeia a sessao RDP do desktop do host.",
      endpoints: [
        endpoint("Internal port", "guacd:4822", "internal")
      ],
      tags: ["desktop", "guacamole", "internal"],
      notes: ["Nao publique direto; ele existe so para o fluxo desktop -> Guacamole -> GNOME RDP."]
    },
    {
      id: "cloudflared",
      group: "internal",
      name: "Cloudflared",
      status: "up",
      surface: "internal",
      access: "internal",
      auth: "sem UI",
      summary: "Controller do Cloudflare Tunnel que publica os hostnames do homelab.",
      endpoints: [
        endpoint("Tunnel ID", "7e8e1c6e-613a-48bc-a265-a49788fb22be", "internal")
      ],
      tags: ["tunnel", "cloudflare", "internal"],
      guideId: "cloudflared",
      notes: ["As rotas publicas vivem em /srv/homelab/cloudflared/config.yml."]
    },
    {
      id: "tailscale",
      group: "internal",
      name: "Tailscale",
      status: "off",
      surface: "network",
      access: "disabled",
      auth: "TS_AUTHKEY vazio",
      summary: "Servico configurado, mas inativo no momento porque o auth key nao foi definido.",
      endpoints: [],
      tags: ["tailnet", "network", "off"],
      guideId: "tailscale",
      notes: ["Nao sobe no estado atual do ambiente."]
    },
    {
      id: "grafana-residual",
      group: "internal",
      name: "Residual Grafana",
      status: "unmanaged",
      surface: "internal",
      access: "internal",
      auth: "desconhecido",
      summary: "Container residual quizzical_poitras fora dos composes e sem portas publicadas.",
      endpoints: [
        endpoint("Container-only port", "3000/tcp inside quizzical_poitras", "internal")
      ],
      tags: ["residual", "grafana", "unmanaged"],
      guideId: "residual-grafana",
      notes: ["Sem labels de compose e sem restart policy."]
    },
    {
      id: "tts-residual",
      group: "internal",
      name: "Residual TTS",
      status: "unmanaged",
      surface: "internal",
      access: "internal",
      auth: "desconhecido",
      summary: "Container residual musing_ramanujan baseado em openai-edge-tts, sem portas publicadas.",
      endpoints: [],
      tags: ["residual", "tts", "unmanaged"],
      guideId: "residual-tts",
      notes: ["Nao ha rota publica nem porta publicada no host."]
    }
  ],
  guides: [
    {
      id: "desktop-browser",
      title: "Desktop do host no browser",
      endpoint: "https://desktop.homelab.example.com",
      auth: "login Guacamole; a conexao Host Desktop ja fica salva",
      access: "browser direto",
      summary: "Abre a sessao GNOME real do host pelo Guacamole, sem depender de cliente RDP local.",
      commands: [
        "Abra https://desktop.homelab.example.com",
        "Entre no Guacamole e clique em 'Host Desktop'"
      ],
      notes: [
        "A sessao remota e a do usuario diego no proprio host.",
        "O backend RDP do GNOME continua interno ao host e limitado a loopback + redes Docker."
      ]
    },
    {
      id: "ssh",
      title: "SSH externo via Cloudflare Tunnel",
      endpoint: "ssh.homelab.example.com",
      auth: "use usuario local permitido e chave privada correspondente",
      access: "melhor via cliente SSH com cloudflared no cliente",
      summary: "Acesso SSH remoto sem expor a porta 22 diretamente na internet.",
      commands: [
        "ssh -o ProxyCommand='cloudflared access ssh --hostname %h' -i ~/.ssh/SUA_CHAVE_PRIVADA user@ssh.homelab.example.com",
        "ssh -o ProxyCommand='cloudflared access ssh --hostname %h' -i ~/.ssh/SUA_CHAVE_PRIVADA homelabadmin@ssh.homelab.example.com"
      ],
      notes: [
        "Usuarios permitidos no host: diego e homelabadmin.",
        "Para shell no browser, use https://terminal.homelab.example.com."
      ]
    },
    {
      id: "postgres",
      title: "Postgres",
      endpoint: "127.0.0.1:5432",
      auth: "use as senhas do inventario interno",
      access: "terminal no host, SSH ou app client",
      summary: "Banco principal da stack. Conecte via psql, DSN ou PgAdmin.",
      commands: [
        "PGPASSWORD='<senha do inventario>' psql -h 127.0.0.1 -p 5432 -U app -d app",
        "postgresql://app:<senha do inventario>@127.0.0.1:5432/app"
      ],
      notes: [
        "Existe tambem o usuario agent no banco.",
        "Para UI, abra pgadmin.homelab.example.com."
      ]
    },
    {
      id: "mysql",
      title: "MySQL",
      endpoint: "127.0.0.1:3306",
      auth: "use as senhas do inventario interno",
      access: "terminal no host, SSH ou app client",
      summary: "Banco MySQL local com Adminer como UI auxiliar.",
      commands: [
        "mysql -h 127.0.0.1 -P 3306 -u app -p'<senha do inventario>' app",
        "mysql -h 127.0.0.1 -P 3306 -u agent -p'TEMP_AGENT_PASSWORD' app"
      ],
      notes: [
        "O valor do .env para MYSQL_AGENT_PASSWORD nao corresponde ao agent atual do banco.",
        "Para UI, abra mysql.homelab.example.com."
      ]
    },
    {
      id: "mongo",
      title: "MongoDB",
      endpoint: "127.0.0.1:27017",
      auth: "use usuario e senha do inventario",
      access: "mongosh, driver da aplicacao ou Mongo Express",
      summary: "Banco documento local para app, admin e agent.",
      commands: [
        "mongosh 'mongodb://app:<senha do inventario>@127.0.0.1:27017/app?authSource=admin'",
        "mongosh 'mongodb://admin:<senha do inventario>@127.0.0.1:27017/admin?authSource=admin'"
      ],
      notes: [
        "Mongo Express e util para checks pontuais pela web."
      ]
    },
    {
      id: "redis",
      title: "Redis",
      endpoint: "127.0.0.1:6379",
      auth: "use a senha do inventario",
      access: "redis-cli, app client ou RedisInsight",
      summary: "Cache local protegido por senha.",
      commands: [
        "redis-cli -h 127.0.0.1 -p 6379 -a '<senha do inventario>' ping",
        "redis-cli -h 127.0.0.1 -p 6379 -a '<senha do inventario>' keys '*'"
      ],
      notes: [
        "RedisInsight nao pede login na UI, mas exige a senha ao cadastrar a conexao."
      ]
    },
    {
      id: "qdrant",
      title: "Qdrant",
      endpoint: "http://127.0.0.1:6333",
      auth: "sem auth no estado atual",
      access: "host local, terminal ou app client",
      summary: "Banco vetorial local com REST em 6333 e gRPC em 6334.",
      commands: [
        "curl http://127.0.0.1:6333/collections",
        "curl -X PUT http://127.0.0.1:6333/collections/teste -H 'Content-Type: application/json' -d '{\"vectors\":{\"size\":384,\"distance\":\"Cosine\"}}'"
      ],
      notes: [
        "Use a porta 6334 quando precisar de gRPC."
      ]
    },
    {
      id: "minio",
      title: "MinIO API",
      endpoint: "https://minio.homelab.example.com",
      auth: "use usuario e senha do inventario",
      access: "aws cli, mc ou SDK compativel com S3",
      summary: "Endpoint S3 compativel. O console web fica separado em minio-console.homelab.example.com.",
      commands: [
        "aws --endpoint-url https://minio.homelab.example.com s3 ls",
        "mc alias set homelab https://minio.homelab.example.com <usuario> <senha do inventario>"
      ],
      notes: [
        "No host, o endpoint local equivalente e http://127.0.0.1:9000."
      ]
    },
    {
      id: "localstack",
      title: "LocalStack API",
      endpoint: "https://localstack.homelab.example.com",
      auth: "AWS_ACCESS_KEY_ID=test / AWS_SECRET_ACCESS_KEY=test",
      access: "AWS CLI, SDKs ou scripts de teste",
      summary: "Emulador AWS com console em /_admin/ e endpoint principal para SDKs e CLI.",
      commands: [
        "AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws --endpoint-url https://localstack.homelab.example.com s3 ls",
        "AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws --endpoint-url https://localstack.homelab.example.com sqs list-queues"
      ],
      notes: [
        "Servicos ativos: s3, sqs, sns, lambda, dynamodb, apigateway, cloudwatch, sts e iam."
      ]
    },
    {
      id: "hedgedoc-db",
      title: "HedgeDoc DB",
      endpoint: "hedgedoc-db:5432",
      auth: "credenciais no inventario interno",
      access: "docker exec ou rede Docker",
      summary: "Banco dedicado do HedgeDoc sem porta publicada no host.",
      commands: [
        "docker exec -it hedgedoc-db psql -U hedgedoc -d hedgedoc",
        "postgresql://hedgedoc:<senha do inventario>@hedgedoc-db:5432/hedgedoc"
      ],
      notes: [
        "Nao tente acessar via 127.0.0.1 porque a porta nao foi publicada."
      ]
    },
    {
      id: "ollama",
      title: "Ollama",
      endpoint: "http://127.0.0.1:11434",
      auth: "sem auth",
      access: "host local, terminal ou clientes HTTP",
      summary: "Runtime local de modelos consumido por API e pela Open WebUI.",
      commands: [
        "curl http://127.0.0.1:11434/api/tags",
        "curl http://127.0.0.1:11434/api/generate -d '{\"model\":\"llama3.2:3b\",\"prompt\":\"Explique o estado do homelab em 3 linhas.\"}'"
      ],
      notes: [
        "Modelos atuais: llama3.2:3b e nomic-embed-text."
      ]
    },
    {
      id: "whisper",
      title: "Whisper ASR",
      endpoint: "https://stt.homelab.example.com",
      auth: "sem auth",
      access: "browser para docs ou HTTP client para POST /asr",
      summary: "Servico STT com Swagger publico em /docs.",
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
      access: "HTTP client ou automacao",
      summary: "API TTS compativel com um subset do formato OpenAI.",
      commands: [
        "curl https://tts.homelab.example.com/v1/models",
        "curl -X POST https://tts.homelab.example.com/v1/audio/speech -H 'Authorization: Bearer your_api_key_here' -H 'Content-Type: application/json' -d '{\"model\":\"tts-1\",\"voice\":\"alloy\",\"input\":\"O homelab esta online.\"}' --output fala.mp3"
      ],
      notes: [
        "Nao reutilize a chave do Open WebUI aqui; o servico atual espera exatamente o bearer documentado."
      ]
    },
    {
      id: "prometheus",
      title: "Prometheus",
      endpoint: "http://127.0.0.1:9090",
      auth: "sem auth",
      access: "browser no host, Terminal web ou SSH",
      summary: "UI local e API para targets, metricas e queries.",
      commands: [
        "curl http://127.0.0.1:9090/-/healthy",
        "curl 'http://127.0.0.1:9090/api/v1/targets'"
      ],
      notes: [
        "No browser remoto, 127.0.0.1 aponta para sua maquina, nao para o servidor.",
        "Para dashboards prontos, prefira o Grafana."
      ]
    },
    {
      id: "cadvisor",
      title: "cAdvisor",
      endpoint: "http://127.0.0.1:9080",
      auth: "sem auth",
      access: "browser no host, Terminal web ou SSH",
      summary: "UI e API local para metricas de containers.",
      commands: [
        "curl http://127.0.0.1:9080/metrics | head",
        "curl http://127.0.0.1:9080/api/v1.3/subcontainers/docker | head"
      ],
      notes: [
        "Tambem vale abrir a UI local no browser do host para inspecao rapida."
      ]
    },
    {
      id: "node-exporter",
      title: "node-exporter",
      endpoint: "http://127.0.0.1:9100/metrics",
      auth: "sem auth",
      access: "terminal no host, SSH ou scraping via Prometheus",
      summary: "Endpoint tecnico de metricas do host.",
      commands: [
        "curl http://127.0.0.1:9100/metrics | head",
        "curl http://127.0.0.1:9100/metrics | rg 'node_load|node_memory'"
      ],
      notes: [
        "Para visualizacao, prefira Grafana ou Prometheus local."
      ]
    },
    {
      id: "cloudflared",
      title: "Cloudflared",
      endpoint: "tunnel 7e8e1c6e-613a-48bc-a265-a49788fb22be",
      auth: "sem UI; operacao via CLI",
      access: "terminal no host",
      summary: "Controller do tunnel que publica os hostnames do homelab.",
      commands: [
        "docker logs cloudflared --tail 100",
        "docker exec cloudflared cloudflared tunnel ingress validate",
        "cloudflared tunnel info 7e8e1c6e-613a-48bc-a265-a49788fb22be"
      ],
      notes: [
        "As regras de ingress vivem em /srv/homelab/cloudflared/config.yml."
      ]
    },
    {
      id: "tailscale",
      title: "Tailscale",
      endpoint: "profile tailnet / status off",
      auth: "TS_AUTHKEY vazio no estado atual",
      access: "terminal no host",
      summary: "Servico configurado, mas nao ativo porque falta a chave de autenticacao.",
      commands: [
        "docker compose -f /srv/homelab/compose/docker-compose.addons.yml --profile tailnet up -d tailscale",
        "docker logs tailscale --tail 50"
      ],
      notes: [
        "Preencha TS_AUTHKEY antes de tentar subir o container."
      ]
    },
    {
      id: "residual-grafana",
      title: "Residual Grafana",
      endpoint: "container quizzical_poitras",
      auth: "desconhecido",
      access: "terminal no host",
      summary: "Container residual fora do compose, sem portas publicadas e sem restart policy.",
      commands: [
        "docker inspect quizzical_poitras",
        "docker logs quizzical_poitras --tail 50"
      ],
      notes: [
        "Existe uma porta 3000/tcp apenas dentro do container, sem publicacao no host."
      ]
    },
    {
      id: "residual-tts",
      title: "Residual TTS",
      endpoint: "container musing_ramanujan",
      auth: "desconhecido",
      access: "terminal no host",
      summary: "Container residual de openai-edge-tts sem rota publica nem porta publicada no host.",
      commands: [
        "docker inspect musing_ramanujan",
        "docker logs musing_ramanujan --tail 50"
      ],
      notes: [
        "Trate como artefato residual ate decidir se ele deve ser removido ou incorporado."
      ]
    }
  ]
};

const surfaceLabels = {
  ui: "UI",
  "ui-api": "UI + API",
  "ui-docs": "UI + docs",
  api: "API",
  protocol: "protocolo",
  network: "rede",
  internal: "interno"
};

const accessLabels = {
  public: "publicado",
  local: "host local",
  protocol: "cli/api",
  internal: "interno",
  disabled: "off"
};

const statusLabels = {
  up: "up",
  off: "off",
  unmanaged: "unmanaged"
};

const serviceById = new Map(dashboardData.services.map((service) => [service.id, service]));

const state = {
  query: "",
  view: "all",
  themeChoice: readStoredTheme()
};

const servicesRoot = document.getElementById("services-root");
const servicesEmpty = document.getElementById("services-empty");
const guidesRoot = document.getElementById("guides-root");
const quickRoot = document.getElementById("quick-root");
const domainStripRoot = document.getElementById("domain-strip-root");
const groupNavRoot = document.getElementById("group-nav-root");
const searchInput = document.getElementById("search");
const viewButtons = Array.from(document.querySelectorAll(".view-button"));
const themeButtons = Array.from(document.querySelectorAll(".theme-button"));
const toast = document.getElementById("toast");

const coverageCount = document.getElementById("coverage-count");
const publicCount = document.getElementById("public-count");
const localCount = document.getElementById("local-count");
const guideCount = document.getElementById("guide-count");
const upCount = document.getElementById("up-count");
const nonUpCount = document.getElementById("non-up-count");

let toastTimer = null;

const themeMedia = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function readStoredTheme() {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "auto") {
    return stored;
  }
  return "auto";
}

function resolveTheme(choice) {
  if (choice === "light" || choice === "dark") {
    return choice;
  }
  return themeMedia && themeMedia.matches ? "dark" : "light";
}

function applyTheme(choice) {
  state.themeChoice = choice;
  const resolved = resolveTheme(choice);
  document.documentElement.dataset.themePreference = choice;
  document.documentElement.dataset.theme = resolved;

  themeButtons.forEach((button) => {
    const active = button.dataset.themeChoice === choice;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function persistTheme(choice) {
  localStorage.setItem(THEME_STORAGE_KEY, choice);
  applyTheme(choice);
}

function showToast(message) {
  if (!toast) return;

  toast.textContent = message;
  toast.hidden = false;

  if (toastTimer) {
    clearTimeout(toastTimer);
  }

  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 1800);
}

function fallbackCopy(text) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "absolute";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      fallbackCopy(text);
    }
    showToast(`${label} copiado`);
  } catch (error) {
    showToast("Nao foi possivel copiar");
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function matchesView(service) {
  if (state.view === "all") return true;
  if (state.view === "public") return service.access === "public";
  if (state.view === "local") return service.access === "local" || service.access === "protocol";
  if (state.view === "api") {
    return ["api", "protocol", "ui-api", "network"].includes(service.surface);
  }
  if (state.view === "internal") {
    return service.access === "internal" || service.access === "disabled" || service.status !== "up";
  }
  return true;
}

function searchableText(serviceOrGuide) {
  const text = [
    serviceOrGuide.name,
    serviceOrGuide.title,
    serviceOrGuide.summary,
    serviceOrGuide.auth,
    serviceOrGuide.access,
    serviceOrGuide.status,
    ...(serviceOrGuide.tags || []),
    ...(serviceOrGuide.notes || []),
    ...(serviceOrGuide.commands || []),
    ...((serviceOrGuide.endpoints || []).flatMap((endpointItem) => [endpointItem.label, endpointItem.value]))
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return text;
}

function matchesQuery(entry) {
  if (!state.query) return true;
  return searchableText(entry).includes(state.query);
}

function getFilteredServices() {
  return dashboardData.services.filter((service) => matchesView(service) && matchesQuery(service));
}

function getVisibleGuides(filteredServices) {
  const visibleGuideIds = new Set(filteredServices.map((service) => service.guideId).filter(Boolean));
  return dashboardData.guides.filter((guide) => {
    if (matchesQuery(guide)) return true;
    if (state.view === "all" && !state.query) return true;
    return visibleGuideIds.has(guide.id);
  });
}

function publicBrowserEndpoint(service) {
  return service.endpoints.find((endpointItem) => endpointItem.scope === "public" && /^https?:\/\//.test(endpointItem.href || endpointItem.value));
}

function renderStats() {
  const total = dashboardData.services.length;
  const published = dashboardData.services.filter((service) => service.access === "public").length;
  const localish = dashboardData.services.filter((service) => service.access === "local" || service.access === "protocol").length;
  const up = dashboardData.services.filter((service) => service.status === "up").length;

  coverageCount.textContent = `${total}/${total}`;
  publicCount.textContent = String(published);
  localCount.textContent = String(localish);
  guideCount.textContent = String(dashboardData.guides.length);
  upCount.textContent = String(up);
  nonUpCount.textContent = String(total - up);
}

function renderDomainStrip() {
  const seen = new Set();
  const chips = [];

  dashboardData.services.forEach((service) => {
    service.endpoints.forEach((endpointItem) => {
      const href = endpointItem.href || endpointItem.value;
      if (endpointItem.scope !== "public" || !/^https?:\/\//.test(href) || seen.has(href)) {
        return;
      }

      seen.add(href);
      chips.push(`
        <a class="domain-chip" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">
          <span class="domain-meta">${escapeHtml(service.name)}</span>
          <strong>${escapeHtml(endpointItem.label)}</strong>
          <span>${escapeHtml(href)}</span>
        </a>
      `);
    });
  });

  domainStripRoot.innerHTML = chips.join("");
}

function renderQuickLaunch() {
  quickRoot.innerHTML = dashboardData.quickLaunchIds
    .map((serviceId) => serviceById.get(serviceId))
    .filter(Boolean)
    .map((service) => {
      const openEndpoint = publicBrowserEndpoint(service);
      if (!openEndpoint) return "";

      return `
        <a class="quick-card" href="${escapeHtml(openEndpoint.href || openEndpoint.value)}" target="_blank" rel="noreferrer">
          <span class="domain-meta">${escapeHtml(accessLabels[service.access])}</span>
          <strong>${escapeHtml(service.name)}</strong>
          <span>${escapeHtml(service.summary)}</span>
        </a>
      `;
    })
    .join("");
}

function renderGroupNav() {
  if (!groupNavRoot) return;

  groupNavRoot.innerHTML = groupOrder
    .map((groupId) => {
      const meta = groupMeta[groupId];
      return `<a class="group-link" href="#group-${escapeHtml(groupId)}">${escapeHtml(meta.title)}</a>`;
    })
    .join("");
}

function endpointMarkup(service, endpointItem) {
  const href = endpointItem.href || endpointItem.value;
  const linkable = /^https?:\/\//.test(href) && endpointItem.scope === "public";
  const label = `${endpointItem.label} de ${service.name}`;
  const valueMarkup = linkable
    ? `<a class="endpoint-link" href="${escapeHtml(href)}" target="_blank" rel="noreferrer">${escapeHtml(endpointItem.value)}</a>`
    : escapeHtml(endpointItem.value);

  return `
    <div class="endpoint-item">
      <div>
        <span class="endpoint-label">${escapeHtml(endpointItem.label)}</span>
        <span class="endpoint-value">${valueMarkup}</span>
      </div>
      <button
        class="mini-button"
        type="button"
        data-copy="${escapeHtml(endpointItem.value)}"
        data-copy-label="${escapeHtml(label)}"
      >
        Copy
      </button>
    </div>
  `;
}

function actionMarkup(service) {
  const actions = [];
  const openEndpoint = publicBrowserEndpoint(service);

  if (openEndpoint) {
    actions.push(
      `<a class="action-link primary" href="${escapeHtml(openEndpoint.href || openEndpoint.value)}" target="_blank" rel="noreferrer">Abrir</a>`
    );
  }

  if (service.guideId) {
    actions.push(`<a class="action-link" href="#guide-${escapeHtml(service.guideId)}">Guia</a>`);
  }

  if (service.access !== "public") {
    actions.push(`<a class="action-link" href="https://terminal.homelab.example.com" target="_blank" rel="noreferrer">Terminal</a>`);
  }

  return actions.join("");
}

function serviceCardMarkup(service) {
  const endpoints = service.endpoints.length
    ? service.endpoints.map((endpointItem) => endpointMarkup(service, endpointItem)).join("")
    : `<div class="endpoint-item"><div><span class="endpoint-label">Sem endpoint publicado</span><span class="endpoint-value">Use o guia operacional ou o terminal do host.</span></div></div>`;

  const notes = (service.notes || []).slice(0, 2);
  const noteMarkup = notes.length
    ? `<ul class="service-notes">${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>`
    : "";

  const tags = (service.tags || [])
    .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
    .join("");

  return `
    <article class="service-card">
      <div class="service-head">
        <div>
          <span class="domain-meta">${escapeHtml(groupMeta[service.group].title)}</span>
          <h3 class="service-name">${escapeHtml(service.name)}</h3>
        </div>
        <div class="pill-row">
          <span class="pill status-${escapeHtml(service.status)}">${escapeHtml(statusLabels[service.status])}</span>
          <span class="pill access-${escapeHtml(service.access)}">${escapeHtml(accessLabels[service.access])}</span>
        </div>
      </div>

      <p class="service-summary">${escapeHtml(service.summary)}</p>

      <div class="meta-grid">
        <div class="meta-card">
          <span class="meta-label">tipo</span>
          <strong>${escapeHtml(surfaceLabels[service.surface])}</strong>
        </div>
        <div class="meta-card">
          <span class="meta-label">auth</span>
          <strong>${escapeHtml(service.auth)}</strong>
        </div>
      </div>

      <div class="endpoint-list">${endpoints}</div>
      ${noteMarkup}
      <div class="tag-row">${tags}</div>
      <div class="action-row">${actionMarkup(service)}</div>
    </article>
  `;
}

function renderServices() {
  const filteredServices = getFilteredServices();

  const groupedMarkup = groupOrder
    .map((groupId) => {
      const groupServices = filteredServices.filter((service) => service.group === groupId);
      if (!groupServices.length) return "";

      return `
        <section class="service-group" id="group-${escapeHtml(groupId)}">
          <div class="group-head">
            <div>
              <p class="section-kicker">${escapeHtml(groupId)}</p>
              <h3 class="group-title">${escapeHtml(groupMeta[groupId].title)}</h3>
              <p class="group-description">${escapeHtml(groupMeta[groupId].description)}</p>
            </div>
            <span class="group-count">${groupServices.length}</span>
          </div>
          <div class="service-grid">
            ${groupServices.map((service) => serviceCardMarkup(service)).join("")}
          </div>
        </section>
      `;
    })
    .join("");

  servicesRoot.innerHTML = groupedMarkup;
  servicesEmpty.hidden = Boolean(groupedMarkup);
}

function guideMarkup(guide) {
  const commands = guide.commands
    .map((command, index) => {
      const label = `comando ${index + 1} de ${guide.title}`;
      return `
        <div class="guide-command">
          <div class="guide-command-head">
            <span class="guide-label">Command ${index + 1}</span>
            <button
              class="mini-button"
              type="button"
              data-copy="${escapeHtml(command)}"
              data-copy-label="${escapeHtml(label)}"
            >
              Copy
            </button>
          </div>
          <pre class="guide-code"><code>${escapeHtml(command)}</code></pre>
        </div>
      `;
    })
    .join("");

  return `
    <details class="guide-card" id="guide-${escapeHtml(guide.id)}">
      <summary>
        <div>
          <span class="guide-label">${escapeHtml(guide.access)}</span>
          <h3 class="guide-title">${escapeHtml(guide.title)}</h3>
          <p class="guide-summary">${escapeHtml(guide.summary)}</p>
        </div>
        <span class="guide-endpoint">${escapeHtml(guide.endpoint)}</span>
      </summary>
      <div class="guide-body">
        <div class="guide-meta">
          <div class="guide-meta-card">
            <span class="guide-label">endpoint</span>
            <strong>${escapeHtml(guide.endpoint)}</strong>
          </div>
          <div class="guide-meta-card">
            <span class="guide-label">auth</span>
            <strong>${escapeHtml(guide.auth)}</strong>
          </div>
        </div>
        ${commands}
        <ul class="guide-notes">${guide.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join("")}</ul>
      </div>
    </details>
  `;
}

function renderGuides(filteredServices) {
  const guides = getVisibleGuides(filteredServices);
  guidesRoot.innerHTML = guides.map((guide) => guideMarkup(guide)).join("");
}

function rerender() {
  const filteredServices = getFilteredServices();
  renderServices();
  renderGuides(filteredServices);
}

searchInput.addEventListener("input", (event) => {
  state.query = event.target.value.trim().toLowerCase();
  rerender();
});

viewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    viewButtons.forEach((candidate) => {
      const active = candidate === button;
      candidate.classList.toggle("is-active", active);
      candidate.setAttribute("aria-pressed", String(active));
    });
    rerender();
  });
});

themeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    persistTheme(button.dataset.themeChoice);
  });
});

document.addEventListener("click", (event) => {
  const copyButton = event.target.closest("[data-copy]");
  if (!copyButton) return;

  copyText(copyButton.dataset.copy || "", copyButton.dataset.copyLabel || "valor");
});

if (themeMedia) {
  const handleThemeMedia = () => {
    if (state.themeChoice === "auto") {
      applyTheme("auto");
    }
  };

  if (typeof themeMedia.addEventListener === "function") {
    themeMedia.addEventListener("change", handleThemeMedia);
  } else if (typeof themeMedia.addListener === "function") {
    themeMedia.addListener(handleThemeMedia);
  }
}

applyTheme(state.themeChoice);
renderStats();
renderDomainStrip();
renderQuickLaunch();
renderGroupNav();
rerender();
