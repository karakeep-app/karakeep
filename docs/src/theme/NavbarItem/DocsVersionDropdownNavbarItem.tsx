import type { ReactNode } from "react";
import type { WrapperProps } from "@docusaurus/types";
import { useActivePlugin } from "@docusaurus/plugin-content-docs/client";
import DocsVersionDropdownNavbarItem from "@theme-original/NavbarItem/DocsVersionDropdownNavbarItem";
import type DocsVersionDropdownNavbarItemType from "@theme/NavbarItem/DocsVersionDropdownNavbarItem";

type Props = WrapperProps<typeof DocsVersionDropdownNavbarItemType>;

// The help pages aren't versioned: they always describe the current release,
// so the docs version picker would only confuse people reading them.
export default function DocsVersionDropdownNavbarItemWrapper(
  props: Props,
): ReactNode {
  const activePlugin = useActivePlugin();
  if (activePlugin?.pluginId === "help") {
    return null;
  }
  return <DocsVersionDropdownNavbarItem {...props} />;
}
