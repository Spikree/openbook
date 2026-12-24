import { useSettingsStore } from "@/store/settingsStore";
import { SettingRow, SettingsGroup, Slider, Switch } from "./SettingsUI";

export function AccessibilitySection() {
  const {
    dyslexiaFont,
    fontSize,
    lineHeight,
    highContrast,
    readingRuler,
    toggleDyslexiaFont,
    setFontSize,
    setLineHeight,
    toggleHighContrast,
    toggleReadingRuler,
  } = useSettingsStore();

  return (
    <>
      <SettingsGroup title="Text">
        <SettingRow
          title="Dyslexia-friendly font"
          description="Uses the OpenDyslexic font"
        >
          <Switch
            label="Dyslexia-friendly font"
            checked={dyslexiaFont}
            onChange={toggleDyslexiaFont}
          />
        </SettingRow>
        <SettingRow title="Font size" description="Changes text across the app">
          <Slider
            label="Font size"
            min={12}
            max={24}
            value={fontSize}
            display={`${fontSize}px`}
            onChange={setFontSize}
          />
        </SettingRow>
        <SettingRow title="Line height" description="Space between lines of text">
          <Slider
            label="Line height"
            min={1.2}
            max={2.4}
            step={0.1}
            value={lineHeight}
            display={lineHeight.toFixed(1)}
            onChange={setLineHeight}
          />
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title="Seeing and focus">
        <SettingRow
          title="High contrast mode"
          description="Stronger colours that are easier to read. Replaces your theme while it is on."
        >
          <Switch
            label="High contrast mode"
            checked={highContrast}
            onChange={toggleHighContrast}
          />
        </SettingRow>
        <SettingRow title="Reading ruler" description="Highlights the current line">
          <Switch
            label="Reading ruler"
            checked={readingRuler}
            onChange={toggleReadingRuler}
          />
        </SettingRow>
      </SettingsGroup>
    </>
  );
}
