import { useEffect } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { useTRPC } from "@karakeep/shared-react/trpc";
import { zUpdateAiProviderSchema } from "@karakeep/shared/types/aiProviders";

type UpdateAiProviderSchema = z.infer<typeof zUpdateAiProviderSchema>;

interface UpdateAiProviderDialogProps {
  providerId: string;
  currentName: string;
  currentBaseUrl: string | null;
  open: boolean;
  setOpen: (open: boolean) => void;
  onCloseAutoFocus?: (e: Event) => void;
}

export default function UpdateAiProviderDialog({
  providerId,
  currentName,
  currentBaseUrl,
  open: isOpen,
  setOpen: onOpenChange,
  onCloseAutoFocus,
}: UpdateAiProviderDialogProps) {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  // The API key is never fetched back from the server, so there's nothing to
  // prefill it with: leaving it blank keeps the existing key untouched.
  const defaultValues = {
    providerId,
    name: currentName,
    baseUrl: currentBaseUrl ?? "",
    apiKey: "",
  };
  const form = useForm<UpdateAiProviderSchema>({
    resolver: zodResolver(zUpdateAiProviderSchema),
    defaultValues,
  });
  const { mutate, isPending } = useMutation(
    api.aiProviders.updateProvider.mutationOptions({
      onSuccess: () => {
        toast({ description: t("admin.ai_providers.provider_updated") });
        queryClient.invalidateQueries(
          api.aiProviders.listProviders.pathFilter(),
        );
        queryClient.invalidateQueries(
          api.aiProviders.listTaskAssignments.pathFilter(),
        );
        onOpenChange(false);
      },
      onError: (error) => {
        toast({
          variant: "destructive",
          description:
            error instanceof TRPCClientError
              ? error.message
              : "Failed to update provider",
        });
      },
    }),
  );

  useEffect(() => {
    if (isOpen) {
      form.reset(defaultValues);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, form]);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t("admin.ai_providers.edit_provider")}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((val) =>
              mutate({
                ...val,
                baseUrl: val.baseUrl || null,
                apiKey: val.apiKey === "" ? undefined : val.apiKey,
              }),
            )}
          >
            <div className="flex w-full flex-col space-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("admin.ai_providers.name")}</FormLabel>
                    <FormControl>
                      <Input type="text" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="baseUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("admin.ai_providers.base_url")}</FormLabel>
                    <FormControl>
                      <Input type="text" {...field} value={field.value ?? ""} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="apiKey"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("admin.ai_providers.api_key")}</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="off"
                        placeholder={t(
                          "admin.ai_providers.api_key_placeholder",
                        )}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter className="sm:justify-end">
                <DialogClose asChild>
                  <Button type="button" variant="secondary">
                    {t("actions.close")}
                  </Button>
                </DialogClose>
                <ActionButton
                  type="submit"
                  loading={isPending}
                  disabled={isPending}
                >
                  {t("admin.ai_providers.edit_provider")}
                </ActionButton>
              </DialogFooter>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
