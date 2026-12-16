import { WRAPPED_YEAR } from "@karakeep/shared/wrapped";

import WrappedPageClient from "./WrappedPageClient";

export default function WrappedPage() {
  return <WrappedPageClient year={WRAPPED_YEAR} />;
}
