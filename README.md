# ClearSky — Climate & Air Quality Dashboard

[![CI](https://github.com/msethi2012/climate-air-quality-dashboard/actions/workflows/ci.yml/badge.svg)](https://github.com/msethi2012/climate-air-quality-dashboard/actions/workflows/ci.yml)
[![Backend coverage](https://img.shields.io/badge/backend%20coverage-99.54%25%20lines-brightgreen)](#testing)

A full-stack climate and air-quality dashboard with user sign-in. It combines keyless [Open-Meteo](https://open-meteo.com/) weather and air-quality data with a LangGraph.js agent powered by Gemini on Vertex AI. The whole app runs offline in mock mode without any cloud account or API key.

**Stack:** TypeScript, Node.js, Express 5, MongoDB, React 19, Vite, LangGraph.js, Google Gen AI SDK.

## Modules

1. **Weather & Air Quality** — search cities, view current weather, US and European AQI, six pollutants, the next 24 hours and a five-day forecast. Compare cities, find the daytime hour with the lowest AQI, and save favorite cities to your account.
2. **AI Climate Insights** — ask questions in natural language. The agent calls tools for current conditions, forecasts, outdoor planning, city comparisons and your saved cities. Answers preserve conversation history and show the tool results used.

3. **Historical climate trends** — explore annual temperature, precipitation, hot days and seasonal rainfall from 2010 to 2025 using the [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api). Switch chart metrics, choose a city and year range, and download annual data as CSV.

## Architecture

~~~mermaid
flowchart LR
    UI[React + Vite dashboard] -->|REST + JWT| API[Express API]
    API --> Auth[Authentication service]
    API --> Registry[Authenticated module registry]
    Registry --> Climate[Weather & Air Quality module]
    Registry --> Insights[AI Climate Insights module]
    Registry --> History[Historical climate trends module]
    History --> Archive[Open-Meteo archive / recorded daily history]
    Insights --> Graph[LangGraph.js agent]
    Graph --> Gemini[Gemini on Vertex AI / offline mock model]
    Graph -->|validated tool calls| Climate
    Climate --> Cache[Cached climate provider]
    Cache --> Meteo[Open-Meteo weather, air quality and geocoding]
    Cache --> Fixtures[Recorded JSON fixtures]
    Auth --> Repo[Repository interface]
    Registry --> Repo
    Repo --> Mongo[(MongoDB / in-memory)]
    Secrets[Google Secret Manager / environment] --> Config[Settings loader]
    Config --> API
~~~

Backend layers:

- \`backend/src/domain\` — entities, validation schemas and air-quality rules.
- \`backend/src/application\` — authentication and the LangGraph agent.
- \`backend/src/infrastructure\` — settings, Open-Meteo providers and persistence.
- \`backend/src/modules\` — plug-in dashboard modules and their routes.
- \`backend/src/interface\` — Express HTTP layer.
- \`backend/src/bootstrap.ts\` — dependency wiring.

### Adding a module

Implement \`DashboardModule\` in \`backend/src/modules/\`, add it to \`backend/src/modules/index.ts\`, and register its React view in \`frontend/src/App.tsx\`. Include its id in \`ENABLED_MODULES\`. Dependencies are enabled automatically, and any tools a module contributes become available to the AI agent. All module routes require authentication.

## Quick start

Requires Node.js 22 or newer (Node.js 24 recommended).

~~~bash
git clone https://github.com/msethi2012/climate-air-quality-dashboard.git
cd climate-air-quality-dashboard
npm ci
cp .env.example .env
npm run dev
~~~

Open **http://localhost:5173**, click **Use demo account**, then **Sign in**.

| Demo email | Demo password |
| --- | --- |
| demo@example.com | ClimateDemo123! |

You can also create your own account. The default mock mode stores users, favorites and conversations in memory, so they reset when the backend restarts.

The six recorded cities are Delhi, Mumbai, Chandigarh, Bengaluru, London and Tokyo. Live mode supports worldwide city search through Open-Meteo geocoding.

### Production build

~~~bash
npm run build
npm start
~~~

Open **http://localhost:8080**. Express serves both the built frontend and the API.

### Live data and Gemini

Set these values in \`.env\`:

~~~dotenv
APP_MODE=live
GCP_PROJECT=your-google-cloud-project
GCP_LOCATION=global
JWT_SECRET=replace-with-a-random-secret-of-at-least-32-characters
~~~

Authenticate locally with \`gcloud auth application-default login\` and enable the Vertex AI API in your project. Register a new account on first use, because the public demo account is disabled by default in live mode.

To try live weather without Vertex AI, use:

~~~dotenv
APP_MODE=mock
DATA_MODE=live
AI_MODE=mock
JWT_SECRET=replace-with-a-random-secret-of-at-least-32-characters
~~~

### Docker

~~~bash
docker build -t climate-air-quality-dashboard .
docker run --rm -p 8080:8080 climate-air-quality-dashboard

# Or run with persistent MongoDB:
docker compose up --build
~~~

Open http://localhost:8080.

## API

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | /api/health | Health and current modes |
| GET | /api/auth/demo | Offline demo login availability |
| POST | /api/auth/register | Register with name, email and password |
| POST | /api/auth/login | Sign in and receive a bearer token |
| GET | /api/auth/me | Current user |
| GET | /api/modules | Enabled modules |
| GET | /api/modules/climate/cities?q=Tokyo | List or search cities |
| GET | /api/modules/climate/report?name=Delhi&latitude=28.6139&longitude=77.2090 | Climate report |
| POST | /api/modules/climate/compare | Compare 2–6 locations |
| GET, POST, DELETE | /api/modules/climate/favorites | Manage saved cities |
| GET | /api/modules/history/report?name=Delhi&latitude=28.6139&longitude=77.2090&startYear=2016&endYear=2025 | Historical annual and seasonal climate trends |
| GET | /api/modules/insights/tools | List agent tools |
| POST | /api/modules/insights/ask | Ask a question with \`question\` and \`city\` |
| GET, DELETE | /api/modules/insights/history | Read or clear your conversation history |

Send \`Authorization: Bearer <token>\` for all module endpoints. Passwords are hashed with scrypt.

### Historical climate details

`GET /api/modules/history/report` requires authentication. It accepts `name`, optional `country`, `latitude`, `longitude`, and optional `startYear` and `endYear`. Years must be between 2010 and 2025; the default is 2016–2025.

The module aggregates daily observations into annual and monthly statistics. Temperature anomalies are relative to the average annual temperature of the selected period. The trend is a linear regression expressed in °C per decade. Hot days have a maximum temperature of at least 35°C; wet days have at least 1 mm of precipitation. Missing observations are excluded rather than counted as zero.

Live history responses use the existing cache duration. Offline mode includes compressed recordings of daily Open-Meteo responses for the six preset cities, recorded on 2 January 2027. The AI assistant can also request these trends through the `get_historical_climate` tool. If an existing deployment explicitly sets `ENABLED_MODULES`, add `history` to that list to enable the module.

## Secrets & configuration

Open-Meteo requires no API key. Vertex AI and Google Secret Manager use Application Default Credentials; no service-account key needs to be stored in this repository.

- **Local:** keep configuration and secrets in the gitignored root \`.env\`. Only \`.env.example\`, with placeholders, is committed.
- **CI:** GitHub Actions can supply \`JWT_SECRET\`, \`MONGODB_URI\` and \`DEMO_USER_PASSWORD\` as repository secrets. CI uses mock mode and in-memory storage even when those secrets are absent. Tests generate their own isolated test settings.
- **Production:** set \`SECRETS_PROVIDER=google\`. The settings loader reads the latest versions of \`climate-jwt-secret\`, \`climate-mongodb-uri\` and \`climate-demo-user-password\` from Google Secret Manager. If a secret does not exist, it falls back to the corresponding environment variable. Permission and connectivity errors stop startup.
- **Scanning:** Gitleaks scans the Git history in CI. Run it locally with \`gitleaks git --redact .\`.
- No secrets are bundled into the frontend.

| Variable | Default | Purpose |
| --- | --- | --- |
| \`APP_MODE\` | \`mock\` | \`mock\` or \`live\`; controls data and AI unless overridden |
| \`DATA_MODE\` | value of \`APP_MODE\` | Recorded or live Open-Meteo data |
| \`AI_MODE\` | value of \`APP_MODE\` | Offline model or Gemini on Vertex AI |
| \`NODE_ENV\` | \`development\` | Development, test or production |
| \`PORT\` | \`8080\` | Backend port |
| \`SECRETS_PROVIDER\` | \`env\` | \`env\` or \`google\` |
| \`GCP_PROJECT\` | empty | Google Cloud project |
| \`GCP_LOCATION\` | \`global\` | Vertex AI location |
| \`GEMINI_MODEL\` | \`gemini-3.8-flash\` | Gemini model id |
| \`GOOGLE_APPLICATION_CREDENTIALS\` | unset | Optional local path to Google credentials |
| \`JWT_SECRET\` | random in offline mock mode | Signing secret, at least 32 characters |
| \`JWT_EXPIRES_IN_SECONDS\` | \`43200\` | Session lifetime |
| \`DB_MODE\` | \`mongo\` if URI is set, otherwise \`memory\` | Storage backend |
| \`MONGODB_URI\` | empty | MongoDB connection string |
| \`MONGODB_DB\` | \`climate_dashboard\` | MongoDB database name |
| \`ENABLE_DEMO_USER\` | true only in fully offline mode | Seed a demo account |
| \`DEMO_USER_EMAIL\` | \`demo@example.com\` | Demo account email |
| \`DEMO_USER_PASSWORD\` | offline demo password | Demo password; required to enable demo in live mode |
| \`CORS_ORIGINS\` | localhost:5173 and 127.0.0.1:5173 | Comma-separated allowed browser origins |
| \`CACHE_TTL_SECONDS\` | \`600\` | Climate report cache lifetime |
| \`TRUST_PROXY\` | \`0\` | Number of trusted reverse proxies |
| \`ENABLED_MODULES\` | \`climate,insights,history\` | Modules to load |

## Testing

~~~bash
npm run lint
npm run test:backend       # Jest + Supertest; fails below 90% coverage
npm run test:frontend      # Vitest + React Testing Library
npm run build
cd frontend && npx playwright install chromium && cd ..
npm run test:e2e           # Playwright against the built mock backend
~~~

All tests run offline. Jest enforces at least 90% for statements, branches, functions and lines across the backend source. The coverage badge records the initial measured result; each CI run uploads the current coverage report and publishes a summary.

To refresh the recorded fixtures when you have internet access:

~~~bash
npm run record -w backend
~~~

## Deploy to Cloud Run

Create persistent MongoDB storage before a live deployment. Without MongoDB, Cloud Run instances use separate, temporary in-memory storage.

~~~bash
export GCP_PROJECT=your-google-cloud-project
export REGION=us-central1
gcloud config set project "$GCP_PROJECT"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com aiplatform.googleapis.com secretmanager.googleapis.com

gcloud artifacts repositories create clearsky --repository-format=docker --location="$REGION"

gcloud iam service-accounts create clearsky-runtime
SA="clearsky-runtime@\${GCP_PROJECT}.iam.gserviceaccount.com"

openssl rand -hex 48 | tr -d '\n' | gcloud secrets create climate-jwt-secret --data-file=-
printf '%s' "$MONGODB_URI" | gcloud secrets create climate-mongodb-uri --data-file=-

gcloud projects add-iam-policy-binding "$GCP_PROJECT" --member="serviceAccount:$SA" --role=roles/aiplatform.user
for secret in climate-jwt-secret climate-mongodb-uri; do
  gcloud secrets add-iam-policy-binding "$secret" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor
done

export IMAGE="$REGION-docker.pkg.dev/$GCP_PROJECT/clearsky/climate-air-quality-dashboard:latest"
gcloud builds submit --config cloudbuild.yaml --substitutions "_IMAGE=$IMAGE" .
gcloud run deploy climate-air-quality-dashboard \
  --image "$IMAGE" --region "$REGION" --allow-unauthenticated \
  --service-account "$SA" \
  --set-env-vars "APP_MODE=live,SECRETS_PROVIDER=google,GCP_PROJECT=$GCP_PROJECT,GCP_LOCATION=global,TRUST_PROXY=1"
~~~

Export your MongoDB connection string as \`MONGODB_URI\` in your shell before creating that secret. Grant Cloud Build permission to push to the Artifact Registry repository if its service account does not already have it.

The manual **Deploy to Cloud Run** GitHub Actions workflow can deploy the same app. It is disabled by default. To enable it, configure repository secrets \`GCP_PROJECT_ID\`, \`GCP_WORKLOAD_IDENTITY_PROVIDER\` and \`GCP_SERVICE_ACCOUNT\`, then set the repository variable \`ENABLE_CLOUD_RUN_DEPLOY\` to \`true\`.

## Data and limitations

Weather and air-quality data are provided by [Open-Meteo](https://open-meteo.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Air-quality data include Copernicus Atmosphere Monitoring Service (CAMS) data. The free Open-Meteo API is intended for non-commercial use. Health advice is general information and does not replace official local advisories.

## License

MIT
