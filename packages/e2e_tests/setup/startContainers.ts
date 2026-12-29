import { execSync } from "child_process";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import type { TestProject } from "vitest/node";

import { waitUntil } from "../utils/general";

async function getRandomPort(): Promise<number> {
  const server = net.createServer();
  return new Promise<number>((resolve, reject) => {
    server.unref();
    server.on("error", reject);
    server.listen(0, () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealthy(port: number, timeout = 60000): Promise<void> {
  return waitUntil(
    async () => {
      const response = await fetch(`http://localhost:${port}/api/health`);
      return response.status === 200;
    },
    "Container are healthy",
    timeout,
  );
}

async function waitForAimockHealthy(
  port: number,
  timeout = 60000,
): Promise<void> {
  return waitUntil(
    async () => {
      const response = await fetch(`http://localhost:${port}/health`);
      return response.status === 200;
    },
    "Aimock is healthy",
    timeout,
  );
}

async function waitForStripeProxyHealthy(
  port: number,
  timeout = 60000,
): Promise<void> {
  return waitUntil(
    async () => {
      const response = await fetch(`http://localhost:${port}/__test/health`);
      return response.status === 200;
    },
    "Stripe mock proxy is healthy",
    timeout,
  );
}

export default async function ({ provide }: TestProject) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const karakeepPort = await getRandomPort();
  const karakeepRemotePort = await getRandomPort();
  const karakeepBillingPort = await getRandomPort();
  const aimockPort = await getRandomPort();
  const meiliPort = await getRandomPort();
  const stripeProxyPort = await getRandomPort();

  const buildArg = process.env.E2E_TEST_NO_BUILD ? "" : "--build";

  console.log(
    `Starting docker compose on ports karakeep=${karakeepPort} karakeep-remote=${karakeepRemotePort} karakeep-billing=${karakeepBillingPort} aimock=${aimockPort} meili=${meiliPort} stripe-proxy=${stripeProxyPort}...`,
  );
  execSync(`docker compose up ${buildArg} -d --wait --wait-timeout 60`, {
    cwd: __dirname,
    stdio: "inherit",
    env: {
      ...process.env,
      KARAKEEP_PORT: karakeepPort.toString(),
      KARAKEEP_REMOTE_PORT: karakeepRemotePort.toString(),
      KARAKEEP_BILLING_PORT: karakeepBillingPort.toString(),
      AIMOCK_PORT: aimockPort.toString(),
      MEILI_PORT: meiliPort.toString(),
      STRIPE_PROXY_PORT: stripeProxyPort.toString(),
    },
  });

  console.log("Waiting for services to become healthy...");
  await Promise.all([
    waitForHealthy(karakeepPort),
    waitForHealthy(karakeepRemotePort),
    waitForHealthy(karakeepBillingPort),
    waitForAimockHealthy(aimockPort),
    waitForStripeProxyHealthy(stripeProxyPort),
  ]);

  // Wait 5 seconds for the worker to start
  await new Promise((resolve) => setTimeout(resolve, 5000));

  provide("karakeepPort", karakeepPort);
  provide("karakeepRemotePort", karakeepRemotePort);
  provide("karakeepBillingPort", karakeepBillingPort);
  provide("aimockPort", aimockPort);
  provide("meiliPort", meiliPort);
  provide("stripeProxyPort", stripeProxyPort);

  process.env.KARAKEEP_PORT = karakeepPort.toString();
  process.env.KARAKEEP_BILLING_PORT = karakeepBillingPort.toString();
  process.env.AIMOCK_PORT = aimockPort.toString();
  process.env.MEILI_PORT = meiliPort.toString();
  process.env.STRIPE_PROXY_PORT = stripeProxyPort.toString();

  return async () => {
    console.log("Capturing docker logs...");
    try {
      const logsDir = path.join(__dirname, "docker-logs");
      execSync(`mkdir -p "${logsDir}"`, { cwd: __dirname });

      const services = [
        "web",
        "web-remote",
        "web-billing",
        "sandbox",
        "meilisearch",
        "chrome",
        "nginx",
        "garage",
        "aimock",
        "stripe-mock",
        "stripe-proxy",
      ];
      for (const service of services) {
        try {
          execSync(
            `/bin/sh -c 'docker compose logs ${service} > "${logsDir}/${service}.log" 2>&1'`,
            {
              cwd: __dirname,
            },
          );
          console.log(`Captured logs for ${service}`);
        } catch (error) {
          console.error(`Failed to capture logs for ${service}:`, error);
        }
      }
    } catch (error) {
      console.error("Failed to capture docker logs:", error);
    }

    console.log("Stopping docker compose...");
    execSync("docker compose down", {
      cwd: __dirname,
      stdio: "inherit",
    });
    return Promise.resolve();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    karakeepPort: number;
    karakeepRemotePort: number;
    karakeepBillingPort: number;
    aimockPort: number;
    meiliPort: number;
    stripeProxyPort: number;
  }
}
