import { useEffect } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "@/lib/i18n/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TRPCClientError } from "@trpc/client";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { useTRPC } from "@karakeep/shared-react/trpc";
import {
  updateUserSchema,
  zAdminUserSchema,
} from "@karakeep/shared/types/admin";

type UpdateUserSchema = z.infer<typeof updateUserSchema>;

interface UpdateUserDialogProps {
  user: z.infer<typeof zAdminUserSchema>;
  open: boolean;
  setOpen: (open: boolean) => void;
  onCloseAutoFocus?: (e: Event) => void;
}
export default function UpdateUserDialog({
  user,
  open: isOpen,
  setOpen: onOpenChange,
  onCloseAutoFocus,
}: UpdateUserDialogProps) {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const defaultValues = {
    userId: user.id,
    role: user.role ?? "user",
    bookmarkQuota: user.bookmarkQuota,
    storageQuota: user.storageQuota,
    blocked: user.blocked,
  };
  const form = useForm<UpdateUserSchema>({
    resolver: zodResolver(updateUserSchema),
    defaultValues,
  });
  const { dirtyFields, isDirty } = form.formState;
  const { mutate, isPending } = useMutation(
    api.admin.updateUser.mutationOptions({
      onSuccess: () => {
        toast({
          description: "User updated successfully",
        });
        queryClient.invalidateQueries(api.users.list.pathFilter());
        onOpenChange(false);
      },
      onError: (error) => {
        if (error instanceof TRPCClientError) {
          toast({
            variant: "destructive",
            description: error.message,
          });
        } else {
          toast({
            variant: "destructive",
            description: "Failed to update user",
          });
        }
      },
    }),
  );

  useEffect(() => {
    if (isOpen) {
      form.reset(defaultValues);
    }
  }, [isOpen, form]);

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t("admin.users_list.edit_user")}</DialogTitle>
          <DialogDescription className="break-all">
            {user.email}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((values) =>
              mutate({
                userId: user.id,
                role: dirtyFields.role ? values.role : undefined,
                bookmarkQuota: dirtyFields.bookmarkQuota
                  ? values.bookmarkQuota
                  : undefined,
                storageQuota: dirtyFields.storageQuota
                  ? values.storageQuota
                  : undefined,
                blocked: dirtyFields.blocked ? values.blocked : undefined,
              }),
            )}
          >
            <div className="flex w-full flex-col space-y-4">
              <FormField
                control={form.control}
                name="role"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Role</FormLabel>
                    <FormControl>
                      <Select
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user">User</SelectItem>
                          <SelectItem value="admin">Admin</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="bookmarkQuota"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t("admin.users_list.bookmark_quota")}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min="0"
                        placeholder="Unlimited (leave empty)"
                        {...field}
                        value={field.value ?? ""}
                        onChange={(e) => {
                          const value = e.target.value;
                          field.onChange(value === "" ? null : parseInt(value));
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="storageQuota"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t("admin.users_list.storage_quota_bytes")}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min="0"
                        placeholder="Unlimited (leave empty)"
                        {...field}
                        value={field.value ?? ""}
                        onChange={(e) => {
                          const value = e.target.value;
                          field.onChange(value === "" ? null : parseInt(value));
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {user.blocked !== undefined && (
                <FormField
                  control={form.control}
                  name="blocked"
                  render={({ field }) => (
                    <FormItem className="flex items-center justify-between gap-4 space-y-0">
                      <div className="space-y-1">
                        <FormLabel>
                          {t("admin.users_list.block_user")}
                        </FormLabel>
                        <FormDescription>
                          {t("admin.users_list.block_user_description")}
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Switch
                          checked={field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}
              <DialogFooter className="sm:justify-end">
                <DialogClose asChild>
                  <Button type="button" variant="secondary">
                    Close
                  </Button>
                </DialogClose>
                <ActionButton
                  type="submit"
                  loading={isPending}
                  disabled={isPending || !isDirty}
                >
                  Update
                </ActionButton>
              </DialogFooter>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
