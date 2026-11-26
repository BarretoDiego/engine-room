# Homelab

## Engine Room para Android

Configure os agentes em **Ajustes**. O app mantém os endereços e o token salvos no SecureStore quando é atualizado.

Em builds pessoais, `apps/mobile/.env.local` pode definir `EXPO_PUBLIC_HOMELAB_URL`, `EXPO_PUBLIC_MAC_URL` e `EXPO_PUBLIC_RPI_URL`. Para configurar rotas alternativas para o Raspberry Pi, use `EXPO_PUBLIC_RPI_FALLBACK_URLS` com as URLs em ordem, separadas por vírgula. O WebDAV do PS4 usa o endereço fornecido pelo agente e aceita `EXPO_PUBLIC_PS4_WEBDAV_URL` como alternativa.

Faça exports públicos sem carregar o ambiente privado nem incorporar variáveis `EXPO_PUBLIC_*`.

```sh
cd apps/mobile
EXPO_NO_DOTENV=1 EXPO_NO_CLIENT_ENV_VARS=1 npx expo export --platform android
```

## Dashboard Web

### Inventário de serviços

![Dashboard Homelab com contadores, atalhos e cartões de serviços rotulados por estado e escopo.](docs/screenshots/dashboard-inventario.png)

O Dashboard Web exibe quatro serviços sintéticos no inventário local de demonstração. Os estados vêm do catálogo carregado pela página.

### Busca de serviços

![Campo de busca com grafana e apenas o cartão Grafana no inventário de monitoramento.](docs/screenshots/dashboard-busca-servico.png)

A consulta `grafana` filtra o inventário de demonstração para um único serviço.

### Reprodução

Dashboard estático do commit `d5b994b`, executado em Chromium. O script carrega a interface original com um catálogo sintético, substitui os destinos dos atalhos por domínios reservados e bloqueia requisições externas. Ele inicia um servidor em loopback, captura o inventário, digita `grafana` e verifica o resultado antes da segunda captura.

Com Node.js e Playwright disponíveis, rode na raiz do repositório:

```sh
node docs/screenshots/capture.cjs
```

Se o Playwright estiver instalado fora do repositório, use `NODE_PATH` apontando para o diretório `node_modules` que o contém. Para usar um Chrome já instalado, informe seu executável em `CHROME_PATH`. O [manifesto](docs/screenshots/manifest.json) registra as imagens para o Portal.

### Telas pendentes

- macOS e Android: painel de nós, métricas ao vivo, análise de disco e duplicados, desinstalação, manutenção e logs. Essas telas precisam de uma sessão nativa isolada com um agente de demonstração.
- Wake-on-LAN, limpeza e gestão do S24: a captura requer um ambiente de teste que simule os efeitos sobre os dispositivos.
