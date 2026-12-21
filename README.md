# ORBINETRA
## THE WORLD. UNFILTERED.

A Global Live News, Historical News and World Events Intelligence Platform built with the MERN stack, an interactive Three.js 3D Earth, ISO 3166-1 country exploration, timezone-aware historical & event-date archives, and verified publisher attribution.

## Architecture Overview

- **Frontend (`client/`):** React 18, Vite 6, React Router v6, Framer Motion, Three.js WebGL (lazy-loaded 3D Earth with 2D orbital fallback), Lucide icons, PWA Web App Manifest (`site.webmanifest`), and modular CSS3 (Deep Emerald / Midnight Navy / Soft White theme system).
- **Backend (`server/`):** Node.js (ESM), Express.js REST APIs + Server-Sent Events (`/api/news/stream`), adapter-based news ingestion pipeline (`fast-xml-parser` for official RSS/Atom feeds + NewsAPI.ai / Event Registry, NewsCatcher v3, The Guardian, GNews v4, and NewsAPI.org v2 adapters), Zod validation, Helmet, CORS, rate limiting, bcryptjs, and HTTP-only JWT cookies.
- **Database (MongoDB + Mongoose):** `Article`, `NewsEvent`, `NewsSource`, `SyncJob`, `ProviderStatus`, `User`, `ContactMessage`, and `Subscriber` collections with multi-key deduplication and geographic/temporal indexes.

## Key Capabilities

1. **Global 3D & Multi-Page Experience:**
   - Lazy-loaded interactive Three.js 3D rotating Earth with clickable global news hub beacons, Fresnel atmospheric glow, reduced-motion support, and 2D fallback.
   - Multi-page newsroom experience: Home, Latest, Breaking (last 12 hours), World, Country News Explorer, National, Regional, Politics, Business, Technology, Science, Health, Sports, Entertainment, Education, Crime & Safety, Environment, Search, Article Details, Historical & Event Archive, Saved Articles, User Profile, Settings, About & Sources, and Contact & Support.
2. **ISO Country Selection & Historical Archive:**
   - Top-bar searchable ISO 3166-1 country selector (flags, codes, aliases, alphabetical sorting).
   - Geographic scope toggle distinguishing **News About Country** vs. **Domestic Publishers**.
   - Dual date search modes: **Published News** (`publishedAt`) vs. **Events & Incidents** (`eventOccurredAt`, NewsAPI.ai `/event/getEvents`).
   - Timezone-aware UTC boundaries across a rolling 10-year window (`Today`, `Yesterday`, `Past 7 Days`, `Past 30 Days`, `Specific Date`, `Custom Range`).
   - Transparent provider failure classification (`PLAN_RESTRICTION`, `PROVIDER_QUOTA_EXCEEDED`, `RATE_LIMITED`, `AUTHENTICATION_ERROR`, `PROVIDER_UNAVAILABLE`) so API errors are never masked as empty news.
3. **Authentic Live News Ingestion Engine:**
   - **Active out of the box:** Official public RSS/Atom feeds across 21 global publisher feeds (BBC News, NPR, The Hindu, DW, France 24, Al Jazeera, CBC, ABC Australia, CNA, NHK World) without scraping protected HTML bodies.
   - **API adapters:** NewsAPI.ai / Event Registry (`NEWSAPI_AI_API_KEY`, including `minuteStreamArticles` cursor polling & `/usage` token monitoring), World News API (`WORLD_NEWS_API_KEY`), AllNewsAPI (`ALLNEWSAPI_KEY`), GNews API v4 (`GNEWS_API_KEY`), NewsAPI.org v2 (`NEWS_API_KEY`), NewsCatcher v3 (`NEWSCATCHER_API_KEY`), and The Guardian Open Platform (`GUARDIAN_API_KEY`).

## Project Folder & Setup (`ORBINETRA THE WORLD. UNFILTERED.`)

Local workspace folder: `ORBINETRA THE WORLD. UNFILTERED.`

### Quick Start

1. Install dependencies from the repository root:

   ```bash
   npm install
   ```

2. Configure environment variables using `.env.example`:

   ```bash
   cp .env.example .env
   ```

   Set a strong `JWT_SECRET`, your `MONGODB_URI`, and any licensed provider keys (`NEWSAPI_AI_API_KEY`, `GNEWS_API_KEY`, `NEWS_API_KEY`, `GUARDIAN_API_KEY`, `NEWSCATCHER_API_KEY`). Official publisher RSS feeds work immediately without API keys.

3. Synchronize live publisher articles into MongoDB:

   ```bash
   npm run sync
   ```

4. Start both frontend (`http://localhost:5173`) and backend (`http://localhost:5001`):

   ```bash
   npm run dev
   ```

5. Run tests and production build:

   ```bash
   npm test
   npm run build
   ```

## Database (`orbinetra`)

Local MongoDB uses the database name `orbinetra` (`MONGODB_URI=mongodb://127.0.0.1:27017/orbinetra`) because MongoDB database names cannot contain spaces or dots. Back up collections with:

```bash
mongodump --db=orbinetra --out=./mongo-backup
```

## Core API Endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | API & ORBINETRA service health check |
| GET | `/api/news` / `/api/articles` | Paginated, filtered, sorted live articles |
| GET | `/api/news/latest` | Latest synchronized publisher articles |
| GET | `/api/articles/:slug` | Single article detail + related stories |
| GET | `/api/countries` / `/api/news/countries` | Full ISO 3166-1 country dataset with flags |
| GET | `/api/news/country/:countryCode` | Country-scoped live & archived articles |
| GET | `/api/news/by-date` / `/api/news/by-event-date` / `/api/news/archive` | Combined country, scope, timezone-aware date/range, event vs published mode, category, search & pagination |
| GET | `/api/news/date-availability` | Monthly archive coverage calendar counts |
| GET | `/api/news/sources` | Registered publisher feed metadata |
| GET | `/api/news/sync-status` | Latest `SyncJob` summary, archive status & article count |
| GET | `/api/news/stream` | SSE stream pushing backend sync completion notifications |
| GET | `/api/providers/status` | Adapter health, token quota & capability metadata |
| POST | `/api/news/refresh` | Cooldown-protected manual provider synchronization |
| POST | `/api/auth/register` / `login` / `logout` | Account authentication (HTTP-only JWT cookie) |
| GET | `/api/auth/me` | Current authenticated user |
| GET/POST | `/api/users/bookmarks` | Saved reading list sync |
| PATCH | `/api/users/profile` / `preferences` | Profile & theme/3D/timezone preferences |
| POST | `/api/contact` / `/api/newsletter` | Support inquiries & Weekly Perspective signup |
