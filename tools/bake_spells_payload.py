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
PORTRAITS_DIR = REPO_ROOT / "Kohan_AG" / "ART" / "INTERFACE" / "PORTRAITS"
PROJECTILES_DIR = DATA_DIR / "OBJECTDATA" / "PROJECTILES"
# Effect INI locations that *might* declare a Sound / DeathSound1 field. The
# current Kohan_AG data does not store sound inside SPRITES/EMITTERS, but
# keep these as resolver candidates so the baker is forward-compatible with
# modded data.
EFFECT_DIRS = [
    DATA_DIR / "EFFECTDATA" / "SPRITES",
    DATA_DIR / "EFFECTDATA" / "EMITTERS",
    DATA_DIR / "EFFECTDATA" / "PARTICLES",
    DATA_DIR / "EFFECTDATA" / "OBJECTFADE",
]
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


def build_portrait_index() -> dict[str, Path]:
    """Walk Kohan_AG/ART/INTERFACE/PORTRAITS and return UPPERCASE_BASENAME -> Path."""
    index: dict[str, Path] = {}
    if not PORTRAITS_DIR.exists():
        print(f"[bake_spells] missing portraits dir: {PORTRAITS_DIR}", file=sys.stderr)
        return index
    for path in PORTRAITS_DIR.rglob("*.TGR"):
        index[path.name.upper()] = path
    # Glob is case-sensitive on some filesystems; also pick up lowercase.
    for path in PORTRAITS_DIR.rglob("*.tgr"):
        index.setdefault(path.name.upper(), path)
    return index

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


def build_projectile_index() -> dict[str, Path]:
    """UPPERCASE stem -> path for every PROJECTILES/*.INI."""
    index: dict[str, Path] = {}
    if not PROJECTILES_DIR.exists():
        return index
    for p in PROJECTILES_DIR.glob("*.INI"):
        index[p.stem.upper()] = p
    for p in PROJECTILES_DIR.glob("*.ini"):
        index.setdefault(p.stem.upper(), p)
    return index


def build_effect_index() -> dict[str, Path]:
    """UPPERCASE stem -> path for every effect INI under EFFECTDATA/."""
    index: dict[str, Path] = {}
    for folder in EFFECT_DIRS:
        if not folder.exists():
            continue
        for p in folder.glob("*.INI"):
            index.setdefault(p.stem.upper(), p)
        for p in folder.glob("*.ini"):
            index.setdefault(p.stem.upper(), p)
    return index


# Module-scope indexes are populated in main(); resolver helpers below look
# them up by UPPERCASE stem so missing files degrade to None instead of
# crashing the bake.
_PROJECTILE_INDEX: dict[str, Path] = {}
_EFFECT_INDEX: dict[str, Path] = {}


def _projectile_stem(name: str) -> str:
    """`Fireball` or `Projectiles\\Fireball.tgr` -> `FIREBALL`."""
    if not name:
        return ""
    base = re.sub(r"^.*[\\/]", "", name).strip()
    base = re.sub(r"\.tgr$", "", base, flags=re.IGNORECASE)
    base = re.sub(r"\.ini$", "", base, flags=re.IGNORECASE)
    return base.upper()


def _effect_stem(name: str) -> str:
    if not name:
        return ""
    base = re.sub(r"^.*[\\/]", "", name).strip()
    base = re.sub(r"\.ini$", "", base, flags=re.IGNORECASE)
    return base.upper()


def _ini_first_value(path: Path, *keys: str) -> str:
    """Return the first non-empty value matching any of the given keys
    (case-insensitive). Returns "" if the file is missing or no key hits."""
    if not path or not path.exists():
        return ""
    try:
        text = path.read_text(encoding="latin-1", errors="replace")
    except OSError:
        return ""
    wanted = {k.lower() for k in keys}
    for raw_line in text.splitlines():
        stripped = strip_comment(raw_line).strip()
        if not stripped or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        if key.strip().lower() in wanted:
            v = value.strip()
            if v:
                return v
    return ""


