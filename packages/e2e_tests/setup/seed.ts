import { TestProject } from "vitest/node";

import { signUpUser } from "../utils/api";
import { getTrpcClient } from "../utils/trpc";

async function seedAdminUser(port: string | undefined) {
  const trpc = getTrpcClient(undefined, port);
  await signUpUser(
    {
      name: "Test User",
      email: "admin@example.com",
      password: "test1234",
    },
    port,
  );

  const { key } = await trpc.apiKeys.exchange.mutate({
    email: "admin@example.com",
    password: "test1234",
    keyName: "test-key",
  });
  return key;
}

export async function setup({ provide }: TestProject) {
  const [adminApiKey, billingAdminApiKey] = await Promise.all([
    seedAdminUser(process.env.KARAKEEP_PORT),
    seedAdminUser(process.env.KARAKEEP_BILLING_PORT),
  ]);
  provide("adminApiKey", adminApiKey);
  provide("billingAdminApiKey", billingAdminApiKey);
  return () => ({});
}

declare module "vitest" {
  export interface ProvidedContext {
    adminApiKey: string;
    billingAdminApiKey: string;
  }
}
