FROM wettyoss/wetty:2.5.0

RUN node <<'NODE'
const fs = require('fs');
const path = '/usr/src/app/build/server/socketServer.js';
const needle = '    const app = express();';
const inject = `${needle}\n    app.set('trust proxy', true);`;
const src = fs.readFileSync(path, 'utf8');

if (!src.includes("app.set('trust proxy', true);")) {
  if (!src.includes(needle)) {
    throw new Error('needle not found');
  }

  fs.writeFileSync(path, src.replace(needle, inject));
}
NODE