def _ini_collect_death_sounds(path: Path) -> list[str]:
    """Return all DeathSound1..N values from a projectile INI (raw paths)."""
    out: list[str] = []
    if not path or not path.exists():
        return out
    try:
        text = path.read_text(encoding="latin-1", errors="replace")
    except OSError:
        return out
    for raw_line in text.splitlines():
        stripped = strip_comment(raw_line).strip()
        if not stripped or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        k = key.strip()
        if re.fullmatch(r"DeathSound\d+", k, flags=re.IGNORECASE):
            v = value.strip()
            if v:
                out.append(v)
    return out


def resolve_spell_sounds(
    cast_sound_raw: str,
    projectile_raw: str,
    target_cast_effects: list[str],
    target_loop_effects: list[str],
    caster_effects: list[str],
    warn_acc: dict[str, list[str]],
    spell_label: str,
) -> dict:
    """Return the full sound chain for a spell.

    Keys:
      cast             - SPELLS.INI Sound (raw path) or ""
      impact           - projectile DeathSound1 (raw path) or ""
      impactExtras     - additional DeathSound2..N (raw paths)
      loop             - target loop FX sound (raw path) or ""
      targetCastFx     - target cast FX sound (raw path) or ""
      casterFx         - caster start FX sound (raw path) or ""
      missingRefs      - list of "<kind>:<name>" we tried to open but couldn't.
    """
    sounds: dict = {
        "cast": cast_sound_raw or "",
        "impact": "",
        "impactExtras": [],
        "loop": "",
        "targetCastFx": "",
        "casterFx": "",
        "missingRefs": [],
    }

    # Impact: projectile INI's DeathSound1 (+ extras).
    if projectile_raw:
        stem = _projectile_stem(projectile_raw)
        path = _PROJECTILE_INDEX.get(stem)
        if path is None:
            sounds["missingRefs"].append(f"projectile:{stem}")
            warn_acc.setdefault("projectileIni", []).append(f"{spell_label} -> {stem}")
        else:
            deaths = _ini_collect_death_sounds(path)
            if deaths:
                sounds["impact"] = deaths[0]
                sounds["impactExtras"] = deaths[1:]

    def _effect_sound(effect_name: str) -> tuple[str, str | None]:
        """Returns (sound_raw, missing_token). missing_token is the
        "effect:<NAME>" reference string when the INI cannot be found,
        otherwise None. Empty sound + None missing = INI exists but has
        no sound field (normal case in current data)."""
        stem = _effect_stem(effect_name)
        if not stem:
            return "", None
        path = _EFFECT_INDEX.get(stem)
        if path is None:
            return "", f"effect:{stem}"
        return _ini_first_value(path, "Sound", "DeathSound1"), None

    # targetCastFx: walk TargetDoCastEffect entries until we find a sound.
    for eff in target_cast_effects:
        snd, miss = _effect_sound(eff)
        if snd:
            sounds["targetCastFx"] = snd
            break
        if miss:
            sounds["missingRefs"].append(miss)

    # loop: walk TargetLoopEffect entries.
    for eff in target_loop_effects:
        snd, miss = _effect_sound(eff)
        if snd:
            sounds["loop"] = snd
            break
        if miss:
            sounds["missingRefs"].append(miss)

    # casterFx: walk CasterStartEffect entries.
    for eff in caster_effects:
        snd, miss = _effect_sound(eff)
        if snd:
            sounds["casterFx"] = snd
            break
        if miss:
            sounds["missingRefs"].append(miss)

    # Warning aggregation: count spells that lack each sound type so the
    # operator gets a stderr summary at the end.
    if projectile_raw and not sounds["impact"]:
        warn_acc.setdefault("missingImpact", []).append(spell_label)
    if target_cast_effects and not sounds["targetCastFx"]:
        warn_acc.setdefault("missingTargetCastFx", []).append(spell_label)
    if target_loop_effects and not sounds["loop"]:
        warn_acc.setdefault("missingLoop", []).append(spell_label)
    if caster_effects and not sounds["casterFx"]:
        warn_acc.setdefault("missingCasterFx", []).append(spell_label)

    return sounds


