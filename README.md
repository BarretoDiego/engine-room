# Homelab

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
