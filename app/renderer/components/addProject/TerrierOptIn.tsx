import { useOffersTerrier } from "@/hooks/terrier/useOffersTerrier";
import { TerrierOptInView } from "@shigomori/ui/views/addProject/TerrierOptInView.tsx";

export function TerrierOptIn({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const offered = useOffersTerrier();
  if (!offered) return null;
  return (
    <TerrierOptInView checked={checked} onCheckedChange={onCheckedChange} />
  );
}
