import {
  getPresets, savePreset, reorderPresets, findSpell,
  updatePreset, deletePreset, loadPreset
} from "./presets.js";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

// Shared by Create and Edit
async function promptPreset(title, { name = "", color = "#3366cc" } = {}) {
  return DialogV2.prompt({
    window: { title },
    content: `
      <div class="form-group">
        <label>Name</label>
        <input type="text" name="name" value="${foundry.utils.escapeHTML(name)}" autofocus>
      </div>
      <div class="form-group">
        <label>Color</label>
        <input type="color" name="color" value="${color}">
      </div>`,
    ok: {
      label: "Save",
      callback: (event, button) => ({
        name: button.form.elements.name.value.trim(),
        color: button.form.elements.color.value
      })
    },
    render: (event, dialog) => {
      const input = dialog.element.querySelector('input[name="name"]');
      const save = dialog.element.querySelector('button[data-action="ok"]');
      save.addEventListener("click", (click) => {
        if (input.value.trim()) return;
        click.preventDefault(); // don't submit
        click.stopPropagation(); // don't let the dialog handle it
        ui.notifications.warn("The preset needs a name.");
        input.focus();
      });
    },
    rejectClose: false
  });
}

export class SpellPresetsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["spell-presets-app"],
    position: { width: 600, height: 450 },
    window: { icon: "fa-solid fa-bookmark", resizable: true },
    actions: {
      createPreset: this.#onCreatePreset,
      selectPreset: this.#onSelectPreset,
      openSpell: this.#onOpenSpell,
      editPreset: this.#onEditPreset,
      deletePreset: this.#onDeletePreset,
      loadPreset: this.#onLoadPreset
    }
  };

  static PARTS = {
    main: {
      template: "modules/pf2e-spell-presets/templates/presets.hbs",
      scrollable: [".presets-list", ".presets-details"]
    }
  };

  constructor(entry, options = {}) {
    // One window ID per spellcasting entry per actor
    super({ ...options, id: SpellPresetsApp.idFor(entry) });
    this.entry = entry;
  }

  static idFor(entry) {
    return `spell-presets-${entry.uuid.replaceAll(".", "-")}`;
  }

  // Reuses the window if this entry already has one open
  static open(entry) {
    const app =
      foundry.applications.instances.get(this.idFor(entry)) ?? new this(entry);
    app.render({ force: true });
    return app;
  }

  get title() {
    return `Spell Presets: ${this.entry.name} (${this.entry.actor.name})`;
  }

  get selectedPreset() {
    return getPresets(this.entry).find((p) => p.id === this.selectedId);
  }

  async _prepareContext(options) {
    const presets = getPresets(this.entry).map((preset) => {
      // Dark text on light colors, white text on dark ones
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(preset.color.slice(i, i + 2), 16));
      return {
        ...preset,
        textColor: r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#000" : "#fff",
        selected: preset.id === this.selectedId
      };
    });
    const current = presets.find((p) => p.selected);
    return {
      entry: this.entry,
      presets,
      current,
      confirmDelete: this.confirmDelete,
      ranks: current ? this.#prepareRanks(current) : []
    };
  }

  #prepareRanks(preset) {
    const labels = ["Cantrips", "1st Rank", "2nd Rank", "3rd Rank"];
    return Object.entries(preset.slots)
      .map(([key, slots]) => ({ rank: Number(key.replace("slot", "")), slots }))
      .filter(({ slots }) => slots.length)
      .sort((a, b) => a.rank - b.rank)
      .map(({ rank, slots }) => ({
        label: labels[rank] ?? `${rank}th Rank`,
        slots: slots.map((saved) => {
          if (!saved) return { empty: true };
          const spell = findSpell(this.entry, saved);
          return spell
            ? {
                id: spell.id,
                uuid: spell.uuid,
                name: spell.name,
                img: spell.img,
                glyph: spell.actionGlyph
              }
            : { missing: true, name: saved.name };
        })
      }));
  }

  // Attaches the divider and reordering listeners
  _onRender(context, options) {
    const list = this.element.querySelector(".presets-list");
    const divider = this.element.querySelector(".presets-divider");

    // Keep a dragged width when the contents re-render
    if (this.listWidth) list.style.flexBasis = `${this.listWidth}px`;

    divider.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = list.offsetWidth;
      divider.setPointerCapture(event.pointerId);

      const onMove = (move) => {
        list.style.flexBasis = `${startWidth + move.clientX - startX}px`;
        this.listWidth = list.offsetWidth; // respects the CSS limits
      };
      divider.addEventListener("pointermove", onMove);
      divider.addEventListener(
        "lostpointercapture",
        () => divider.removeEventListener("pointermove", onMove),
        { once: true }
      );
    });

    this.element.querySelector(".presets-details").addEventListener("dragstart", (event) => {
    const row = event.target.closest(".spell-row");
    const spell = row && this.entry.actor.items.get(row.dataset.spellId);
    if (!spell) return;
    event.dataTransfer.setData("text/plain", JSON.stringify(spell.toDragData()));
    });

    this.#activateReordering(list);
  }

  #activateReordering(list) {
    let dragged = null;
    let marked = null;

    // The item the preset would be inserted before
    const targetAt = (y) =>
      [...list.querySelectorAll(".preset-button")].find((button) => {
        const box = button.getBoundingClientRect();
        return y < box.top + box.height / 2;
      }) ?? list.querySelector(".preset-create");

    const mark = (element) => {
      if (element === marked) return;
      marked?.classList.remove("drop-before");
      element?.classList.add("drop-before");
      marked = element;
    };

    list.addEventListener("dragstart", (event) => {
      dragged = event.target.closest(".preset-button");
      if (!dragged) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-spell-preset", dragged.dataset.presetId);
    });

    list.addEventListener("dragover", (event) => {
      if (!dragged) return;
      event.preventDefault();
      mark(targetAt(event.clientY));
    });

    list.addEventListener("dragleave", (event) => {
      if (!list.contains(event.relatedTarget)) mark(null);
    });

    list.addEventListener("drop", async (event) => {
      if (!dragged) return;
      event.preventDefault();
      list.insertBefore(dragged, targetAt(event.clientY));
      mark(null);
      const ids = [...list.querySelectorAll(".preset-button")].map((b) => b.dataset.presetId);
      await reorderPresets(this.entry, ids);
      this.render();
    });

    list.addEventListener("dragend", () => {
      dragged = null;
      mark(null);
    });
  }

  // Click handlers
  static async #onCreatePreset() {
    this.confirmDelete = false;
    const data = await promptPreset("Create Preset");
    if (data) this.selectedId = (await savePreset(this.entry, data)).id;
    this.render();
  }

  static #onSelectPreset(event, target) {
    this.selectedId = target.dataset.presetId;
    this.confirmDelete = false;
    this.render();
  }

  static #onOpenSpell(event, target) {
    this.entry.spells.get(target.dataset.spellId)?.sheet.render(true);
  }

  static async #onEditPreset() {
    const preset = this.selectedPreset;
    if (!preset) return;
    this.confirmDelete = false;
    const data = await promptPreset("Edit Preset", preset);
    if (data) await updatePreset(preset.id, data);
    this.render();
  }

  static async #onDeletePreset() {
    if (!this.selectedPreset) return;
    if (this.confirmDelete) {
      await deletePreset(this.selectedId);
      this.selectedId = null;
    }
    this.confirmDelete = !this.confirmDelete;
    this.render();
  }

  static async #onLoadPreset() {
    const preset = this.selectedPreset;
    if (!preset) return;
    this.confirmDelete = false;
    this.render();

    if (this.entry.isFlexible) {
      return ui.notifications.warn("Flexible casters aren't supported yet.");
    }
    const problems = await loadPreset(this.entry, preset);
    if (problems.length) {
      ui.notifications.error(`Couldn't prepare: ${problems.join(", ")}`, { permanent: false });
    } else {
      ui.notifications.info(`Loaded "${preset.name}".`);
    }
  }
}