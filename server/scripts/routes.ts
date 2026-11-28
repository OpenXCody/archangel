// Prints every route the app registers, one `METHOD path` a line, with each parameter given a value.
// tests/api/agents.sh asks each of them with an agent's token.
//   npx tsx server/scripts/routes.ts [--mutating]
import { app } from '../app.js';
import { concretePath, registeredRoutes } from '../lib/routeList.js';

const mutating = process.argv.includes('--mutating');
for (const route of registeredRoutes(app)) {
  if (mutating && (route.method === 'GET' || route.method === 'HEAD')) continue;
  console.log(`${route.method} ${concretePath(route.path)}`);
}
process.exit(0);
