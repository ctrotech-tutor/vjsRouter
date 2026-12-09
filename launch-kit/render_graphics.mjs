// Render the authored SVG campaign assets to PNG using @resvg/resvg-js.
// Install the package in a separate tools folder or run this with a compatible local install.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const directory = path.join(path.dirname(fileURLToPath(import.meta.url)), 'graphics');
for (const name of fs.readdirSync(directory).filter((file) => file.endsWith('.svg'))) {
  const source = fs.readFileSync(path.join(directory, name));
  const png = new Resvg(source, { fitTo: { mode: 'original' } }).render().asPng();
  fs.writeFileSync(path.join(directory, name.replace(/\.svg$/, '.png')), png);
}