def build_spell_record(book: str, block: dict, warn_acc: dict[str, list[str]]) -> dict | None:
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

    spell_label = f"{book}#{section} {raw_name.strip()}"
    sounds = resolve_spell_sounds(
        cast_sound_raw=sound_raw,
        projectile_raw=projectile_primary,
        target_cast_effects=target_cast,
        target_loop_effects=target_loop,
        caster_effects=caster,
        warn_acc=warn_acc,
        spell_label=spell_label,
    )

    suggested = {
        "casterTgr":     tgr_basename(caster_primary),
        "projectileTgr": projectile_filename(projectile_primary),
        "impactTgr":     tgr_basename(impact_primary),
        "loopTgr":       tgr_basename(target_loop[0]) if target_loop else "",
        # Cast sound (existing key, preserved for back-compat).
        "soundWav":      wav_filename(sounds["cast"]),
        # New per-stage WAV basenames (uppercase, .WAV, no path), so the
        # browser's asset index can look each one up directly.
        "castWav":       wav_filename(sounds["cast"]).upper(),
        "impactWav":     wav_filename(sounds["impact"]).upper(),
        "loopWav":       wav_filename(sounds["loop"]).upper(),
        "targetCastFxWav": wav_filename(sounds["targetCastFx"]).upper(),
        "casterFxWav":   wav_filename(sounds["casterFx"]).upper(),
    }

    flags = {
        "hasCasterEffect": bool(caster_primary),
        "hasProjectile":   bool(projectile_primary),
        "hasImpactEffect": bool(impact_primary),
        "hasSound":        bool(sound_raw),
        "hasImpactSound":      bool(sounds["impact"]),
        "hasLoopSound":        bool(sounds["loop"]),
        "hasTargetCastFxSound":bool(sounds["targetCastFx"]),
        "hasCasterFxSound":    bool(sounds["casterFx"]),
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
        "sounds": sounds,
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


def ini_path_to_tgr_name(raw: str) -> str:
    """`Portraits\\Unit Icons\\Warmage_icon.tgr` -> `WARMAGE_ICON.TGR`."""
    if not raw:
        return ""
    base = re.sub(r"^.*[\\/]", "", raw).strip()
    base = re.sub(r"\.tgr$", "", base, flags=re.IGNORECASE)
    if not base:
        return ""
    return base.upper() + ".TGR"


def resolve_portrait_tgr(unit_id: str, obj: dict, unit_data: dict,
                          portrait_index: dict[str, Path]) -> tuple[str | None, str | None]:
    """Pick the best portrait TGR filename for a unit.

    Heroes/captains: prefer the larger banner-style `Portrait =` (under
    Portraits/Heroes/). Fall back to `Icon =` (under Portraits/Unit Icons/).
    Pick the BIG_*_PORTRAIT.TGR variant when present on disk (heroes get the
    big banner-style portrait in the hero pane).
    Returns (filename, source_field) or (None, None) if nothing resolves.
    """
    portrait_raw = (obj.get("Portrait", "") or unit_data.get("Portrait", "")).strip()
    icon_raw = (unit_data.get("Icon", "") or obj.get("Icon", "")).strip()

    candidates: list[tuple[str, str]] = []
    if portrait_raw:
        name = ini_path_to_tgr_name(portrait_raw)
        if name:
            # If a BIG_<name> variant exists on disk, prefer it (banner-size).
            big = "BIG_" + name
            if big in portrait_index:
                candidates.append((big, "Portrait+BIG"))
            candidates.append((name, "Portrait"))
    if icon_raw:
        name = ini_path_to_tgr_name(icon_raw)
        if name:
            candidates.append((name, "Icon"))

    # Pick the first candidate that exists on disk; otherwise the first
    # well-formed candidate (the index loader still has a chance at runtime).
    for name, src in candidates:
        if name in portrait_index:
            return name, src
    if candidates:
        return candidates[0]
    return None, None


def build_caster_units(spells_by_name_lower: dict[str, dict],
                        portrait_index: dict[str, Path]) -> tuple[list[dict], list[tuple[str, str]]]:
    """Scan UNITS/ and HEROES/ INIs, return caster-unit records + (unitId, missingSpellName)."""
    units: list[dict] = []
    missing: list[tuple[str, str]] = []
    portrait_hit = 0
    portrait_miss = 0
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
            portrait_tgr, portrait_source = resolve_portrait_tgr(
                unit_id, obj, unit_data, portrait_index
            )
            if portrait_tgr and portrait_tgr in portrait_index:
                portrait_hit += 1
            elif portrait_tgr:
                portrait_miss += 1
                print(
                    f"[bake_spells] {unit_id}: portrait TGR not found on disk: "
                    f"{portrait_tgr} (source={portrait_source})",
                    file=sys.stderr,
                )
            else:
                portrait_miss += 1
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
                "portraitTgr": portrait_tgr,         # UPPERCASE basename or null
                "portraitSource": portrait_source,   # "Portrait", "Portrait+BIG", "Icon", or null
            }
            units.append(record)
    units.sort(key=lambda u: u["unitId"])
    print(
        f"[bake_spells] portraits: {portrait_hit} resolved on disk, "
        f"{portrait_miss} missing/unresolved (of {len(units)} caster units)",
        file=sys.stderr,
    )
    return units, missing


