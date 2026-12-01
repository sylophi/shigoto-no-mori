import { PageShellView } from "@shigomori/ui/views/shared/PageShellView.tsx";
import { useHasLocalHost } from "@/lib/localHost";
import { AccountSection } from "./AccountSection";

const DESKTOP_HEADER = {
  eyebrow: "Settings",
  title: "Account",
  watermark: "アカウント",
};
const HOSTLESS_HEADER = {
  eyebrow: "Shigoto no Mori",
  title: "Devices",
  watermark: "機器",
};

export function DevicesPage() {
  const header = useHasLocalHost() ? DESKTOP_HEADER : HOSTLESS_HEADER;
  return (
    <PageShellView page="devices" {...header}>
      <AccountSection />
    </PageShellView>
  );
}
