# Website

This website is built using [Docusaurus](https://docusaurus.io/), a modern static website generator.

### Configuration reference

In [configSchema.ts](../packages/shared/configSchema.ts), wrap each environment
variable in its section helper, such as `general(schema, description)`, or use
`hidden(schema)` for internal settings. Zod supplies input defaults, required
fields and enum choices. Use the optional third argument for deployment
requirements and defaults computed outside the field schema.

Run `pnpm docs:config` from the repository root and commit the updated
[environment variables page](docs/03-configuration/01-environment-variables.md).
Only tables inside `config-table` blocks are generated. Edit the surrounding
guidance and the Docker and Meilisearch settings directly. CI runs
`pnpm docs:config --check` to catch stale tables.

### Installation

```
$ yarn
```

### Local Development

```
$ yarn start
```

This command starts a local development server and opens up a browser window. Most changes are reflected live without having to restart the server.

### Build

```
$ yarn build
```

This command generates static content into the `build` directory and can be served using any static contents hosting service.

### Deployment

Using SSH:

```
$ USE_SSH=true yarn deploy
```

Not using SSH:

```
$ GIT_USER=<Your GitHub username> yarn deploy
```

If you are using GitHub pages for hosting, this command is a convenient way to build the website and push to the `gh-pages` branch.
