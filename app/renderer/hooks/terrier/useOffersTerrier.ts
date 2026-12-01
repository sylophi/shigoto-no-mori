import { useGlobalConfig } from "@/hooks/config/useGlobalConfig";
import { useTerrierReadiness } from "./useTerrierReadiness";

// Off while terrier can't be read, as the CLI's merge is.
export function useOffersTerrier(): boolean {
  const { data: config } = useGlobalConfig();
  const on = config?.terrier === true;
  const { data: readiness } = useTerrierReadiness({ enabled: on });
  return on && readiness?.readable === true;
}
