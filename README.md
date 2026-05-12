# Kohan Animation Tool

Single-file browser tool for Kohan AG unit animation inspection.

Open `index.html` in a browser. The file contains the AnimViewer audit panel,
Unit State Map, the embedded payload, styles, and the browser-side TGR/TGW/TGX
loader.

## What It Loads

- `Load TGR/TGW/TGX`: decodes loose `.TGR` sprites directly and attempts to
  extract `.TGR` entries from `.TGW` / `.TGX` archives.
- `Load PNG Folder`: still accepts pre-exported frame folders in the classic
  `<GROUP>/animN_<Clip>/*.png` layout.
- Drag-and-drop also works for `.TGR`, `.TGW`, and `.TGX` files.

## Notes

The browser cannot read an arbitrary disk path by text for security reasons;
use the file picker or drop files onto the page.

The embedded decoder mirrors `tools/tgr_export/tgr_exporter.cpp` for Kohan AG
TGR frame and animation-slot handling. TGW archive extraction supports the
known uncompressed extent-table layouts used by the project. If an archive uses
an unsupported compressed entry, the page will report it in the raw asset
inventory instead of silently pretending it worked.

Dev, Hazalcore Platform