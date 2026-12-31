// Records real Open-Meteo responses for offline development and tests.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PRESET_CITIES } from '../src/domain/cities';
import { weatherUrl, airUrl } from '../src/infrastructure/open-meteo';

async function get(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return response.json();
}

async function main() {
  const cities: Record<string, { weather: unknown; air: unknown }> = {};
  for (const city of PRESET_CITIES) {
    const [weather, air] = await Promise.all([get(weatherUrl(city)), get(airUrl(city))]);
    cities[city.name] = { weather, air };
  }
  const dir = resolve(__dirname, '../src/infrastructure/fixtures');
  mkdirSync(dir, { recursive: true });
  const data = { recordedAt: new Date().toISOString(), source: 'Open-Meteo (https://open-meteo.com/)', cities };
  writeFileSync(resolve(dir, 'open-meteo.json'), JSON.stringify(data) + '\n');
  console.log(`Recorded ${Object.keys(cities).length} cities`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
