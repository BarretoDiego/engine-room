const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const site = path.resolve(__dirname, '../../apps/dashboard/site');
function service(id, name, group, status, summary, access = 'local') {
  return {
    id, name, group, status, summary, access, surface: 'ui',
    auth: 'Ambiente de demonstração',
    endpoints: [{ label: 'Nó sintético', scope: access, value: 'https://' + id + '.example.invalid' }],
    tags: [group], notes: [],
  };
}

const catalog = {
  quickLaunchIds: ['painel', 'grafana', 'arquivos'],
  services: [
    service('painel', 'Painel de operações', 'access', 'up', 'Inventário do laboratório de demonstração.', 'public'),
    service('console', 'Console de manutenção', 'access', 'off', 'Console do nó sintético de contingência.'),
    service('arquivos', 'Armazenamento', 'data', 'up', 'Arquivos de teste do nó sintético de dados.'),
    service('grafana', 'Grafana', 'monitoring', 'up', 'Painéis de métricas do nó sintético de monitoramento.'),
  ],
  guides: [],
};

async function capture() {
  const js = fs.readFileSync(path.join(site, 'app.js'), 'utf8');
  const catalogStart = js.indexOf('const dashboardData =');
  const catalogEnd = js.indexOf('const surfaceLabels =', catalogStart);
  if (catalogStart < 0 || catalogEnd < 0) throw new Error('Catálogo do Dashboard não encontrado');
  function demoLinks(source) {
    return source.replaceAll(/https:\/\/[\w.-]+\.diegobarreto\.dev/g, 'https://console.example.invalid');
  }
  const assets = {
    '/': ['text/html', demoLinks(fs.readFileSync(path.join(site, 'index.html'), 'utf8'))],
    '/app.js': ['text/javascript', demoLinks(js.slice(0, catalogStart) +
      'const dashboardData = ' + JSON.stringify(catalog) + ';\n\n' + js.slice(catalogEnd))],
    '/styles.css': ['text/css', fs.readFileSync(path.join(site, 'styles.css'))],
  };
  const server = http.createServer((request, response) => {
    const asset = Object.hasOwn(assets, request.url) && assets[request.url];
    if (request.method !== 'GET' || !asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'Content-Type': asset[0] }).end(asset[1]);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    browser = await chromium.launch(process.env.CHROME_PATH ?
      { executablePath: process.env.CHROME_PATH } : {});
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, colorScheme: 'dark' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ?
      route.continue() : route.abort());
    await page.goto(origin);
    await page.locator('#services-root').getByText('Painel de operações', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(__dirname, 'dashboard-inventario.png') });
    await page.locator('#search').fill('grafana');
    const services = page.locator('#services-root');
    await services.getByText('Grafana', { exact: true }).waitFor();
    if (await services.getByText('Painel de operações', { exact: true }).count()) {
      throw new Error('A busca não filtrou o inventário');
    }
    await page.evaluate(() => window.scrollTo(0, 410));
    await page.screenshot({ path: path.join(__dirname, 'dashboard-busca-servico.png') });
  } finally {
    await browser?.close();
    server.close();
  }
}

capture().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
