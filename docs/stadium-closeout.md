# Stadium / wheel cinematic — development closeout (2026-11-26)

The Stadium runtime, afternoon lighting, camera tracking, mechanical wheel assembly,
mobile budgets, and delivery changes are maintained on the development branch.
Production activation and merging are out of scope.

## Asset boundary

The existing GitHub repository is public; G0 rights approval remains BLOCKED.
No newly prepared vehicle GLBs, editorial renders or private portal derivatives
are included in this commit. The checked-in CC0 ambientCG stadium textures retain
their source/credit files. The existing baseline assets remain unchanged.

A normal checkout defaults to the existing canonical model files (on mobile,
the lighter existing Gallery asset for Detail). Premium private fleet and
overview LOD loading requires the explicit `assetPack=private` option and the
matching local assets. Do not use that option on a normal checkout without
the files. The exact previously tested local snapshot is preserved separately;
its 108 asset differences are recorded in `stadium-private-assets.json`.
The snapshot is local-only, not a reproducible full-quality public checkout.

## Validation scope

The private full-quality snapshot was tested against 48 model variants and
four final full-motion paths. The code-only checkout has separate native
security, delivery, geometry-budget and route validation. The full-quality
Safari/mobile performance numbers do not apply to the baseline-asset checkout.
No public deployment, rights approval, or physical iPhone verification is claimed.
