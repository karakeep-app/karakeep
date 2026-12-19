import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Server } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { ErrorCallout } from "./components/ErrorCallout";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import Logo from "./Logo";
import Spinner from "./Spinner";
import { t } from "./utils/i18n";
import usePluginSettings from "./utils/settings";
import { useTRPC } from "./utils/trpc";

const enum LoginType {
  Password = "PASSWORD",
  ApiKey = "API_KEY",
}

function getLoginErrorMessage(
  error: { data?: { code?: string } | null; message: string },
  unauthorizedMessage: string,
) {
  if (error.data?.code === "UNAUTHORIZED") {
    return unauthorizedMessage;
  }

  // Chrome reports "Failed to fetch", Firefox "NetworkError when attempting
  // to fetch resource."
  if (error.message.toLowerCase().includes("fetch")) {
    return t("connection_error");
  }

  return error.message;
}

export default function SignInPage() {
  const api = useTRPC();
  const navigate = useNavigate();
  const { settings, setSettings } = usePluginSettings();
  const [error, setError] = useState<string | undefined>();
  const [loginType, setLoginType] = useState<LoginType>(LoginType.Password);

  const [formData, setFormData] = useState({ email: "", password: "" });
  const [apiKey, setApiKey] = useState("");

  const { mutate: login, isPending: userNamePasswordRequestIsPending } =
    useMutation(
      api.apiKeys.exchange.mutationOptions({
        onSuccess: (resp) => {
          setSettings((s) => ({ ...s, apiKey: resp.key, apiKeyId: resp.id }));
          navigate("/options");
        },
        onError: (e) => {
          setError(getLoginErrorMessage(e, t("incorrect_email_or_password")));
        },
      }),
    );

  const { mutate: validateApiKey, isPending: apiKeyValueRequestIsPending } =
    useMutation(
      api.apiKeys.validate.mutationOptions({
        onSuccess: (_resp, req) => {
          // Store exactly the key that was validated, not the live input.
          setSettings((s) => ({ ...s, apiKey: req.apiKey }));
          navigate("/options");
        },
        onError: (e) => {
          setError(getLoginErrorMessage(e, t("invalid_api_key")));
        },
      }),
    );

  const isPending =
    userNamePasswordRequestIsPending || apiKeyValueRequestIsPending;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(undefined);
    if (loginType === LoginType.Password) {
      const randStr = (Math.random() + 1).toString(36).substring(5);
      login({
        email: formData.email.trim(),
        password: formData.password,
        keyName: `Browser extension: (${randStr})`,
      });
    } else {
      validateApiKey({ apiKey: apiKey.trim() });
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-2 pt-6">
      <div className="flex justify-center">
        <Logo className="h-10" />
      </div>

      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        {loginType === LoginType.Password ? (
          <>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-sm font-medium">
                {t("email_label")}
              </label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="you@example.com"
                autoFocus
                value={formData.email}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, email: e.target.value }))
                }
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-sm font-medium">
                {t("password_label")}
              </label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={formData.password}
                onChange={(e) =>
                  setFormData((f) => ({ ...f, password: e.target.value }))
                }
              />
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="apiKey" className="text-sm font-medium">
              {t("api_key_label")}
            </label>
            <Input
              id="apiKey"
              name="apiKey"
              type="password"
              autoComplete="off"
              placeholder={t("paste_your_key")}
              autoFocus
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        )}

        {error && <ErrorCallout>{error}</ErrorCallout>}

        <Button type="submit" disabled={isPending} className="mt-1 gap-2">
          {isPending && <Spinner className="size-4" />}
          {isPending ? t("signing_in") : t("sign_in")}
        </Button>
      </form>

      <div className="flex flex-col items-center gap-2.5 text-xs text-muted-foreground">
        <button
          type="button"
          onClick={() => navigate("/server")}
          className="flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 hover:bg-accent hover:text-foreground"
          title={t("change_server")}
        >
          <Server className="size-3.5 shrink-0" />
          <span className="truncate">
            {settings.address.replace(/^https?:\/\//, "")}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setLoginType(
              loginType === LoginType.Password
                ? LoginType.ApiKey
                : LoginType.Password,
            );
            setError(undefined);
          }}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          {loginType === LoginType.Password
            ? t("use_api_key_instead")
            : t("use_password_instead")}
        </button>
        <span>
          {t("new_to_karakeep")}{" "}
          <a
            href={`${settings.address}/signup`}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            {t("create_account")}
          </a>
        </span>
      </div>
    </div>
  );
}
