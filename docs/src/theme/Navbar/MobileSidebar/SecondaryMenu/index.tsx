import type { ReactNode } from "react";
import { useThemeConfig } from "@docusaurus/theme-common";
import { useNavbarMobileSidebar } from "@docusaurus/theme-common/internal";
import SecondaryMenu from "@theme-original/Navbar/MobileSidebar/SecondaryMenu";
import NavbarItem, { type Props as NavbarItemConfig } from "@theme/NavbarItem";

// On mobile, the menu opens on the current page's sidebar, and the navbar's
// Help and Documentation tabs hide behind "Back to main menu". Repeat those
// tabs at the top so people can switch sections in one tap.
export default function SecondaryMenuWrapper(): ReactNode {
  const mobileSidebar = useNavbarMobileSidebar();
  const sectionItems = (
    useThemeConfig().navbar.items as NavbarItemConfig[]
  ).filter((item) => item.type === "docSidebar");

  return (
    <>
      <ul className="menu__list mobile-section-switcher">
        {sectionItems.map((item, i) => (
          <NavbarItem
            mobile
            {...item}
            onClick={() => mobileSidebar.toggle()}
            key={i}
          />
        ))}
      </ul>
      <SecondaryMenu />
    </>
  );
}