def main() -> int:
    # Build index lookups for projectiles + effect INIs once so each spell
    # record can resolve its full sound chain without repeated globs.
    global _PROJECTILE_INDEX, _EFFECT_INDEX
    _PROJECTILE_INDEX = build_projectile_index()
    _EFFECT_INDEX = build_effect_index()
    print(
        f"[bake_spells] projectile index: {len(_PROJECTILE_INDEX)} INIs, "
        f"effect index: {len(_EFFECT_INDEX)} INIs",
        file=sys.stderr,
    )

    spells: list[dict] = []
    incomplete = 0
    warn_acc: dict[str, list[str]] = {}
    for book, path in SOURCES:
        blocks = parse_ini(path)
        for block in blocks:
            record = build_spell_record(book, block, warn_acc)
            if record is None:
                continue
            spells.append(record)
            if not record["flags"]["complete"]:
                incomplete += 1
    spells.sort(key=lambda s: (s["book"], s["index"]))

    # Sound-chain coverage stats (added 2026-05-12 for the multi-sound UI).
    cnt_cast    = sum(1 for s in spells if s["flags"].get("hasSound"))
    cnt_impact  = sum(1 for s in spells if s["flags"].get("hasImpactSound"))
    cnt_loop    = sum(1 for s in spells if s["flags"].get("hasLoopSound"))
    cnt_tcastfx = sum(1 for s in spells if s["flags"].get("hasTargetCastFxSound"))
    cnt_casterfx= sum(1 for s in spells if s["flags"].get("hasCasterFxSound"))
    print(
        f"[bake_spells] sound coverage: cast={cnt_cast}, impact={cnt_impact}, "
        f"loop={cnt_loop}, targetCastFx={cnt_tcastfx}, casterFx={cnt_casterfx} "
        f"(of {len(spells)} spells)",
        file=sys.stderr,
    )
    for key, label in (
        ("missingImpact",       "spells with a Projectile but no impact sound"),
        ("missingTargetCastFx", "spells with TargetDoCastEffect but no FX sound"),
        ("missingLoop",         "spells with TargetLoopEffect but no FX sound"),
        ("missingCasterFx",     "spells with CasterStartEffect but no FX sound"),
        ("projectileIni",       "spells whose projectile INI could not be located"),
    ):
        bucket = warn_acc.get(key, [])
        if bucket:
            print(
                f"[bake_spells] WARN: {len(bucket)} {label}: "
                f"{', '.join(bucket[:6])}{' ...' if len(bucket) > 6 else ''}",
                file=sys.stderr,
            )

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
    portrait_index = build_portrait_index()
    print(f"[bake_spells] portrait index: {len(portrait_index)} TGRs under {PORTRAITS_DIR}")
    caster_units, missing = build_caster_units(spells_by_name_lower, portrait_index)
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
