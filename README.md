# MiniLoop

A small, friendly social feed for short updates and kind conversations. MiniLoop lets visitors share a text post, see the newest community posts, like posts, and leave replies. The timeline refreshes new activity in real time over Server-Sent Events.

## Built with

React, TypeScript, Vite, Express, tRPC starter infrastructure, Drizzle ORM, and the project's managed MySQL database.

## Local development

The Webdev workspace supplies the project environment, including `DATABASE_URL` for the managed database. Start the full-stack app with:

```sh
pnpm dev
```

Generate and apply additive database migrations after changing `drizzle/schema.ts` with:

```sh
pnpm exec drizzle-kit generate
pnpm db:migrate
```

Run checks and a production build with `pnpm check` and `pnpm build`.

## Data and privacy

The feed is a shared community timeline. Posts, likes, and comments are stored in the project's database and are visible to anyone who can access the published site. An empty feed is initialized with three clearly sample welcome posts. Visitors do not need an account: MiniLoop assigns a browser-scoped visitor ID and stores a chosen display name in local browser storage. This is a lightweight community prototype, not verified identity or private messaging.

`server/_core/publicConfig.ts` exposes only named public runtime values. Private keys stay server-side. The platform serves managed `/manus-storage/` assets; the application does not register a second proxy.

Platform configuration is readable and editable through `webdev.config`. Default settings are initial values, not enforced constraints. The agent may modify the files, commands and configuration or follow the flexible guide for another stack.
