#!/usr/bin/env python3
"""Bake SPELLS.INI + SPELLS_KE.INI + caster unit/hero INIs into JS payloads.

Reads:
  s:/KohanV2Re/Kohan_AG/DATA/SPELLS.INI
  s:/KohanV2Re/Kohan_AG/DATA/SPELLS_KE.INI
  s:/KohanV2Re/Kohan_AG/DATA/OBJECTDATA/UNITS/*.INI
  s:/KohanV2Re/Kohan_AG/DATA/OBJECTDATA/HEROES/*.INI

Writes:
  s:/KohanV2Re/AnimViewer/data/spells_payload.js        (window.SPELLS_PAYLOAD)
  s:/KohanV2Re/AnimViewer/data/caster_units_payload.js  (window.CASTER_UNITS_PAYLOAD)

Each spell record carries the raw INI fields plus suggested asset filenames so
the browser tool can prompt the user to drop the matching TGRs/WAVs.

Each caster-unit record lists the spell names that unit can cast plus its
sprite TGR (so the viewer can play the AttackB cast pose alongside the spell
caster/projectile/target effects).

Run from the repo root:
    python AnimViewer/tools/bake_spells_payload.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "Kohan_AG" / "DATA"
OUT_PATH = REPO_ROOT / "AnimViewer" / "data" / "spells_payload.js"
CASTERS_OUT_PATH = REPO_ROOT / "AnimViewer" / "data" / "caster_units_payload.js"

SOURCES = [
    ("SHADOW", DATA_DIR / "SPELLS.INI"),
    ("LIGHT",  DATA_DIR / "SPELLS_KE.INI"),
]

UNIT_DIRS = [
    ("UNIT", DATA_DIR / "OBJECTDATA" / "UNITS"),
    ("HERO", DATA_DIR / "OBJECTDATA" / "HEROES"),
]

# Fields treated as numbered effect arrays (CasterStartEffect0..N, etc).
EFFECT_GROUPS = (
    "CasterStartEffect",
    "TargetDoCastEffect",
    "TargetLoopEffect",
    "DestinationEffect",
)

# Strip a "STRING_NNNN_" prefix so the displayed text reads cleanly.
STRING_PREFIX = re.compile(r"^STRING_\d+_", re.IGNORECASE)


def clean_string(value: str) -> str:
    if value is None:
        return ""
    value = value.strip()
    value = STRING_PREFIX.sub("", value)
    value = value.replace("_", " ")
    # collapse repeated whitespace
    value = re.sub(r"\s+", " ", value).strip()
    return value


def strip_comment(line: str) -> str:
    # Kohan INIs use ';' for inline comments.
    idx = line.find(";")
    if idx >= 0:
        line = line[:idx]
    return line.rstrip()


def parse_ini(path: Path) -> list[dict]:
    """Return a list of `[N]` blocks as dicts (string-keyed)."""
    blocks: list[dict] = []
    current_name: str | None = None
    current: dict | None = None
    if not path.exists():
        print(f"[bake_spells] missing file: {path}", file=sys.stderr)
        return blocks
    text = path.read_text(encoding="latin-1", errors="replace")
    for raw_line in text.splitlines():
        stripped = strip_comment(raw_line).strip()
        if not stripped:
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            if current is not None:
                blocks.append({"_section": current_name, **current})
            current_name = stripped[1:-1].strip()
            current = {}
            continue
        if current is None:
            continue
        if "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        key = key.strip()
        value = value.strip()
        current[key] = value
    if current is not None:
        blocks.append({"_section": current_name, **current})
    return blocks


def collect_effects(block: dict, prefix: str) -> list[str]:
    out: list[str] = []
    # Accept Prefix0..Prefix9 plus bare Prefix.
    candidate_keys = [prefix] + [f"{prefix}{i}" for i in range(0, 12)]
    for key in candidate_keys:
        if key in block:
            value = block[key].strip()
            if value and value.lower() != "none":
                out.append(value)
    return out


def tgr_basename(name: str) -> str:
    if not name:
        return ""
    # Strip leading path segments, then upper-case with .TGR ext.
    base = re.sub(r"^.*[\\/]", "", name).strip()
    base = re.sub(r"\.tgr$", "", base, flags=re.IGNORECASE)
    return base.upper() + ".TGR"


def projectile_filename(name: str) -> str:
    if not name:
        return ""
    base = re.sub(r"^.*[\\/]", "", name).strip()
    base = re.sub(r"\.tgr$", "", base, flags=re.IGNORECASE)
    return base.upper() + ".TGR"


def wav_filename(sound_path: str) -> str:
    if not sound_path:
        return ""
    return re.sub(r"^.*[\\/]", "", sound_path).strip()


def is_numbered_index(name: str | None) -> bool:
    return bool(name and re.fullmatch(r"-?\d+", name))


def build_spell_record(book: str, block: dict) -> dict | None:
    section = block.get("_section")
    if not is_numbered_index(section):
        return None  # ignore [SpellBonuses] sub-sections
    raw_name = block.get("Name", "")
    if not raw_name:
        return None
    proper = clean_string(block.get("ProperName", raw_name))
    description = clean_string(block.get("Description", ""))

    caster = collect_effects(block, "CasterStartEffect")
    target_cast = collect_effects(block, "TargetDoCastEffect")
    target_loop = collect_effects(block, "TargetLoopEffect")
    destination = collect_effects(block, "DestinationEffect")

    projectile_raw = block.get("Projectile", "").strip()
    leech_projectile = block.get("LeechProjectile", "").strip()
    sound_raw = block.get("Sound", "").strip()

    # Pick best "primary" suggestions per slot.
    caster_primary = caster[0] if caster else ""
    impact_primary = target_cast[0] if target_cast else (destination[0] if destination else "")
    projectile_primary = projectile_raw or leech_projectile

    suggested = {
        "casterTgr":     tgr_basename(caster_primary),
        "projectileTgr": projectile_filename(projectile_primary),
        "impactTgr":     tgr_basename(impact_primary),
        "loopTgr":       tgr_basename(target_loop[0]) if target_loop else "",
        "soundWav":      wav_filename(sound_raw),
    }

    flags = {
        "hasCasterEffect": bool(caster_primary),
        "hasProjectile":   bool(projectile_primary),
        "hasImpactEffect": bool(impact_primary),
        "hasSound":        bool(sound_raw),
    }
    flags["complete"] = flags["hasCasterEffect"] or flags["hasImpactEffect"] or flags["hasProjectile"]

    record = {
        "id": f"{book}_{section}",
        "book": book,
        "index": int(section),
        "name": raw_name.strip(),
        "properName": proper,
        "description": description,
        "type": block.get("Type", "").strip(),
        "special": block.get("Special", "").strip(),
        "offensive": block.get("Offensive", "").strip(),
        "manaCost": block.get("Mana_Cost", "").strip(),
        "range": block.get("Range", "").strip(),
        "damage": block.get("Damage", "").strip(),
        "heal": block.get("Heal", "").strip(),
        "morale": block.get("Morale", "").strip(),
        "duration": block.get("Duration", "").strip(),
        "areaRadius": block.get("AreaRadius", "").strip(),
        "unitType": block.get("UnitType", "").strip(),
        "companySize": block.get("CompanySize", "").strip(),
        "casterEffects": caster,
        "targetDoCastEffects": target_cast,
        "targetLoopEffects": target_loop,
        "destinationEffects": destination,
        "projectile": projectile_raw,
        "leechProjectile": leech_projectile,
        "sound": sound_raw,
        "suggested": suggested,
        "flags": flags,
    }
    return record


def parse_ini_sections(path: Path) -> dict[str, dict]:
    """Return all `[Section]` blocks of a single INI as { section_name -> dict }.

    For unit INIs we want named sections like [ObjectData], [SpellData], [Attack2]
    -- unlike the spells parser which only keeps numbered blocks.
    """
    sections: dict[str, dict] = {}
    current_name: str | None = None
    current: dict | None = None
    if not path.exists():
        return sections
    text = path.read_text(encoding="latin-1", errors="replace")
    for raw_line in text.splitlines():
        stripped = strip_comment(raw_line).strip()
        if not stripped:
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            if current is not None and current_name is not None:
                sections[current_name] = current
            current_name = stripped[1:-1].strip()
            current = {}
            continue
        if current is None:
            continue
        if "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        current[key.strip()] = value.strip()
    if current is not None and current_name is not None:
        sections[current_name] = current
    return sections


def collect_unit_spell_names(spell_data: dict) -> list[str]:
    out: list[str] = []
    # Spell0..SpellN (N can vary across units). Try a generous range.
    for i in range(0, 16):
        key = f"Spell{i}"
        if key in spell_data:
            value = spell_data[key].strip()
            if value:
                out.append(value)
    return out


def has_cast_attack(sections: dict[str, dict]) -> bool:
    for name, block in sections.items():
        if not name.lower().startswith("attack"):
            continue
        atype = block.get("AttackType", "").strip().upper()
        if atype == "CAST":
            return True
    return False


def unit_id_from_path(path: Path) -> str:
    stem = path.stem  # e.g. "WARMAGE"
    return stem.upper()


def sprite_to_tgr_filename(sprite_path: str) -> str:
    """`units\\warmage.tgr` -> `WARMAGE.TGR`."""
    if not sprite_path:
        return ""
    base = re.sub(r"^.*[\\/]", "", sprite_path).strip()
    base = re.sub(r"\.tgr$", "", base, flags=re.IGNORECASE)
    return base.upper() + ".TGR"


def build_caster_units(spells_by_name_lower: dict[str, dict]) -> tuple[list[dict], list[tuple[str, str]]]:
    """Scan UNITS/ and HEROES/ INIs, return caster-unit records + (unitId, missingSpellName)."""
    units: list[dict] = []
    missing: list[tuple[str, str]] = []
    for kind, folder in UNIT_DIRS:
        if not folder.exists():
            print(f"[bake_spells] missing folder: {folder}", file=sys.stderr)
            continue
        for path in sorted(folder.glob("*.INI")):
            sections = parse_ini_sections(path)
            spell_data = sections.get("SpellData")
            if not spell_data:
                continue
            raw_spells = collect_unit_spell_names(spell_data)
            if not raw_spells:
                continue
            obj = sections.get("ObjectData", {})
            unit_data = sections.get("UnitData", {})
            sprite = obj.get("Sprite", "").strip()
            unit_id = unit_id_from_path(path)
            # Resolve spell names against spells payload.
            resolved: list[str] = []
            for raw in raw_spells:
                key = raw.lower()
                hit = spells_by_name_lower.get(key)
                if hit is None:
                    missing.append((unit_id, raw))
                    print(f"[bake_spells] {unit_id}: spell not found in payload: {raw!r}", file=sys.stderr)
                    continue
                # Avoid dupes while preserving order.
                if hit["name"] not in resolved:
                    resolved.append(hit["name"])
            if not resolved:
                continue
            proper = clean_string(obj.get("ProperName", unit_id))
            unit_type = unit_data.get("Type", "").strip()
            max_mana = spell_data.get("MaxMana", "").strip()
            mana_regen = spell_data.get("ManaRegenerationRate", "").strip()
            record = {
                "kind": kind,            # "UNIT" or "HERO"
                "unitId": unit_id,
                "properName": proper,
                "sprite": sprite,
                "spriteTgr": sprite_to_tgr_filename(sprite),
                "type": unit_type,
                "maxMana": max_mana,
                "manaRegen": mana_regen,
                "spells": resolved,
                "hasCastAttack": has_cast_attack(sections),
            }
            units.append(record)
    units.sort(key=lambda u: u["unitId"])
    return units, missing


def main() -> int:
    spells: list[dict] = []
    incomplete = 0
    for book, path in SOURCES:
        blocks = parse_ini(path)
        for block in blocks:
            record = build_spell_record(book, block)
            if record is None:
                continue
            spells.append(record)
            if not record["flags"]["complete"]:
                incomplete += 1
    spells.sort(key=lambda s: (s["book"], s["index"]))

    payload = {
        "generatedFrom": [str(p.relative_to(REPO_ROOT)).replace("\\", "/") for _, p in SOURCES],
        "spellCount": len(spells),
        "incompleteCount": incomplete,
        "spells": spells,
    }

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload_json = json.dumps(payload, indent=2, ensure_ascii=False)
    OUT_PATH.write_text(
        "// AUTO-GENERATED by AnimViewer/tools/bake_spells_payload.py\n"
        "// Do not edit by hand. Run the script to refresh from SPELLS.INI / SPELLS_KE.INI.\n"
        "window.SPELLS_PAYLOAD = " + payload_json + ";\n",
        encoding="utf-8",
    )
    print(f"[bake_spells] wrote {OUT_PATH} ({len(spells)} spells, {incomplete} incomplete metadata)")

    # Build caster-unit payload.
    spells_by_name_lower: dict[str, dict] = {}
    for s in spells:
        if s.get("name"):
            spells_by_name_lower[s["name"].strip().lower()] = s
    caster_units, missing = build_caster_units(spells_by_name_lower)
    total_links = sum(len(u["spells"]) for u in caster_units)
    casters_payload = {
        "generatedFrom": [
            str(folder.relative_to(REPO_ROOT)).replace("\\", "/") + "/*.INI"
            for _, folder in UNIT_DIRS
        ],
        "unitCount": len(caster_units),
        "spellLinkCount": total_links,
        "missingSpells": [
            {"unitId": uid, "spell": name} for uid, name in missing
        ],
        "units": caster_units,
    }
    CASTERS_OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    casters_json = json.dumps(casters_payload, indent=2, ensure_ascii=False)
    CASTERS_OUT_PATH.write_text(
        "// AUTO-GENERATED by AnimViewer/tools/bake_spells_payload.py\n"
        "// Do not edit by hand. Run the script to refresh from UNITS/HEROES INIs.\n"
        "window.CASTER_UNITS_PAYLOAD = " + casters_json + ";\n",
        encoding="utf-8",
    )
    print(
        f"[bake_spells] wrote {CASTERS_OUT_PATH} ({len(caster_units)} caster units, "
        f"{total_links} spell links, {len(missing)} unresolved)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
