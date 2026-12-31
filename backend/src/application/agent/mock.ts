// The offline model uses the same LangGraph tool loop as Gemini.
import { classifyAqi } from '../../domain/climate';
import type { Location } from '../../domain/cities';
import type { ToolTrace } from '../../domain/storage';
import type { Decision, PlannerInput, PlannerModel, ToolCall } from './types';

// Tool results are heterogeneous JSON objects rendered for the offline demo.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Data = Record<string, any>;

const KNOWN_CITIES = ['Delhi', 'Mumbai', 'Chandigarh', 'Bengaluru', 'London', 'Tokyo'];

function value(v: unknown, unit = ''): string {
  return v === null || v === undefined ? 'unavailable' : String(v) + unit;
}

export function mentionedCities(question: string): string[] {
  const found: { city: string; index: number }[] = [];
  const add = (city: string, index: number) => {
    if (!found.some((f) => f.city.toLowerCase() === city.toLowerCase())) found.push({ city, index });
  };

  for (const city of KNOWN_CITIES) {
    const match = new RegExp('\\b' + city + '\\b', 'i').exec(question);
    if (match) add(city, match.index);
  }

  // Recognize other capitalized city names after common prepositions.
  const pattern = /\b(?:in|for|at|about|compare|and|with|versus|vs\.?)\s+([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+)*)/g;
  for (const match of question.matchAll(pattern)) {
    const city = match[1]!;
    if (/^(US|PM|AQI|UV|I|Today|Tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/.test(city)) {
      continue;
    }
    const isKnown = KNOWN_CITIES.some((k) => {
      const lower = city.toLowerCase();
      return lower === k.toLowerCase() || lower.startsWith(k.toLowerCase() + ' ');
    });
    if (!isKnown) add(city, match.index);
  }
  return found.sort((a, b) => a.index - b.index).map((f) => f.city);
}

function render(trace: ToolTrace): string {
  if (!trace.ok) return 'Could not complete ' + trace.tool + ': ' + String(trace.result);
  const d = trace.result as Data;
  const source = d.source === 'recorded' ? 'Recorded data' : 'Live data';

  switch (trace.tool) {
    case 'get_city_conditions':
      return (
        d.city + ': ' + d.weather.condition + ', ' + value(d.weather.temperature, '°C') +
        ' (feels like ' + value(d.weather.apparentTemperature, '°C') + '), humidity ' +
        value(d.weather.humidity, '%') + '. US AQI is ' + value(d.air.usAqi) + ' — ' +
        d.air.category.label + '. PM2.5 is ' + value(d.air.pm25, ' µg/m³') + '. ' +
        d.air.category.advice + ' (' + source + ', observed ' +
        String(d.observedAt).replace('T', ' ') + ' local time.)'
      );
    case 'get_forecast': {
      const days = (d.daily as Data[])
        .map(
          (day) =>
            day.date + ': ' + day.condition + ', ' + value(day.minTemperature, '°C') + ' to ' +
            value(day.maxTemperature, '°C') + ', precipitation ' + value(day.precipitation, ' mm') + '.',
        )
        .join('\n');
      return 'Five-day forecast for ' + d.city + ' (' + source.toLowerCase() + '):' + '\n' + days;
    }
    case 'find_outdoor_window': {
      if (!d.bestWindow) return 'No outdoor-window data is available for ' + d.city + '.';
      const best = d.bestWindow as Data;
      const category = classifyAqi(best.usAqi as number);
      return (
        'In ' + d.city + ", the next 24 hours' lowest daytime US AQI is " + best.usAqi +
        ' (' + category.label + ') at ' + String(best.time).replace('T', ' ') +
        ' local time, with ' + value(best.temperature, '°C') + '. ' + category.advice + ' (' + source + '.)'
      );
    }
    case 'compare_cities': {
      const cities = d.cities as Data[];
      const lines = cities.map(
        (c, i) =>
          (i + 1) + '. ' + c.city + ': US AQI ' + value(c.usAqi) + ' (' + c.category.label + '), ' +
          value(c.temperature, '°C') + ', ' + c.condition + '.',
      );
      const first = cities[0];
      const intro =
        first && first.usAqi !== null
          ? first.city + ' has the lowest US AQI among these cities.'
          : 'Air quality readings are unavailable for these cities.';
      const recorded = cities.some((c) => c.source === 'recorded');
      return intro + '\n' + lines.join('\n') + '\n(' + (recorded ? 'Recorded data' : 'Live data') + '.)';
    }
    case 'get_saved_cities': {
      const cities = d.cities as Location[];
      return cities.length
        ? 'Your saved cities: ' + cities.map((c) => c.name).join(', ') + '.'
        : 'You have not saved any cities yet. Save a city from the Weather & Air Quality dashboard.';
    }
    default:
      return JSON.stringify(trace.result);
  }
}

export class MockClimateModel implements PlannerModel {
  async decide(input: PlannerInput): Promise<Decision> {
    if (input.rounds.length > 0) {
      const results = input.rounds.flatMap((r) => r.results);
      return { kind: 'answer', text: results.map(render).join('\n\n') };
    }

    const q = input.question.toLowerCase();
    const cities = mentionedCities(input.question);
    const city = cities[0] ?? input.city;
    let call: ToolCall;

    if (/\b(saved|favourites|favorites|bookmarked)\b/.test(q)) {
      call = { name: 'get_saved_cities', args: {} };
    } else if (cities.length >= 2 || /\b(compare|comparison|versus|vs)\b/.test(q)) {
      const list =
        cities.length >= 2
          ? cities.slice(0, 6)
          : [city, ...KNOWN_CITIES.filter((c) => c.toLowerCase() !== city.toLowerCase()).slice(0, 2)];
      call = { name: 'compare_cities', args: { cities: list } };
    } else if (/\b(run|running|walk|walking|outdoor|outdoors|exercise|cycle|cycling|jog|jogging|best time)\b/.test(q)) {
      call = { name: 'find_outdoor_window', args: { city } };
    } else if (/\b(forecast|tomorrow|rain|raining|week|upcoming|umbrella)\b/.test(q)) {
      call = { name: 'get_forecast', args: { city } };
    } else {
      call = { name: 'get_city_conditions', args: { city } };
    }

    if (!input.tools.some((t) => t.name === call.name)) {
      return { kind: 'answer', text: 'The requested climate tool is not enabled.' };
    }
    return { kind: 'tools', calls: [call] };
  }
}
