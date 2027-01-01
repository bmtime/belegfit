"use client";
import { useEffect, useState } from "react";
import { chosenModel, loadModels, setChosenModel, type ModelChoice } from "./api";

/** Which AI model Belegfit uses for everything from now on, in this browser. */
export function ModelPicker() {
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [value, setValue] = useState("");

  useEffect(() => {
    loadModels().then((ms) => {
      setModels(ms);
      const saved = chosenModel();
      // A saved choice the server no longer offers falls back to the default.
      const ok = ms.find((m) => m.id === saved) ?? ms.find((m) => m.isDefault);
      setValue(ok?.id ?? "");
      if (saved && !ms.some((m) => m.id === saved)) setChosenModel("");
    });
  }, []);

  if (models.length < 2) return null;
  return (
    <label className="model-picker" title="The AI model used for checks, drafts, interview prep and re-checks. Each report shows which model made it.">
      <span className="muted">Model</span>
      <select
        value={value}
        onChange={(e) => {
          const id = e.target.value;
          setValue(id);
          setChosenModel(models.find((m) => m.id === id)?.isDefault ? "" : id);
        }}
        aria-label="AI model"
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
            {m.isDefault ? " · default" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
