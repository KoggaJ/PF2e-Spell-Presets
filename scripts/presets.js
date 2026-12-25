const MODULE_ID = "pf2e-spell-presets";
const SETTING = "presets";

export function registerSettings() {
  game.settings.register(MODULE_ID, SETTING, {
    scope: "client",
    config: false, // managed by own window
    type: Array,
    default: []
  });
}

function getAll() {
  return foundry.utils.deepClone(game.settings.get(MODULE_ID, SETTING));
}

export function getPresets(entry) {
  return getAll().filter(
    (p) => p.worldId === game.world.id && p.entryUuid === entry.uuid
  );
}

// Array positions are the slot positions; null is an empty slot
function captureSlots(entry) {
  const result = {};
  for (const [rank, slot] of Object.entries(entry.system.slots)) {
    result[rank] = Array.from({ length: slot.max }, (_, i) => {
      const id = slot.prepared[i]?.id;
      const spell = id ? entry.spells.get(id) : null;
      return spell ? { id: spell.id, name: spell.name } : null;
    });
  }
  return result;
}

// Match by ID first, then by name within the same entry
export function findSpell(entry, saved) {
  return entry.spells.get(saved.id) ?? entry.spells.find((s) => s.name === saved.name) ?? null;
}

export async function savePreset(entry, { name, color }) {
  const preset = {
    id: foundry.utils.randomID(),
    worldId: game.world.id,
    entryUuid: entry.uuid,
    name,
    color,
    slots: captureSlots(entry)
  };
  await game.settings.set(MODULE_ID, SETTING, [...getAll(), preset]);
  return preset;
}

export async function deletePreset(presetId) {
  const remaining = getAll().filter((p) => p.id !== presetId);
  await game.settings.set(MODULE_ID, SETTING, remaining);
}

//Drag-and-drop reorder
export async function reorderPresets(entry, orderedIds) {
  const byId = new Map(getPresets(entry).map((p) => [p.id, p]));
  const queue = orderedIds.map((id) => byId.get(id)).filter(Boolean);
  if (queue.length !== byId.size) return; // list is out of date

  // Only this entry's presets change places
  let next = 0;
  const result = getAll().map((p) => (byId.has(p.id) ? queue[next++] : p));
  await game.settings.set(MODULE_ID, SETTING, result);
}

//Drag-and-drop replace
export async function setPresetSpell(presetId, rank, index, spell) {
  const presets = getAll();
  const slots = presets.find((p) => p.id === presetId)?.slots[`slot${rank}`];
  if (!slots || index >= slots.length) return;
  slots[index] = { id: spell.id, name: spell.name };
  await game.settings.set(MODULE_ID, SETTING, presets);
}


//Footer Buttons
export async function updatePreset(presetId, { name, color }) {
  const presets = getAll().map((p) => (p.id === presetId ? { ...p, name, color } : p));
  await game.settings.set(MODULE_ID, SETTING, presets);
}

export async function updatePresetSpells(entry, presetId) {
  const slots = captureSlots(entry);
  const presets = getAll().map((p) => (p.id === presetId ? { ...p, slots } : p));
  await game.settings.set(MODULE_ID, SETTING, presets);
}

export async function loadPreset(entry, preset) {
  const updates = {};
  const problems = [];

  for (const [key, slot] of Object.entries(entry.system.slots)) {
    const rank = Number(key.replace("slot", ""));
    const saved = preset.slots[key] ?? [];

    updates[`system.slots.${key}.prepared`] = Array.from({ length: slot.max }, (_, i) => {
      const expended = slot.prepared[i]?.expended ?? false;
      const wanted = saved[i];
      if (!wanted) return { id: null, expended };

      const spell = findSpell(entry, wanted);
      const fits = spell && (rank === 0 ? spell.isCantrip : !spell.isCantrip && spell.baseRank <= rank);
      if (!fits) problems.push(wanted.name);
      return { id: fits ? spell.id : null, expended };
    });

    // Spells saved in slots the character no longer has
    problems.push(...saved.slice(slot.max).filter(Boolean).map((s) => s.name));
  }

  await entry.update(updates);
  return [...new Set(problems)];
}