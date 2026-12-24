import { ExternalLink, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingRow, SettingsGroup } from "./SettingsUI";

export function SupportSection() {
  return (
    <SettingsGroup title="Support the developer">
      <SettingRow
        title="OpenBook is free and open source"
        description="If it helps you, consider supporting its development."
        below
      >
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={() => window.open("https://github.com", "_blank")}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Star on GitHub
          </Button>
          <Button
            size="sm"
            className="gap-2"
            onClick={() => window.open("https://ko-fi.com", "_blank")}
          >
            <Heart className="w-3.5 h-3.5" />
            Buy me a coffee
          </Button>
        </div>
      </SettingRow>
    </SettingsGroup>
  );
}
