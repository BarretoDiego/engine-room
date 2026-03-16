# VS Code Server

VS Code rodando no servidor via code-server.

## Acesso

- URL: https://code.homelab.example.com
- Senha: Consulte a variável VSCODE_PASSWORD em /srv/homelab/env/.env

## Configuração Cloudflare Zero Trust

### 1. Criar Aplicação Zero Trust

1. Acesse o Cloudflare Dashboard
2. Vá para Zero Trust > Access > Applications
3. Clique em "Add an application"
4. Selecione "Self-hosted"
5. Configure:
   - **Application Name**: VS Code Server
   - **Session Duration**: 24h (ou conforme necessário)
   - **Custom hostname**: code.homelab.example.com

### 2. Configurar Authentication

1. Em "Identity Providers", adicione:
   - Email (recomendado)
   - Google Auth
   - GitHub Auth
2. Configure as permissões conforme sua política de acesso

### 3. Configurar Policies

1. Crie uma policy com as regras:
   - Email: `voce@diegobarreto.dev` (acesso completo)
   - OU adicione domínios permitidos (ex: `*@diegobarreto.dev`)
2. Configure as ações:
   - Allow para usuários permitidos
   - Block para outros

### 4. Configurar IP/Geographic Restrictions (opcional)

1. Em "Configure rules for when to require authentication":
   - Skip authentication para IPs permitidos (ex: sua home IP)
   - Configure geoblocking conforme necessário

### 5. Configuração Avançada (opcional)

1. Enable device posture checks
2. Configure session timeout
3. Enable MFA para maior segurança

## Persistência

- Dados de usuário: /srv/homelab/data/code-server-data
- Extensões: /srv/homelab/data/code-server-extensions
- Projetos: /srv/homelab/workspaces

## Manutenção

```bash
# Reconstruir o container
cd /srv/homelab/compose
docker-compose build code-server
docker-compose up -d code-server

# Ver logs
docker logs code-server -f

# Reiniciar
docker restart code-server
```

## Atualização

Para atualizar o code-server, edite a versão no Dockerfile e rebuild:
```bash
docker-compose build --no-cache code-server
docker-compose up -d code-server
```
