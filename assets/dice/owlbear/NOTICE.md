# Owlbear Rodeo Dice Assets

The sharp D4, D6, D8, D10, D12, and D20 meshes and the source iron albedo texture in this directory are adapted from:

- Project: `owlbear-rodeo/dice`
- Source: https://github.com/owlbear-rodeo/dice
- Revision: `ccc32beceee0888c0a48129fbb23f4a636c710ee`
- License: GNU General Public License v3.0; see `LICENSE`

`numerals-60.png` is generated from the upstream iron UV numeral mask by `scripts/build-dice-number-mask.js`; each isolated glyph is scaled to 60% in place. The six base D4s use that mask with the upstream sharp mesh, an AgencyOS procedural gray body, integrated red value-3 corner, and white numerals in one shell material. Optional dice use the corresponding upstream sharp polyhedron and the same native UV numeral mask with an AgencyOS gray shell material; their value 3 receives no red treatment. Visual layers do not alter the upstream-derived convex physics colliders.
