# Test fixtures

## `spss11-ja-shiftjis.sav`

Created from scratch with Japanese SPSS 11.x solely as a character-encoding regression fixture.
It contains one numeric variable (`A`), one case (`1`), the Shift_JIS variable label `あ`, and the
Shift_JIS value label `1 = ア`.

The file contains no real-world, personal, confidential, or third-party data. Its creator has
authorized redistribution under this repository's MIT license.

The file intentionally has no subtype-20 character-encoding record. Its subtype-3 machine-info
record contains the historically unreliable character code `2`, so callers must explicitly pass
`{ encoding: "shift_jis" }`.
