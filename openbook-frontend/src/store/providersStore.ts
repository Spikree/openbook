import { create } from "zustand";
import { api, type ProviderModel, type ProviderStatus } from "@/api/client";
import { useSettingsStore } from "@/store/settingsStore";

/**
 * The provider list, shared by the model picker and the composer controls
 * that depend on the selected model (effort, internet access, data notice).
 */
interface ProvidersStore {
  providers: ProviderStatus[];
  refresh: () => Promise<void>;
}

export const useProvidersStore = create<ProvidersStore>()((set) => ({
  providers: [],
  refresh: async () => {
    try {
      const { providers } = await api.getProviders();
      set({ providers });
    } catch {
      set({ providers: [] });
    }
  },
}));

/** The selected provider and model, resolved against the live list. */
export function useActiveSelection(): {
  provider: ProviderStatus | undefined;
  model: ProviderModel | undefined;
  modelId: string;
} {
  const providerId = useSettingsStore((s) => s.provider);
  const modelId = useSettingsStore((s) => s.modelByProvider[s.provider] ?? "");
  const providers = useProvidersStore((s) => s.providers);
  const provider = providers.find((p) => p.id === providerId);
  return {
    provider,
    model: provider?.models.find((m) => m.id === modelId),
    modelId,
  };
}
