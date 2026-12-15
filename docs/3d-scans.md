# 3D scans and annotations

HomeDoc stores an imported property scan as a private GLB object plus a
`property_scans` metadata row. An optional `area_id` can associate the scan with
one area, but the database rejects areas from a different property. Pins are
stored in `scan_annotations` using model-space coordinates in meters.

## Schema contract

`property_scans` contains the scan UUID, property and optional area, display
name, fixed `glb` format, object path, byte size, creator, and timestamps. A
scan path is always `{property_id}/{scan_id}.glb`; a check constraint prevents
clients from claiming another row's path. GLB metadata is limited to 150 MiB.

`scan_annotations` contains a scan UUID, finite `position_x/y/z`, optional
all-or-none finite `normal_x/y/z`, category, title, optional body, optional
linked note, creator, and timestamps. Categories are `note`, `plumbing`,
`electrical`, `structural`, `hvac`, and `other`. Titles are 1–120 characters and
bodies are at most 2,000 characters.

Property deletion cascades through scans and annotations. Deleting a scan
cascades its annotations. Deleting an area or note clears the optional link.

## Limits

Limits live in `public.scan_feature_limits()` so product values have one source:

- Free property-owner account: 1 scan total across every property it owns.
- Pro or beta property-owner account: 20 scans total across every property it
  owns.
- Every scan: 500 annotations.
- Every GLB: more than 0 bytes and no more than 157,286,400 bytes (150 MiB).

The property owner's billing access determines the scan allowance even when a
household member or collaborator creates the row. Transaction-level advisory
locks keep concurrent inserts from exceeding an allowance.

## Private storage flow

The private `scans` bucket accepts `model/gltf-binary` and
`application/octet-stream`, with a 150 MiB bucket limit.

1. Generate a scan UUID on the client.
2. Insert `property_scans` with the exact path
   `{property_id}/{scan_id}.glb`. The insert trigger forces `created_by` to the
   signed-in user.
3. Upload the GLB to that exact path in `scans` without upsert.
4. Download or create a signed URL while signed in.
5. Delete the storage object before deleting the metadata row during ordinary
   client cleanup.

Storage `INSERT`, `SELECT`, and `DELETE` policies resolve `storage.objects.name`
back to the exact metadata row. Upload additionally requires the row's
`created_by` to match the caller. There is intentionally no storage `UPDATE`
policy; replacement requires a new scan row/object flow.

Scan UUID, property, and storage path are immutable after creation. A database
trigger also refuses to delete scan metadata (including through a property
cascade) while the bound Storage row still exists. Property and account deletion
therefore remove scan objects first; if Storage cleanup fails, metadata remains
available for a safe retry.

## Access and threat notes

- Property owners, household members, and active property collaborators can
  CRUD scan rows and annotations.
- Contractors and anonymous or unrelated users have no v1 access.
- RLS uses `current_user_can_manage_property_records`, not the broader helper
  that grants contractors area access.
- A path-shaped string is not authorization. Storage access requires an exact
  row binding, and the row itself is constrained to its property and scan UUID.
- Cross-property area references, forged creators, non-finite coordinates,
  partial normals, oversize metadata, and limit races are rejected in the
  database.
- Direct metadata deletion cannot bypass scan quotas or strand an inaccessible
  GLB: the bound object must be removed first.
- Account deletion removes scan objects only for properties that are actually
  deleted. Scans remain when a property is handed to a replacement owner.

The existing `images` bucket was not tightened in this migration. Current
clients forward arbitrary `image/*` picker MIME types, so restricting it to the
audited JPEG/PNG/WebP/HEIC/HEIF list could reject existing uploads without a
separate compatibility audit.
