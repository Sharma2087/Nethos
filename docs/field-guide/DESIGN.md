# Crossings

Three paths pass through one another. A reader should be able to follow each from edge to edge. At a crossing, the direction of the line and the light on its surface tell the eye which path comes forward. The mark in the app icon supplies the geometry and the three colors.

The cover uses the entire sheet as a drawing surface. Its strands are individual vector curves, gathered tightly at a turn and spaced out along an open sweep. A dark ground keeps the luminous edges distinct. The small silhouette in the running head carries that movement onto paper.

Inside, the emphasis shifts to reading. Broad, closely set headings carry the question. A quieter sans serif holds the instructions. Fixed-width type sets off file names, page references and the small markers that help a reader return to the same place. The margins and baselines stay steady as the size of a figure changes.

Color helps the reader find a section again. Each section also has a name and number. The captions explain what to look for in the screenshots. In the diagrams the labels sit next to the evidence they explain. A reader can still follow the sequence in a monochrome print.

## Rebuild

From the repository root, run `python3 docs/field-guide/build.py` with ReportLab 4 and Pillow installed. The app serves the PDF from `ui/public`. Rebuild the UI to include it in a new desktop build.

The drawing and page layout are original to Nethos. The visual approach draws on [Canvas Design](https://github.com/anthropics/skills/blob/ef740771ac901e03fbca3ce4e1c453a96010f30a/skills/canvas-design/SKILL.md). The [pinned type collection](https://github.com/anthropics/skills/tree/ef740771ac901e03fbca3ce4e1c453a96010f30a/skills/canvas-design/canvas-fonts) supplies Bricolage Grotesque, Instrument Sans and Geist Mono. Their SIL Open Font Licenses are in `fonts/` with the unmodified files.
