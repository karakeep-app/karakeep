---
sidebar_label: "Weeny Cloud"
---

# Host Karakeep on Weeny Cloud

The Weeny Cloud template runs Karakeep, Meilisearch and headless Chrome on one VM. The Karakeep database and assets persist across restarts. AI provider credentials are optional.

[![Deploy on Weeny Cloud](https://weeny.cloud/deploy-on-weeny-cloud.svg)](https://weeny.cloud/deploy/karakeep)

1. Open the deploy page and follow the server setup.
2. When deployment finishes, click **Open Karakeep** to open the private HTTPS URL. Sign in to Weeny Cloud, then create your Karakeep account under **Sign Up** and save a bookmark.

If you deploy from the Compose example in the [Karakeep deployment guide](https://weeny.cloud/recipes/karakeep), [reserve the HTTPS URL first](https://weeny.cloud/recipes/default#reserve-an-https-url-before-deployment).

## Mobile app and browser extension

The default URL requires a Weeny Cloud sign-in before requests reach Karakeep. To use the mobile app or browser extension, first create your Karakeep account. Set [`DISABLE_SIGNUPS=true`](../03-configuration/01-environment-variables.md) in the Karakeep container's environment and redeploy to close registration.

Then [make the HTTPS route public](https://weeny.cloud/recipes/default#manage-route-access) so Karakeep can handle authentication. Enter the HTTPS URL in the client and sign in with your Karakeep credentials or API key.

## Updating

The template pins the Karakeep version. If you manage the deployment with the Compose example, back up the data and read the [Karakeep release notes](https://github.com/karakeep-app/karakeep/releases). Update the Karakeep image tag in `compose.yaml` and redeploy with the existing volumes.
