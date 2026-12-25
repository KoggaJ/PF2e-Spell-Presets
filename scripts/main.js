const MODULE_ID = "pf2e-spell-presets";

import { SpellPresetsApp } from "./preset-app.js";

import { registerSettings, getPresets, savePreset, deletePreset } from "./presets.js";

Hooks.once("init", () => {
  registerSettings();
  game.modules.get("pf2e-spell-presets").api = { getPresets, savePreset, deletePreset };
});

Hooks.on("renderCharacterSheetPF2e", (app, html) => {
  const entries = html[0].querySelectorAll(
    '.tab[data-tab="spellcasting"] li.spellcasting-entry'
  );

  for (const element of entries) {
    const entry = app.actor.items.get(element.dataset.itemId);
    if (!entry?.isPrepared) continue;

    const header = element.querySelector(".action-header");
    const name = header?.querySelector(".item-name");
    if (!name || header.querySelector(".spell-presets-button")) continue;

    const button = document.createElement("a");
    button.className = "spell-presets-button";
    button.dataset.tooltip = "Spell presets";
    button.innerHTML = '<i class="fa-solid fa-fw fa-bookmark"></i>';
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      SpellPresetsApp.open(entry);
    });

    name.before(button);
  }
});