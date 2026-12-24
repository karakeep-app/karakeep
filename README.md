<div align="center">
    <a href="https://github.com/karakeep-app/karakeep/actions/workflows/ci.yml">
        <img alt="GitHub Actions Workflow Status" src="https://img.shields.io/github/actions/workflow/status/karakeep-app/karakeep/ci.yml" />
    </a>
    <a href="https://github.com/karakeep-app/karakeep/releases">
        <img alt="GitHub Release" src="https://img.shields.io/github/v/release/karakeep-app/karakeep" />
    </a>
    <a href="https://discord.gg/NrgeYywsFh">
        <img alt="Discord" src="https://img.shields.io/discord/1223681308962721802?label=chat%20on%20discord" />
    </a>
</div>

# <picture><source media="(prefers-color-scheme: dark)" srcset="./screenshots/logo-white.png" /><img alt="Karakeep" height="50px" src="./screenshots/logo.png" /></picture>

Karakeep (previously Hoarder) is a self-hostable bookmark-everything app with a touch of AI for the data hoarders out there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/static/img/screenshots/homepage-dark.png" />
  <img alt="Karakeep dashboard with saved links, tags, and lists" src="./screenshots/homepage.png" />
</picture>

## Features

- Bookmark links, take simple notes and store images and pdfs.
- Automatic fetching for link titles, descriptions and images.
- Sort your bookmarks into lists.
- Collaborate with others on the same list.
- Full text & semantic search of all the content stored.
- LLM-based automatic tagging and summarization. With supports for local models using ollama!
- LLM Agents (e.g. OpenClaw, Hermes) friendly with powerful [CLI](https://docs.karakeep.com/integrations/command-line), and [official skills](https://docs.karakeep.com/integrations/agentic-skills).
- Official [MCP server](https://docs.karakeep.com/integrations/mcp) for Claude, Cursor, Codex and other AI assistants. On Karakeep Cloud, connect it from [Claude's directory](https://claude.ai/plugins/id/plugin_017rxRut82e2eEGvANx6Cqbk?via=directory). You can also connect to the remote server at `/mcp` and sign in with OAuth, or run [`@karakeep/mcp`](https://www.npmjs.com/package/@karakeep/mcp) locally.
- Rule-based engine for customized management.
- OCR for extracting text from images.
- [Chrome plugin](https://chromewebstore.google.com/detail/karakeep/kgcjekpmcjjogibpjebkhaanilehneje), [Firefox addon](https://addons.mozilla.org/en-US/firefox/addon/karakeep/), and [Safari extension](https://apps.apple.com/gb/app/karakeep-app/id6479258022?platform=mac) for quick bookmarking.
- An [iOS app](https://apps.apple.com/us/app/karakeep-app/id6479258022), and an [Android app](https://play.google.com/store/apps/details?id=app.hoarder.hoardermobile&pcampaignid=web_share).
- Mobile offline reading.
- Auto hoarding from RSS feeds.
- REST API and multiple clients.
- Multi-language support.
- Mark and store highlights from your hoarded content.
- Full page archival (using [monolith](https://github.com/Y2Z/monolith)) to protect against link rot.
- Auto video archiving using [yt-dlp](https://github.com/yt-dlp/yt-dlp).
- Bulk actions support.
- SSO support.
- Dark mode support.
- Self-hosting first.
- Bookmark importers from browsers (Chrome, Firefox and others), Pocket, Omnivore, Linkwarden, Instapaper, Readwise Reader, Matter, mymind, OneTab, Tab Session Manager, Instagram Saved and TikTok Favorites.
- Automatic sync with browser bookmarks via [floccus](https://floccus.org/).

## Documentation

- [Installation](https://docs.karakeep.com/Installation/docker)
- [Configuration](https://docs.karakeep.com/configuration)
- [Screenshots](https://docs.karakeep.com/screenshots)
- [Security Considerations](https://docs.karakeep.com/security-considerations)
- [Development](https://docs.karakeep.com/Development/setup)

## Demo

You can access the demo at [https://try.karakeep.com](https://try.karakeep.com). Login with the following creds:

email:
```
demo@karakeep.app
```
password:
```
demodemo
```

The demo is seeded with some content, but it's in read-only mode to prevent abuse.

## About the name

The name Karakeep is inspired by the Arabic word "كراكيب" (karakeeb), a colloquial term commonly used to refer to miscellaneous clutter, odds and ends, or items that may seem disorganized but often hold personal value or hidden usefulness. It evokes the image of a messy drawer or forgotten box, full of stuff you can't quite throw away—because somehow, it matters (or more likely, because you're a hoarder!).

## Stack

- [NextJS](https://nextjs.org/) for the web app. Using app router.
- [Drizzle](https://orm.drizzle.team/) for the database and its migrations.
- [Better Auth](https://www.better-auth.com) for authentication.
- [tRPC](https://trpc.io) for client->server communication.
- [Puppeteer](https://pptr.dev/) for crawling the bookmarks.
- [OpenAI](https://openai.com/) because AI is so hot right now.
- [Meilisearch](https://meilisearch.com) for the full content search.

## Why did I build it?

I browse reddit, twitter and hackernews a lot from my phone. I frequently find interesting stuff (articles, tools, etc) that I'd like to bookmark and read later when I'm in front of a laptop. Typical read-it-later apps usecase. Initially, I was using [Pocket](https://getpocket.com) for that. Then I got into self-hosting and I wanted to self-host this usecase. I used [memos](https://github.com/usememos/memos) for those quick notes and I loved it but it was lacking some features that I found important for that usecase such as link previews and automatic tagging (more on that in the next section).

I'm a systems engineer in my day job (and have been for the past 7 years). I didn't want to get too detached from the web development world. I decided to build this app as a way to keep my hand dirty with web development, and at the same time, build something that I care about and use every day.

## Alternatives

- [memos](https://github.com/usememos/memos): I love memos. I have it running on my home server and it's one of my most used self-hosted apps. It doesn't, however, archive or preview the links shared in it. It's just that I dump a lot of links there and I'd have loved if I'd be able to figure which link is that by just looking at my timeline. Also, given the variety of things I dump there, I'd have loved if it does some sort of automatic tagging for what I save there. This is exactly the usecase that I'm trying to tackle with Karakeep.
- [mymind](https://mymind.com/): Mymind is the closest alternative to this project and from where I drew a lot of inspirations. It's a commercial product though.
- [raindrop](https://raindrop.io): A polished open source bookmark manager that supports links, images and files. It's not self-hostable though.
- Bookmark managers (mostly focused on bookmarking links):
    - [Pocket](https://getpocket.com) (Dead): Pocket is what hooked me into the whole idea of read-it-later apps. I used it [a lot](https://blog.mbassem.com/2019/01/27/favorite-articles-2018/). However, I recently got into home-labbing and became obsessed with the idea of running my services in my home server. Karakeep is meant to be a self-hosting first app. Mozilla recently announced that it's shutting down pocket.
    - [Linkwarden](https://linkwarden.app/): An open-source self-hostable bookmark manager that I ran for a bit in my homelab. It's focused mostly on links and supports collaborative collections.
    - [Wallabag](https://wallabag.it): Wallabag is a well-established open source read-it-later app written in php.
    - [Shiori](https://github.com/go-shiori/shiori): Shiori is meant to be an open source pocket clone written in Go.

## Translations

Translations live in [`apps/web/lib/i18n/locales`](apps/web/lib/i18n/locales), one `translation.json` per language, with English (`en`) as the source. To fix or improve a translation, open a pull request that edits the relevant file.

## Karakeep Cloud ☁️

If you're not comfortable with self-hosting, you can use our managed Karakeep cloud at [cloud.karakeep.com](https://cloud.karakeep.com). Cloud subscriptions support the development of Karakeep.

## One-click Deployment 🚀

Want to self-host without setting up a server by hand? Hostinger has a one-click Karakeep template that deploys the full stack on your own VPS. Use the code `KARAKEEP10` for 10% off annual plans. Check out the [Hostinger guide](https://docs.karakeep.com/Installation/hostinger) for a walkthrough. Hostinger shares some of its revenue with the maintainer.

[![Deploy on Hostinger](https://assets.hostinger.com/vps/deploy.svg)](https://www.hostg.xyz/aff_c?offer_id=815&aff_id=243872&url_id=6969)

## Support

If you're enjoying using Karakeep, drop a ⭐️ on the repo!

<a href="https://www.buymeacoffee.com/mbassem" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" style="height: 60px !important;width: 217px !important;" ></a>

## Community Channels

- Join us on [Discord](https://discord.gg/NrgeYywsFh).
- Follow us on Twitter: [@karakeep_app](https://x.com/karakeep_app).

## License

Karakeep is licensed under [AGPL-3.0](https://github.com/karakeep-app/karakeep/blob/main/LICENSE) and owned by [Localhost Labs Ltd](https://localhostlabs.co.uk).

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=karakeep-app/karakeep&type=Date)](https://star-history.com/#karakeep-app/karakeep&Date)
